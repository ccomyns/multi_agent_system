"""Dedicated Codex conversation for a single job-scoped grant."""

import json
import os
import sys
import time
from pathlib import Path

from infra.runtime.orch_software_builder.bin.codex_app_server import AppServerClient

from .mcp_server import call


def turn(client, thread, prompt):
    turn_id = client.request(
        "turn/start", {"threadId": thread, "input": [{"type": "text", "text": prompt}]}
    )["turn"]["id"]
    final = ""
    while True:
        msg = client.event(timeout=2)
        if not msg:
            continue
        params = msg.get("params", {})
        if msg.get("method") == "item/completed" and params.get("turnId") == turn_id:
            item = params["item"]
            if item["type"] == "agentMessage":
                final = item["text"]
        if msg.get("method") == "turn/completed" and params["turn"]["id"] == turn_id:
            if params["turn"]["status"] != "completed":
                raise RuntimeError("Cleaning turn failed")
            return final


def conversation(client, workspace, task, request=call):
    client.request(
        "initialize", {"clientInfo": {"name": "data-cleaner", "version": "1.0.0"}}
    )
    client.send({"method": "initialized", "params": {}})
    state = workspace / "thread.json"
    scope = request("context")
    config = {"cwd": str(workspace), "approvalPolicy": "never", "sandbox": "read-only"}
    if state.exists():
        saved = json.loads(state.read_text())
        if saved["job"] != scope["job"] or saved["task"] != task:
            raise ValueError("Use a dedicated workspace for this job and task")
        thread = saved["thread"]
        resumed = client.request("thread/resume", dict(config, threadId=thread))
        if resumed["thread"]["id"] != thread:
            raise RuntimeError("Thread mismatch")
    else:
        thread = client.request("thread/start", dict(config, ephemeral=False))[
            "thread"
        ]["id"]
        saved = {"thread": thread, "task": task, "job": scope["job"], "started": False}

    def save():
        tmp = state.with_suffix(".tmp")
        tmp.write_text(json.dumps(saved))
        tmp.replace(state)

    if not saved["started"]:
        save()
        skill = (
            Path(__file__)
            .with_name("skills")
            .joinpath("data-engineering/SKILL.md")
            .read_text()
        )
        saved["response"] = turn(
            client,
            thread,
            skill
            + "\nUse the data_cleaner MCP. Use stable invocation identifiers. After submitting, end the turn and await completion. Check existing executions before submitting.\n"
            + json.dumps(scope)
            + "\nTask\n"
            + task,
        )
        saved["started"] = True
        save()
    while True:
        pending = request("events")
        if pending:
            events = [row["payload"] for row in pending]
            saved["response"] = turn(
                client,
                thread,
                "Continue the cleaning task after these transitions. Confirm status before proceeding.\n"
                + json.dumps(events),
            )
            save()
            for e in events:
                request("ack", execution_id=e["execution_id"])
        elif request("context")["active"]:
            time.sleep(5)
        elif not request("events"):
            return saved["response"]


def main():
    workspace = Path(os.environ["CLEANER_WORKSPACE"]).resolve()
    workspace.mkdir(mode=0o700, parents=True, exist_ok=True)
    env = {
        k: os.environ[k]
        for k in ("HOME", "PATH", "CODEX_HOME", "CLEANER_URL", "CLEANER_TOKEN")
    }
    home = Path(env["CODEX_HOME"])
    if not home.is_absolute() or home.resolve() == Path.home() / ".codex":
        raise ValueError("Use a dedicated CODEX_HOME")
    home.mkdir(mode=0o700, exist_ok=True, parents=True)
    config = home / "config.toml"
    text = f"""[mcp_servers.data_cleaner]
command = {json.dumps(sys.executable)}
args = ["-m", "cleaner.mcp_server"]
cwd = {json.dumps(str(Path(__file__).resolve().parents[1]))}
env_vars = ["CLEANER_URL","CLEANER_TOKEN"]
startup_timeout_sec = 30
tool_timeout_sec = 360
required = true
default_tools_approval_mode = "approve"
"""
    if config.exists():
        if config.read_text() != text:
            raise ValueError("Dedicated cleaner configuration required")
    else:
        with config.open("x") as f:
            f.write(text)
    with open(os.devnull, "wb") as log:
        client = AppServerClient(
            cwd=workspace, env=env, log=log, on_event=lambda _: None
        )
        try:
            print(conversation(client, workspace, Path(sys.argv[1]).read_text()))
        finally:
            client.close()


if __name__ == "__main__":
    main()
