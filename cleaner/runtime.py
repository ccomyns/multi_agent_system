"""Independent control, HTTP and recovery entry points."""

import json
import logging
import os
import sys
import time
from pathlib import Path

from .control import tick
from .providers import configured_cloud
from .service import Cleaner
from .storage import S3, Disk


def connect():
    import boto3

    if os.getenv("CLEANER_DB_SECRET"):
        uri = boto3.client("secretsmanager").get_secret_value(
            SecretId=os.environ["CLEANER_DB_SECRET"]
        )["SecretString"]
    else:
        uri = os.environ["CLEANER_DSN"]
    if os.getenv("CLEANER_BUCKET"):
        from botocore.config import Config
        from psycopg.conninfo import conninfo_to_dict

        if conninfo_to_dict(uri).get("sslmode") != "verify-full":
            raise ValueError("Verified TLS required")
        store = S3(
            boto3.client("s3", config=Config(signature_version="s3v4")),
            os.environ["CLEANER_BUCKET"],
            os.environ["CLEANER_ROOT"],
        )
    else:
        store = Disk(os.environ["CLEANER_DISK"])
    return Cleaner(uri, store, float(os.getenv("CLEANER_PLATFORM_USD", "0")))


def handler(event, context):
    service = connect()
    try:
        tick(service, configured_cloud(), True)
        print("Cleaner reaper heartbeat")
    finally:
        service.pool.close()


def main():
    c = connect()
    try:
        mode = sys.argv[1]
        if mode == "serve":
            import uvicorn

            from .api import app_for

            grants = json.loads(Path(os.environ["CLEANER_GRANTS"]).read_text())
            uvicorn.run(
                app_for(c, grants, os.getenv("CLEANER_ENABLED") == "1"),
                host=os.getenv("CLEANER_HOST", "127.0.0.1"),
                port=8674,
                access_log=False,
            )
        elif mode == "control":
            cloud = configured_cloud()
            inference = None
            if cloud and cloud.dispatch and os.getenv("CLEANER_OPENROUTER") == "1":
                import boto3

                from .control import InferencePool
                from .openrouter import OpenRouter

                inference = InferencePool(OpenRouter.from_ssm(boto3.client("ssm")))
            try:
                while True:
                    try:
                        tick(c, cloud, inference=inference)
                    except Exception as exc:  # noqa: BLE001 - isolate failures and redact provider details
                        logging.getLogger(__name__).error(
                            "Cleaner controller failed: %s", type(exc).__name__
                        )
                    time.sleep(2)
            finally:
                if inference:
                    inference.close()
        elif mode == "register":
            spec = json.loads(Path(sys.argv[2]).read_text())
            print(c.register_source(**spec))
        elif mode == "job":
            spec = json.loads(Path(sys.argv[2]).read_text())
            if spec["policy"]["provider"] == "local":
                raise ValueError("Use demo for synthetic jobs")
            print(c.job(**spec))
        else:
            raise ValueError("Expected serve, control, job or register")
    finally:
        c.pool.close()


if __name__ == "__main__":
    main()
