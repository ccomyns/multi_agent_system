"""Reviewed transforms for an isolated pilot. Workers have signed object URLs only."""

import gzip
import hashlib
import json
import re
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from urllib.request import Request, urlopen


def decode(data):
    return json.loads(gzip.decompress(data))


def pack(obj):
    return gzip.compress(
        json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode(),
        compresslevel=4,
        mtime=0,
    )


def send(url, data):
    req = Request(url, data=data, method="PUT", headers={"If-None-Match": "*"})
    with urlopen(req, timeout=120) as res:
        assert res.status == 200


def read(ref):
    with urlopen(ref["url"], timeout=90) as r:
        data = r.read(128 * 1024**2)
    assert hashlib.sha256(data).hexdigest() == ref["digest"]
    return data


def parse(item):
    from cleaner.contracts import digest
    from cleaner.scripts import parse_sec

    source = item["source"]
    doc = next(parse_sec.process(source, {"bytes": read(item)}))
    blocks = doc["blocks"]
    matches = []
    for b in blocks:
        for term in item["keywords"]:
            for hit in re.finditer(re.escape(term), b["text"], re.IGNORECASE):
                start, end = hit.span()
                # One prompt per occurrence, even for neighboring keywords.
                before = blocks[b["order"] - 1 : b["order"]] if b["order"] else []
                after = blocks[b["order"] + 1 : b["order"] + 2]
                excerpt = b["text"][max(start - 850, 0) : end + 1200]
                pieces = (
                    [(x["id"], x["text"][-500:]) for x in before]
                    + [(b["id"], excerpt)]
                    + [(x["id"], x["text"][:500]) for x in after]
                )
                text = "\n".join(f"[{k}] {v}" for k, v in pieces)
                matches.append(
                    {
                        "id": digest([doc["id"], b["id"], start, term]),
                        "document_id": doc["id"],
                        "parsed_revision": 1,
                        "text": text,
                        "block_ids": [k for k, v in pieces],
                        "tokens": len(text.split()),
                        "keyword": term,
                        "block": b["id"],
                        "offset": b["start"] + start,
                    }
                )
    return {"id": doc["id"], "blocks": len(blocks), "matches": matches}


def cpu(c):
    with ProcessPoolExecutor(max_workers=3) as pool:
        results = []
        for i, record in enumerate(pool.map(parse, c["items"]), 1):
            results.append(record)
            if i % 10 == 0:
                send(
                    c["updates"][i // 10 - 1],
                    json.dumps(
                        {
                            "documents": i,
                            "matches": sum(len(d["matches"]) for d in results),
                        }
                    ).encode(),
                )
    return results


def validate(c):
    from cleaner.scripts.validate_acquisitions import process, reduce_events

    candidates = decode(read(c["candidates"]))
    rows = decode(read(c["inference"]))
    assert [r["candidate_id"] for r in rows] == [x["id"] for x in candidates]
    events = []
    rejected = []
    for row, candidate in zip(rows, candidates):
        try:
            checked = list(process(row, {"candidate": candidate}))
        except ValueError as exc:
            if str(exc) != "invalid evidence":
                raise
            rejected.append(
                {"candidate_id": candidate["id"], "reason": "invalid evidence"}
            )
        else:
            events.extend(checked)
    return {
        "checked": len(rows),
        "rejected": rejected,
        "events": list(reduce_events(events)),
    }


if __name__ == "__main__":
    c = json.loads(Path("config.json").read_text())
    try:
        send(c["ready"], b'{"ready":true}')
        start = time.monotonic()
        result = cpu(c) if c["kind"] == "cpu" else validate(c)
        send(c["result"], pack(result))
        send(
            c["end"],
            json.dumps(
                {
                    "seconds": time.monotonic() - start,
                    "records": len(result["events"])
                    if c["kind"] == "validation"
                    else len(result),
                }
            ).encode(),
        )
    except Exception as e:
        import traceback

        send(
            c["error"],
            json.dumps(
                {
                    "type": type(e).__name__,
                    "frames": [
                        [x.name, x.lineno]
                        for x in traceback.extract_tb(e.__traceback__)[-5:]
                    ],
                }
            ).encode(),
        )
        raise
