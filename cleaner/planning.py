from math import ceil
from pathlib import Path

from .contracts import digest
from .openrouter import PROFILE
from .scripts import (
    extract_acquisitions,
    find_acquisition_passages,
    parse_sec,
    validate_acquisitions,
)
from .storage import MIB

STAGES = {
    "parsed": ("source", parse_sec),
    "candidates": ("parsed", find_acquisition_passages),
    "responses": ("candidates", extract_acquisitions),
    "events": ("responses", validate_acquisitions),
}
FAKE = {
    "revision": "fixture-1",
    "output": 1024,
    "context": 8192,
    "tokenizer": "whitespace-v1",
    "precision": "fake",
}


SEC_LOCAL = dict(FAKE, revision="sec-rules-1", precision="cpu")


def bundle(kind):
    return Path(STAGES[kind][1].__file__).read_bytes()


def resolve(script):
    for kind, (_, module) in STAGES.items():
        if script == "scripts/" + Path(module.__file__).name:
            return kind
    raise ValueError("Only reviewed scripts in the approved image can run")


def inventory(items):
    sizes = sorted(i["size"] for i in items)
    return {
        "files": len(items),
        "bytes": sum(sizes),
        "median": sizes[len(sizes) // 2] if sizes else 0,
        "p95": sizes[int(len(sizes) * 0.95)] if sizes else 0,
        "largest": max(sizes, default=0),
        "formats": sorted({i.get("format", "parquet") for i in items}),
    }


def pack(items, rate):
    seen = set()
    groups = []
    batch = []
    size = seconds = 0
    for i in sorted(items, key=lambda i: -i.get("expanded", i["size"])):
        key = i["key"], i["version"]
        if key in seen:
            raise ValueError("Duplicate input")
        seen.add(key)
        weight = i.get("expanded", i["size"])
        if weight > 16 * MIB or i["size"] > 16 * MIB:
            raise ValueError("Quarantine indivisible outlier: " + i["key"])
        work = i.get("seconds", weight / rate + 0.02)
        if batch and (
            len(batch) >= 16 or size + weight > 16 * MIB or seconds + work > 90
        ):
            groups.append(batch)
            batch = []
            size = seconds = 0
        size += weight
        seconds += work
        batch.append(i)
    if batch:
        groups.append(batch)
    return groups


def plan(items, spec, policy, rate=None):
    api = spec["profile"] == PROFILE
    limit = spec["constraints"]
    throughput = rate or MIB
    groups = pack(items, throughput)
    # Keep the SEC pilot responsive, with one observable filing per lease.
    if api or (
        spec["kind"] == "parsed"
        and spec["request"]["input"] == "raw/sec-pilot"
        and len(items) == 100
    ):
        groups = [[item] for group in groups for item in group]
    seconds = sum(
        i.get("seconds", i.get("expanded", i["size"]) / throughput + 0.02)
        for i in items
    )
    startup = 0 if api else 60
    target = limit["target_duration_minutes"] * 60
    cap = min(len(groups), policy["workers"], 4 if api else 32)
    workers = min(cap, max(1, ceil(seconds / max(1, target - startup))))
    if api:
        workers = min(cap, max(workers, ceil(seconds / policy["timeout"])))
    if limit["optimization"] == "speed":
        workers = cap
    if limit["optimization"] == "cost" and not api:
        workers = min(1, cap)
    hourly = 0 if api else policy["cpu_rate"]
    overhead = (
        sum(i["size"] for i in items) / 1024**3 * policy.get("transfer_per_gb", 0)
    )
    estimate = (seconds + workers * startup) * hourly / 3600 + overhead
    reservation = (policy["timeout"] + 120) * workers * hourly / 3600 + overhead
    details = {
        "inventory": inventory(items),
        "signature": digest(
            [spec["code"], spec["image"], spec["profile"], spec["kind"]]
        ),
        "workers": workers,
        "shards": len(groups),
        "seconds": seconds,
        "throughput_bytes_s": throughput,
        "target_feasible": not workers or seconds / workers + startup <= target,
        "hourly": hourly,
        "estimate_usd": estimate,
        "reserve_usd": reservation,
        "overhead_usd": overhead,
        "confidence": "sampled" if rate else "low",
        "assumptions": "Mistral Nemo Flex, estimated 2s per request, up to 3 attempts"
        if api
        else "1 vCPU / 4 GiB with 120s shutdown reserve",
        "allowed": max(estimate, reservation)
        <= min(policy["budget"], limit["max_cost_usd"])
        and seconds <= workers * policy["timeout"],
    }
    return groups, details
