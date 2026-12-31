"""Pilot control stays with the operator. Only public SEC inputs go to remote workers."""

import hashlib
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor

from ..openrouter import MODEL, TIER, cost
from . import infra as cloud
from .compute import decode, pack
from .inference import extract

AGENT = "gpt-6.3-astra"


def ref(key, data):
    cloud.put(key, data)
    return {"url": cloud.link(key), "digest": hashlib.sha256(data).hexdigest()}


def inputs():
    directory = cloud.ROOT / "tmp/sec-ingest"
    samples = json.loads((directory / "pilot.json").read_text())
    report = json.loads((directory / "processing-report.json").read_text())
    hashes = {r["accession"]: r["sha256"] for r in report if not r.get("error")}
    assert len(samples) == len({r["accession"] for r in samples}) == 100

    def prepare(row):
        doc = row["accession"]
        assert re.fullmatch(r"\d{10}-\d{2}-\d{6}", doc)
        raw = (directory / "processing" / (doc + ".txt")).read_bytes()
        assert (
            hashlib.sha256(raw).hexdigest() == hashes[doc] and len(raw) <= 16 * 1024**2
        )
        return {
            **ref("sources/" + doc + ".txt", raw),
            "source": {
                "document_id": doc,
                "format": "html",
                "sha256": hashes[doc],
                "form": row["form"],
            },
        }

    with ThreadPoolExecutor(8) as pool:
        return list(pool.map(prepare, samples))


def config(name, kind):
    return dict(
        kind=kind,
        **{
            k: cloud.link(name + "/" + k + ".json", True)
            for k in ["ready", "end", "error"]
        },
        result=cloud.link(name + "/output.json.gz", True),
    )


def files():
    templates = [
        "__init__",
        "contracts",
        "scripts/__init__",
        "scripts/parse_sec",
        "scripts/extract_acquisitions",
        "scripts/validate_acquisitions",
    ]
    result = [
        (cloud.PKG.parent / (n + ".py"), "cleaner/" + n + ".py") for n in templates
    ]
    result.append((cloud.PKG / "compute.py", "compute.py"))
    return result


def aws_worker(name, config):
    url, sha = cloud.bundle(name, config, files())
    script = """
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq python3-venv
python3 -m venv env
env/bin/pip install -q --disable-pip-version-check beautifulsoup4==4.13.4 pydantic==2.12.5
env/bin/python compute.py
"""
    return cloud.launch(name, url, sha, script, 12)


def submit_cpu():
    cmd = cloud.info("agent/cpu.json")
    assert cmd and cmd["model"] == AGENT
    keys = list(dict.fromkeys(t.strip().lower() for t in cmd["keywords"]))
    assert 1 <= len(keys) <= 12 and all(
        re.fullmatch("[a-z][a-z ,'-]{3,79}", k) for k in keys
    )
    items = inputs()
    for x in items:
        x["keywords"] = keys
    cloud.put("inventory.json", json.dumps([i["source"] for i in items]).encode())
    for i in range(2):
        name = "cpu" + str(i)
        c = config(name, "cpu")
        c.update(
            items=items[i::2],
            updates=[cloud.link(name + f"/{j}.json", True) for j in range(1, 6)],
        )
        aws_worker(name, c)


def aggregate():
    expected = {r["document_id"] for r in cloud.info("inventory.json")}
    rows = [r for i in range(2) for r in decode(cloud.get(f"cpu{i}/output.json.gz"))]
    assert len(rows) == 100 and {r["id"] for r in rows} == expected
    candidates = [m for r in sorted(rows, key=lambda r: r["id"]) for m in r["matches"]]
    assert len({m["id"] for m in candidates}) == len(candidates)
    stats = {
        "documents": len(rows),
        "matches": len(candidates),
        "with_hits": sum(bool(r["matches"]) for r in rows),
    }
    cloud.put("candidates.json.gz", pack(candidates))
    cloud.put("cpu_result.json", json.dumps(stats).encode())
    print(stats)


def run_inference(client):
    cmd = cloud.info("agent/inference.json")
    stats = cloud.info("cpu_result.json")
    candidates = decode(cloud.get("candidates.json.gz"))
    if (
        cmd["model"] != AGENT
        or not 1 <= len(cmd["instructions"]) <= 2000
        or not 0 < len(candidates) == stats["matches"] <= 2048
    ):
        raise ValueError("Invalid inference submission")
    start = time.monotonic()
    rows = extract(client, candidates, cmd["instructions"])
    usage = {
        "completed": len(rows),
        "seconds": time.monotonic() - start,
        "input_tokens": sum(r["input_tokens"] for r in rows),
        "output_tokens": sum(r["output_tokens"] for r in rows),
    }
    cloud.put("inference/output.json.gz", pack(rows))
    cloud.put("inference/usage.json", json.dumps(usage).encode())
    print(usage, flush=True)


def submit_validation():
    output = cloud.get("inference/output.json.gz")
    data = cloud.get("candidates.json.gz")
    assert len(decode(output)) == cloud.info("cpu_result.json")["matches"]
    c = config("validation", "validation")
    c.update(
        candidates=ref("candidates.json.gz", data),
        inference=ref("inference/output.json.gz", output),
    )
    aws_worker("validation", c)


def report():
    """Check request coverage and publish only counts and timing in the summary."""
    from collections import Counter

    stats = cloud.info("cpu_result.json")
    candidates = decode(cloud.get("candidates.json.gz"))
    rows = decode(cloud.get("inference/output.json.gz"))
    validation = decode(cloud.get("validation/output.json.gz"))
    batch = cloud.info("inference/usage.json")
    ids = [x["id"] for x in candidates]
    if (
        [r["candidate_id"] for r in rows] != ids
        or len(set(ids)) != stats["matches"]
        or len(ids) != batch["completed"]
        or validation["checked"] != len(ids)
        or any(r["model"] != MODEL or r["finish"] != "stop" or r["error"] for r in rows)
    ):
        raise ValueError("Incomplete inference or validation")
    throughput = {}
    for direction in ("input", "output"):
        field = direction + "_tokens"
        total = sum(r[field] for r in rows)
        if total != batch[field] or total <= 0:
            raise ValueError("Token accounting mismatch")
        throughput[field] = total
        throughput[field + "_per_second"] = round(total / batch["seconds"], 2)
    summary = {
        "job": cloud.RUN,
        "coordinator": AGENT,
        "cli": cloud.info("agent/ready.json"),
        "cpu": stats,
        "by_phrase": Counter(c["keyword"] for c in candidates),
        "inference": {
            "model": MODEL,
            "tier": TIER,
            "estimated_usd": cost(batch["input_tokens"], batch["output_tokens"]),
            "requests": len(rows),
            "inference_seconds": round(batch["seconds"], 3),
            **throughput,
        },
        "validation": {
            "checked": validation["checked"],
            "rejected": len(validation["rejected"]),
            "events": len(validation["events"]),
            "decisions": Counter(event["review"] for event in validation["events"]),
        },
    }
    cloud.put("summary.json", json.dumps(summary, indent=2).encode())
    print(json.dumps(summary, indent=2))
    return summary
