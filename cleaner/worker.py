"""Reviewed transforms only. Remote workers receive no S3 or database credentials."""

import json
import os
import resource
import threading
import time

from .contracts import Response, digest, encode
from .planning import STAGES, bundle
from .scripts.extract_acquisitions import local_review, recorded
from .storage import LIMIT, checked, read_rows


def inputs(kind, items, get):
    for i in items:
        data = get(i)
        if kind == "parsed":
            yield i, {"bytes": data}
        elif kind == "responses":
            for req in json.loads(data):
                yield req, {}
        else:
            for row in read_rows(data):
                yield row, {"candidate": row["candidate"]} if kind == "events" else {}


def perform(task, items, get, infer=None, report=None):
    start = time.monotonic()
    cpu = time.process_time()
    kind = task["kind"]
    if digest(bundle(kind)) != task["code"]:
        raise ValueError("Image mismatch")
    rows = []
    coverage = []
    usage_total = {"requests": 0, "input_tokens": 0, "output_tokens": 0, "seconds": 0.0}
    last_report = 0
    size = 0
    for doc, ctx in inputs(kind, items, get):
        coverage.append(doc.get("id", doc.get("document_id")))
        if kind == "responses":
            before = time.monotonic()
            if infer:
                result, usage, finish = infer(doc)
            elif task["profile"]["revision"] == "sec-rules-1":
                result, usage, finish = local_review(doc), [0, 0], "stop"
            elif task["profile"]["revision"] == "fixture-1":
                result, usage, finish = recorded(doc), [doc["tokens"], 0], "stop"
            else:
                raise ValueError("Trusted inference controller required")
            latency = time.monotonic() - before
            if report and infer:
                usage_total["requests"] += 1
                usage_total["input_tokens"] += usage[0]
                usage_total["output_tokens"] += usage[1]
                usage_total["seconds"] += latency
                if time.monotonic() - last_report >= 2:
                    report(usage_total.copy())
                    last_report = time.monotonic()
            out = [
                {
                    "id": doc["id"],
                    "candidate_id": doc["candidate_id"],
                    "model": doc["model"],
                    "result": Response.model_validate(result).model_dump(mode="json"),
                    "input_tokens": usage[0],
                    "output_tokens": usage[1],
                    "finish": finish,
                    "attempt": task["generation"],
                    "latency": latency,
                    "error": None if finish == "stop" else finish,
                }
            ]
        else:
            ctx.update(revision=task["revision"])
            out = STAGES[kind][1].process(doc, ctx)
        for row in out:
            size += len(encode(row))
            if size > LIMIT - 4096:
                raise ValueError("Output exceeds bounded buffer")
            rows.append(row)
    return encode(
        {
            "rows": rows,
            "coverage": coverage,
            "metrics": {
                "cpu": time.process_time() - cpu,
                "elapsed": time.monotonic() - start,
                "peak_rss": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                "bytes": sum(i["size"] for i in items),
                "records": len(rows),
                "output": size,
            },
        }
    )


def remote():
    import httpx

    url = os.environ["CLEANER_BROKER"]
    if not url.startswith("https://"):
        raise ValueError("TLS required")
    with httpx.Client(timeout=45) as client:

        def call(action, **body):
            r = client.post(
                url + "/workers/" + action,
                json=body,
                headers={"Authorization": "Bearer " + token},
            )
            if r.status_code != 200:
                raise RuntimeError("Broker rejected " + action)
            return r.json()

        token = os.environ.pop("CLEANER_BOOTSTRAP")
        token = call("register")["session"]
        while True:
            task = call("claim")
            if task["action"] == "STOP":
                return
            if task["action"] == "WAIT":
                time.sleep(task["delay"])
                continue
            lease = {k: task[k] for k in ("n", "generation")}
            stop = threading.Event()

            def beat(stop=stop, lease=lease):
                while not stop.wait(30):
                    try:
                        call("heartbeat", **lease)
                    except (RuntimeError, httpx.HTTPError):
                        stop.set()

            thread = threading.Thread(target=beat, daemon=True)
            thread.start()
            try:
                if task["kind"] == "responses":
                    raise ValueError("Inference is controller-only")
                links = call("objects", **lease)

                def fetch(ref, stop=stop, links=links):
                    if stop.is_set():
                        raise RuntimeError("Lease lost")
                    link = next(i["url"] for i in links["inputs"] if i["ref"] == ref)
                    with client.stream("GET", link) as r:
                        if r.status_code != 200:
                            raise RuntimeError("Object unavailable")
                        buf = bytearray()
                        for chunk in r.iter_bytes():
                            buf.extend(chunk)
                            if len(buf) > LIMIT:
                                raise ValueError("Oversized input")
                        return checked(ref, bytes(buf))

                data = perform(task, [i["ref"] for i in links["inputs"]], fetch)
                if stop.is_set():
                    return
                # Processing can outlive the initial signed URL.
                links = call("objects", **lease)
                r = client.put(
                    links["upload"], content=data, headers={"If-None-Match": "*"}
                )
                if r.status_code != 200:
                    raise RuntimeError("Upload rejected")
                call("complete", **lease, sha256=digest(data))
            except Exception as exc:  # noqa: BLE001 - isolate task failures and redact provider details
                call(
                    "fail",
                    **lease,
                    reason="malformed" if isinstance(exc, ValueError) else "transient",
                )
            finally:
                stop.set()
                thread.join()


if __name__ == "__main__":
    try:
        remote()
    except Exception:  # noqa: BLE001 - keep signed URLs out of worker logs
        raise SystemExit("Worker stopped")
