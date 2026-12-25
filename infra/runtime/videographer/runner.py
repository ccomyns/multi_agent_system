"""Trusted publication process. Codex and FFmpeg run as an unprivileged user."""
import base64
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import time
import traceback
import uuid

import boto3
from boto3.dynamodb.types import TypeSerializer, TypeDeserializer

ROOT = Path("/opt/video")
HOME = Path("/var/lib/multi-agent")
WORK = HOME / "film"
AUTH = HOME / "video-codex"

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


class Run:
    def __init__(self):
        self.id = str(uuid.UUID(os.environ["JOB_ID"]))
        self.pk = "JOB#" + self.id
        self.instance = os.environ["INSTANCE_ID"]
        self.table = os.environ["JOBS_TABLE"]
        self.bucket = os.environ["VIDEO_BUCKET"]
        self.db = boto3.client("dynamodb")
        self.s3 = boto3.client("s3")
        self.ssm = boto3.client("ssm")
        self.deadline = time.monotonic() + int(os.environ["TIME_LIMIT"])
        self.auth = None

    def get(self):
        row = self.db.get_item(TableName=self.table, Key=attrs(pk=self.pk), ConsistentRead=True)["Item"]
        return {key: DES.deserialize(value) for key, value in row.items()}

    def condition(self):
        return {"TableName": self.table, "Key": attrs(pk=self.pk),
                "ExpressionAttributeNames": {"#s": "status"},
                "ConditionExpression": "#s=:running AND orchestrator_instance_id=:vm AND type_of_job=:type",
                "ExpressionAttributeValues": attrs(**{":vm": self.instance, ":running": "running",
                                                       ":type": "videographer", ":now": now()})}

    def phase(self, text):
        update = self.condition()
        update["ExpressionAttributeValues"].update(attrs(**{
            ":phase": text, ":empty": [], ":event": [text],
        }))
        self.db.update_item(**update, UpdateExpression=(
            "SET phase=:phase, updated_at=:now, "
            "video_events=list_append(if_not_exists(video_events,:empty),:event)"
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
            actions.append({"Put": {"TableName": os.environ["VIDEO_TABLE"], "Item": attrs(**card),
                                     "ConditionExpression": "attribute_not_exists(id)"}})
        self.db.transact_write_items(TransactItems=actions, ClientRequestToken=str(uuid.uuid4()))

    def put(self, key, data, content_type="application/json"):
        checksum = base64.b64encode(hashlib.sha256(data).digest()).decode()
        self.s3.put_object(Bucket=self.bucket, Key=key, Body=data, ContentType=content_type,
                           ChecksumSHA256=checksum)
        if self.s3.head_object(Bucket=self.bucket, Key=key)["ContentLength"] != len(data):
            raise ValueError("Incomplete publication")

    def persist_auth(self):
        if not self.auth:
            return
        refreshed = read(AUTH/"auth.json").decode().strip()
        if not isinstance(json.loads(refreshed), dict) or refreshed == self.auth:
            return
        key = os.environ["AUTH_KEY"]
        if self.ssm.get_parameter(Name=key, WithDecryption=True)["Parameter"]["Value"].strip() == self.auth:
            self.ssm.put_parameter(Name=key, Type="SecureString", Value=refreshed, Overwrite=True)


    def command(self, args, timeout, *, composing=False):
        seconds = min(timeout, int(self.deadline - time.monotonic()))
        if seconds < 1:
            raise TimeoutError()
        command = ["systemd-run", "--pipe", "--wait", "--quiet", "--collect", "--uid=multi-agent",
                   "--working-directory=" + str(WORK), "--property=NoNewPrivileges=yes",
                   "--property=IPAddressDeny=169.254.169.254/32", "--property=RuntimeMaxSec=" + str(seconds),
                   "--setenv=HOME=" + str(HOME), "--setenv=CODEX_HOME=" + str(AUTH),
                   "--setenv=PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright",
                   "--setenv=NODE_PATH=/usr/local/lib/node_modules",
                   "--setenv=PATH=/opt/video/tools/bin:/usr/local/bin:/usr/bin:/bin", *args]
        with subprocess.Popen(command, stdin=subprocess.DEVNULL,
                              stdout=subprocess.DEVNULL if composing else subprocess.PIPE,
                              stderr=subprocess.STDOUT) as p:
            seen = set()
            while True:
                try:
                    output, _ = p.communicate(timeout=15)
                    return p.returncode, (output or b"").decode(errors="replace")[-1000:]
                except subprocess.TimeoutExpired:
                    if composing:
                        for name, phase in [("storyboard.md", "Storyboard drafted"),
                                            ("video.json", "Preparing captions and credits"),
                                            ("render.mp4", "Rendering video")]:
                            if name not in seen and (WORK / name).is_file():
                                self.phase(phase)
                                seen.add(name)

    def install(self):
        self.phase("Preparing FFmpeg and video tools")
        subprocess.run(["bash", "-ec", """
          export DEBIAN_FRONTEND=noninteractive
          apt-get -o Acquire::Retries=3 update
          apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core python3-dev \
            build-essential libcairo2-dev libpango1.0-dev pkg-config
          python3 -m venv /opt/video/tools
          /opt/video/tools/bin/pip install --no-cache-dir 'yt-dlp==2026.12.12'
        """], check=True, timeout=540)

    def publish(self, job):
        self.phase("Publishing video")
        info = json.loads(read(WORK / "result.json", 48000))
        prefix = f"videos/{self.id}/"
        for name, mime, limit in [("film.mp4", "video/mp4", 250_000_000),
                                  ("poster.jpg", "image/jpeg", 4_000_000),
                                  ("captions.vtt", "text/vtt", 64000),
                                  ("result.json", "application/json", 48000)]:
            self.put(prefix + name, read(WORK / name, limit), mime)
        self.persist_auth()
        self.auth = None
        self.finish(dict(id=self.id, title=info["title"], seconds=info["seconds"],
                         template=job["template"], updatedAt=now(), sources=info["sources"]))

    def run(self):
        job = self.get()
        for _ in range(30):
            if job["status"] != "initializing":
                break
            time.sleep(2)
            job = self.get()
        self.install()
        for folder in [WORK, AUTH]:
            folder.mkdir(mode=0o700)
            shutil.chown(folder, user="multi-agent", group="multi-agent")
        skill = ROOT / "videographer" / "SKILL.md"
        registration = WORK / ".agents/skills/videographer"
        registration.mkdir(parents=True)
        shutil.copyfile(skill, registration / "SKILL.md")
        self.auth = self.ssm.get_parameter(Name=os.environ["AUTH_KEY"], WithDecryption=True)["Parameter"]["Value"].strip()
        write(AUTH / "auth.json", self.auth.encode())
        write(AUTH / "config.toml", ('cli_auth_credentials_store = "file"\nweb_search = "live"\n'
            'developer_instructions = ' + json.dumps(skill.read_text()) +
            '\n[sandbox_workspace_write]\nnetwork_access = true\n').encode())
        seconds = int(job["seconds"])
        cmd = ["/usr/local/bin/codex", "exec", "--skip-git-repo-check", "--sandbox", "workspace-write",
               "--model", os.environ["MODEL"], "--"]
        brief = (f"Use $videographer. Produce a {seconds}-second film using the {job['template']} template. "
                 f"User brief follows.\n{job['original_task']}")
        feedback = ""
        for attempt in range(3):
            self.phase("Writing and composing the video" if not attempt else f"Revising the video · pass {attempt}")
            code, _ = self.command(cmd + [brief + feedback], 3600, composing=True)
            if code:
                raise RuntimeError("Codex exited unsuccessfully")
            self.phase("Checking the video, captions and credits")
            code, report = self.command(["/usr/bin/python3", "-I", str(ROOT / "finalize.py"), str(seconds)], 420)
            if not code:
                self.publish(job)
                return
            feedback = "\nRepair your existing files and render again. Validation failed:\n" + report
        raise ValueError("Invalid video after corrections")


if __name__ == "__main__":
    run = Run()
    try:
        run.run()
    except Exception:
        traceback.print_exc()
        timed_out = time.monotonic() >= run.deadline - 1
        run.finish(reason="Video job timed out." if timed_out else
                   "Video generation failed. Check the last completed step and worker logs.")
        raise
    finally:
        run.persist_auth()
