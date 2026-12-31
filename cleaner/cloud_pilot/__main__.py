"""Run a single bounded cloud pilot with a fresh job ID."""

import os
import secrets
import time


def wait(cloud, names, seconds):
    deadline = time.monotonic() + seconds
    previous = set()
    while time.monotonic() < deadline:
        page = cloud.s3.list_objects_v2(Bucket=cloud.BUCKET, Prefix=cloud.BASE)
        keys = {row["Key"][len(cloud.BASE) :] for row in page.get("Contents", [])}
        for key in sorted(keys - previous):
            if key.endswith("error.json"):
                raise RuntimeError(key, cloud.info(key))
            if key.endswith(".json") and key.startswith(
                ("cpu0/", "cpu1/", "inference/", "validation/")
            ):
                print(key, cloud.info(key), flush=True)
        if set(names) <= keys:
            return
        previous = keys
        time.sleep(5)
    raise TimeoutError(names)


def check_turn(cloud, phase, model):
    wait(cloud, [f"agent/{phase}_report.json"], 270)
    report = cloud.info(f"agent/{phase}_report.json")
    if report != {
        "exit": 0,
        "model": model,
        "tool": phase,
        "version": "codex-cli 0.180.0",
    } or not cloud.info(f"agent/{phase}.json"):
        raise RuntimeError("Missing or invalid tool submission", report)


def main():
    if not __debug__:
        raise RuntimeError("This test requires Python checks enabled")
    os.environ["PILOT_ID"] = "sec-" + secrets.token_hex(6)
    from ..openrouter import OpenRouter
    from . import controller as jobs
    from . import infra as cloud

    if cloud.PARAM != "/financial-research-agents/codex/auth-json":
        raise ValueError("Expected subscription parameter")
    if cloud.instances():
        raise RuntimeError("Run already exists")
    client = OpenRouter.from_ssm(cloud.S.client("ssm"))
    cloud.DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    print(cloud.BASE, flush=True)
    cloud.profile()
    try:
        time.sleep(15)
        cloud.coordinator()
        wait(cloud, ["agent/ready.json"], 270)
        if cloud.info("agent/ready.json") != {
            "version": "codex-cli 0.180.0",
            "auth": "chatgpt",
        }:
            raise RuntimeError("Subscription and CLI version check failed")
        check_turn(cloud, "cpu", jobs.AGENT)
        jobs.submit_cpu()
        wait(cloud, ["cpu0/end.json", "cpu1/end.json"], 720)
        jobs.aggregate()
        if not cloud.info("cpu_result.json")["matches"]:
            return
        check_turn(cloud, "inference", jobs.AGENT)
        jobs.run_inference(client)
        jobs.submit_validation()
        wait(cloud, ["validation/end.json"], 720)
        jobs.report()
    finally:
        client.close()
        try:
            active = [
                iid
                for iid, state in cloud.instances().items()
                if state in ("pending", "running", "stopped")
            ]
            if active:
                cloud.ec2.terminate_instances(InstanceIds=active)
        finally:
            cloud.release()


if __name__ == "__main__":
    main()
