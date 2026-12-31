"""Run only in the trusted operator process, after the agent submits its instructions."""

import time
from concurrent.futures import ThreadPoolExecutor

from ..openrouter import PROFILE, cost, prompt_bound
from ..scripts import extract_acquisitions


def extract(client, candidates, instructions):
    requests = []
    for m in candidates:
        focus = f" Focus on the occurrence of {m['keyword']!r} in [{m['block']}] at document offset {m['offset']}. Use evidence IDs exactly as shown, with no square brackets."
        req = next(
            extract_acquisitions.process(
                m,
                {
                    "instructions": instructions + focus,
                    "profile": PROFILE,
                },
            )
        )
        requests.append(req)
    bound = sum(prompt_bound(req["messages"]) for req in requests)
    if cost(bound, len(requests) * PROFILE["output"]) > 5:
        raise ValueError("Pilot inference budget exceeded")

    def one(req):
        start = time.monotonic()
        result, counts, finish = client(req)
        return {
            "id": req["id"],
            "candidate_id": req["candidate_id"],
            "result": result,
            "input_tokens": counts[0],
            "output_tokens": counts[1],
            "model": req["model"],
            "finish": finish,
            "error": None,
            "attempt": 1,
            "latency": time.monotonic() - start,
        }

    with ThreadPoolExecutor(max_workers=4) as pool:
        return list(pool.map(one, requests))
