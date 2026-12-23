"""Trusted publication process. Codex and Chromium run as an unprivileged user."""
import base64
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import time
import traceback
import uuid

import boto3
from boto3.dynamodb.types import TypeSerializer, TypeDeserializer

ROOT = Path("/opt/slides")
HOME = Path("/var/lib/multi-agent")
WORK = HOME / "presentation"
AUTH = HOME / "slide-codex"
RENDER = ["/usr/local/bin/node", str(ROOT / "render.cjs")]
SER = TypeSerializer()
DES = TypeDeserializer()


def now():
    return datetime.now(timezone.utc).isoformat()


def attrs(**items):
    return {key: SER.serialize(value) for key, value in items.items()}


def read(path, limit=512000):
    # The worker is never trusted to supply file paths outside its workspace.
    if path.resolve() != path or not path.is_relative_to(HOME):
        raise ValueError("Invalid output path")
    with os.fdopen(os.open(path, os.O_NOFOLLOW | os.O_RDONLY | os.O_NONBLOCK), "rb") as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
            raise ValueError("Expected regular file")
        data = stream.read(limit + 1)
        if len(data) > limit:
            raise ValueError("Output too large")
        return data


def write(path, data):
    path.write_bytes(data)
    path.chmod(0o600)
    shutil.chown(path, user="multi-agent", group="multi-agent")


def guidance(engineering):
    instructions = (ROOT / "instructions.md").read_text()
    images = []
    if engineering:
        instructions += "\n" + (ROOT / "engineering.md").read_text()
        images = sorted(ROOT.glob("reference-*.png"))
        if len(images) != 2:
            raise ValueError("Engineering requires two references")
    return instructions, images


class Run:
    def __init__(self):
        self.id = str(uuid.UUID(os.environ["JOB_ID"]))
        self.pk = "JOB#" + self.id
        self.instance = os.environ["INSTANCE_ID"]
        self.table = os.environ["JOBS_TABLE"]
        self.bucket = os.environ["DECK_BUCKET"]
        self.db = boto3.client("dynamodb")
        self.s3 = boto3.client("s3")
        self.ssm = boto3.client("ssm")
        self.deadline = time.monotonic() + int(os.environ["TIME_LIMIT"])
        self.auth = None
        self.last_draft = None

    def get(self):
        row = self.db.get_item(TableName=self.table, Key=attrs(pk=self.pk), ConsistentRead=True)["Item"]
        return {key: DES.deserialize(value) for key, value in row.items()}

    def condition(self):
        return {"TableName": self.table, "Key": attrs(pk=self.pk),
                "ExpressionAttributeNames": {"#s": "status"},
                "ConditionExpression": "#s=:running AND orchestrator_instance_id=:vm AND type_of_job=:type",
                "ExpressionAttributeValues": attrs(**{":vm": self.instance, ":running": "running",
                                                       ":type": "slide_builder", ":now": now()})}

    def phase(self, text):
        update = self.condition()
        update["ExpressionAttributeValues"].update(attrs(**{
            ":phase": text, ":empty": [], ":event": [text],
        }))
        self.db.update_item(**update, UpdateExpression=(
            "SET phase=:phase, updated_at=:now, "
            "slide_events=list_append(if_not_exists(slide_events,:empty),:event)"
        ))

    def finish(self, card=None, reason="Generation failed."):
        update = self.condition()
        update["UpdateExpression"] = "SET #s=:end, finished_at=:now, updated_at=:now"
        update["ExpressionAttributeValues"][":end"] = {"S": "completed" if card else "failed"}
        if not card:
            update["UpdateExpression"] += ", failure_reason=:reason"
            update["ExpressionAttributeValues"][":reason"] = {"S": reason}
        actions = [{"Update": update}, {"Delete": {
            "TableName": self.table, "Key": attrs(pk="ACTIVE_JOB"),
            "ConditionExpression": "active_job_id=:id", "ExpressionAttributeValues": {":id": {"S": self.pk}}}}]
        if card:
            actions.append({"Put": {"TableName": os.environ["DECK_TABLE"], "Item": attrs(**card),
                                     "ConditionExpression": "attribute_not_exists(id)"}})
        self.db.transact_write_items(TransactItems=actions, ClientRequestToken=str(uuid.uuid4()))

    def command(self, args, timeout, checkpoint=False):
        seconds = min(timeout, int(self.deadline - time.monotonic()))
        if seconds < 1:
            raise TimeoutError()
        command = ["systemd-run", "--pipe", "--wait", "--quiet", "--collect", "--uid=multi-agent",
                   "--working-directory=" + str(WORK), "--property=IPAddressDeny=169.254.169.254/32",
                   "--property=NoNewPrivileges=yes", "--property=RuntimeMaxSec=" + str(seconds),
                   "--setenv=HOME=" + str(HOME), "--setenv=CODEX_HOME=" + str(AUTH),
                   "--setenv=PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright",
                   "--setenv=NODE_PATH=/usr/local/lib/node_modules",
                   "--setenv=PATH=/usr/local/bin:/usr/bin:/bin", *args]
        with subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL if checkpoint else subprocess.PIPE,
                              stderr=subprocess.DEVNULL if checkpoint else subprocess.STDOUT) as process:
            while True:
                try:
                    output, _ = process.communicate(timeout=120)
                    return process.returncode, (output or b"").decode(errors="replace")[-1500:]
                except subprocess.TimeoutExpired:
                    if checkpoint:
                        self.checkpoint()

    def put(self, key, data, content_type="application/json"):
        checksum = base64.b64encode(hashlib.sha256(data).digest()).decode()
        self.s3.put_object(Bucket=self.bucket, Key=key, Body=data, ContentType=content_type,
                           ChecksumSHA256=checksum)
        if self.s3.head_object(Bucket=self.bucket, Key=key)["ContentLength"] != len(data):
            raise ValueError("Incomplete publication")

    def checkpoint(self):
        try:
            body = read(WORK / "deck.json")
            draft = json.loads(body)
            slides = draft.get("slides") if isinstance(draft, dict) else None
            if not isinstance(slides, list) or not slides or body == self.last_draft:
                return
            self.put("checkpoints/" + self.id + "/deck.json", body)
        except (ValueError, OSError):
            return
        self.last_draft = body
        count = len(slides)
        self.phase(f"Saved a draft with {count} {'slide' if count == 1 else 'slides'}.")

    def publish(self, job):
        self.phase("Publishing slides…")
        self.persist_auth()
        self.auth = None
        data = json.loads(read(WORK / "deck.json"))
        deck = dict(title=data["title"], slides=data["slides"], schemaVersion=1,
                    id=self.id, design=job["design"], brief=job["original_task"], theme="orbit",
                    rendererVersion=os.environ["RUNTIME_HASH"], updatedAt=now())
        if job.get("mode"):
            deck["mode"] = job["mode"]
        prefix = f"decks/{self.id}/versions/{uuid.uuid4()}/"
        assets = sorted({s["asset"] for s in deck["slides"] if s["type"] == "content" and "asset" in s})
        for name in assets:
            if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}\.png", name) or name == "thumbnail.png":
                raise ValueError("Unexpected asset")
            self.put(prefix+"assets/"+name, read(WORK/"previews"/"assets"/name, 8000000), "image/png")
        for number in range(1, len(deck["slides"])+1):
            image = read(WORK/"previews"/f"{number}.png", 8000000)
            self.put(prefix+f"previews/{number}.png", image, "image/png")
            if number == 1:
                self.put(prefix+"thumbnail.png", image, "image/png")
        self.put(prefix+"deck.json", json.dumps(deck, ensure_ascii=False).encode())
        self.finish(dict(id=self.id, title=deck["title"], updatedAt=deck["updatedAt"], count=len(deck["slides"]),
                         deckKey=prefix+"deck.json", assetPrefix=prefix, assets=assets))

    def persist_auth(self):
        if not self.auth:
            return
        refreshed = read(AUTH/"auth.json").decode().strip()
        if not isinstance(json.loads(refreshed), dict) or refreshed == self.auth:
            return
        key = os.environ["AUTH_KEY"]
        if self.ssm.get_parameter(Name=key, WithDecryption=True)["Parameter"]["Value"].strip() == self.auth:
            self.ssm.put_parameter(Name=key, Type="SecureString", Value=refreshed, Overwrite=True)

    def run(self):
        job = self.get()
        for _ in range(30):
            if job["status"] != "initializing":
                break
            time.sleep(2)
            job = self.get()
        self.phase("Preparing template and diagram references…")
        instructions, images = guidance(job.get("mode") == "Engineering")
        for directory in [AUTH, WORK, WORK/"assets"]:
            directory.mkdir(mode=0o700)
            shutil.chown(directory, user="multi-agent", group="multi-agent")
        self.auth = self.ssm.get_parameter(Name=os.environ["AUTH_KEY"], WithDecryption=True)["Parameter"]["Value"].strip()
        write(AUTH/"auth.json", self.auth.encode())
        write(AUTH/"config.toml", ('cli_auth_credentials_store = "file"\nweb_search = "live"\ndeveloper_instructions = '
                                   + json.dumps(instructions, ensure_ascii=False) + '\n').encode())
        theme = json.dumps(job["design"], ensure_ascii=False).encode()
        write(WORK/"theme.json", theme)
        code, message = self.command(RENDER+["--sample"], 120)
        if code:
            raise ValueError(message)
        cmd = ["/usr/local/bin/codex", "exec", "--skip-git-repo-check", "--sandbox", "workspace-write",
               "--model", os.environ["MODEL"]]
        for image in images:
            cmd.extend(["--image", str(image)])
        feedback = ""
        for attempt in range(4):
            self.phase("Creating presentation…" if not attempt else f"Correcting slides · attempt {attempt} of 3")
            prompt = "Presentation request:\n" + job["original_task"] + feedback
            code, _ = self.command(cmd + ["--", prompt], 7200, checkpoint=True)
            self.checkpoint()
            if code:
                raise RuntimeError("Codex exited unsuccessfully")
            self.phase("Checking layout and rendering slides…")
            if read(WORK/"theme.json", 4096) != theme:
                raise ValueError("Template was modified")
            code, message = self.command(RENDER, 300)
            if not code and job.get("mode") == "Engineering":
                slides = json.loads(read(WORK/"deck.json"))["slides"]
                content = [s for s in slides if s["type"] == "content"]
                if content and not any(s.get("asset") for s in content):
                    code, message = 1, "Include at least one original engineering diagram on a content slide."
            if not code:
                self.publish(job)
                return
            feedback = "\nCorrect the existing deck and render again. Validation report:\n" + message
        raise ValueError("Slide validation failed after three corrections")


if __name__ == "__main__":
    run = Run()
    try:
        run.run()
    except Exception as error:
        traceback.print_exc()
        run.finish(reason="Slide generation timed out." if isinstance(error, TimeoutError) else
                   "Slide generation or validation failed. Check the orchestrator logs.")
        raise
    finally:
        run.persist_auth()
