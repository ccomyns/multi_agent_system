"""Stage-level measurements for hand-labeled cases. Recorded responses test plumbing only."""

import json
import time

from .fixture import documents
from .planning import FAKE
from .scripts import (
    extract_acquisitions,
    find_acquisition_passages,
    parse_sec,
    validate_acquisitions,
)


def evaluate():
    start = time.monotonic()
    rows = []
    size = docs = candidates = tokens = 0
    sufficient = set()
    correct = set()
    labels = {("bruker", "Recipe", "2025-04-14")}
    for doc, data in documents():
        docs += 1
        size += len(data)
        parsed = next(parse_sec.process(doc, {"bytes": data}))
        for c in find_acquisition_passages.process(parsed, {"revision": 1}):
            tokens += c["tokens"]
            candidates += 1
            if c["document_id"] == "bruker" and {"b1", "b2", "b4"} <= set(
                c["block_ids"]
            ):
                sufficient.add(("bruker", "Recipe", "2025-04-14"))
            req = next(extract_acquisitions.process(c, {"profile": FAKE}))
            response = extract_acquisitions.recorded(req)
            for event in response["events"]:
                if event["status"] == "closed":
                    correct.add((doc["document_id"], event["target"], event["closed"]))
            rows.extend(
                validate_acquisitions.process(
                    {"candidate_id": c["id"], "result": response}, {"candidate": c}
                )
            )
    final = [
        e
        for e in validate_acquisitions.reduce_events(rows)
        if e["review"] == "accepted"
    ]
    tp = sum(("bruker", e["target"], e["closed"]) in labels for e in final)
    return {
        "dataset": "synthetic, recorded responses",
        "documents": docs,
        "bytes": size,
        "seconds": time.monotonic() - start,
        "candidates": candidates,
        "retrieval": [len(sufficient & labels), len(labels)],
        "conditional_extraction": [len(correct & sufficient), len(sufficient)],
        "precision": [tp, len(final)],
        "recall": [tp, len(labels)],
        "passage_tokens": tokens,
        "provider_usd": 0,
        "full_run_estimate": None,
    }


if __name__ == "__main__":
    print(json.dumps(evaluate(), indent=2))
