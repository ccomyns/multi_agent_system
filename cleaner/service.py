"""Trusted coordinator. No database transactions span worker compute or object transfers."""

import json
import secrets

from .contracts import Attempt, InferenceRow, Source, Submission, digest, encode, path
from .openrouter import PROFILE, cost, prompt_bound
from .planning import FAKE, SEC_LOCAL, STAGES, bundle, inventory, plan, resolve
from .queue import J, Queue, event, one, transition
from .scripts.validate_acquisitions import reduce_events
from .storage import parquet, read_rows
from .worker import inputs

LOCAL = {
    "workers": 4,
    "timeout": 1800,
    "cpu_rate": 0,
    "budget": 5,
    "platform_budget": 20,
    "image": "local",
    "provider": "local",
    "targets": [],
}


def prefix(e):
    return f"jobs/{e['job']}/executions/{e['id']}"


def revision(db, job, name, rev=None):
    path(name)
    if rev is None:
        rev = one(
            db, "select revision from aliases where job=%s and name=%s", job, name
        )["revision"]
    return one(
        db,
        "select * from dataset_revisions where job=%s and id=%s and manifest is not null and name=%s",
        job,
        rev,
        name,
    )


def promote(db, job, name, rev, previous):
    if previous is None:
        sql = "insert into aliases(job,name,revision) values(%s,%s,%s) on conflict do nothing returning revision"
        args = (job, name, rev)
    else:
        sql = "update aliases set revision=%s where job=%s and name=%s and revision=%s returning revision"
        args = (rev, job, name, previous)
    if not db.execute(sql, args).fetchone():
        raise ValueError("Output alias changed")


class Cleaner(Queue):
    def __init__(self, uri, store, platform_budget=20):
        super().__init__(uri)
        self.store = store
        self.platform_budget = platform_budget

    def load(self, ref):
        return json.loads(self.store.get(ref))

    def register_source(self, job, name, items, public_sec=False):
        path(name)
        if not name.startswith("raw/"):
            raise ValueError("Expected raw alias")
        files = [Source.model_validate(i).model_dump() for i in items]
        for item in files:
            path(item["key"])
            if (
                item["version"] in ("", "null")
                or not item["document_id"]
                or len(item["sha256"]) != 64
            ):
                raise ValueError("Missing immutable source identity")
        if len({i["document_id"] for i in files}) != len(files):
            raise ValueError("Duplicate document")
        manifest = encode(
            {"files": files, "kind": "source", "quality": {"documents": len(files)}}
        )
        ref = self.store.put(f"jobs/{job}/sources/{digest(manifest)}.json", manifest)
        with self.db() as db:
            rev = one(
                db,
                "insert into dataset_revisions(job,name,kind,manifest,lineage,public_sec) values(%s,%s,'source',%s,%s,%s) returning id",
                job,
                name,
                J(ref),
                J({"documents": len(files)}),
                public_sec,
            )["id"]
            db.execute(
                "insert into aliases values(%s,%s,%s) on conflict(job,name) do update set revision=excluded.revision where aliases.revision<excluded.revision",
                (job, name, rev),
            )
            return rev

    def submit(self, job, key, args, dry=False, staged=None):
        req = Submission.model_validate(args)
        kind = resolve(req.script)
        if req.output == req.input or req.output.split("/")[0] in (
            "raw",
            "cleaned",
            "jobs",
        ):
            raise ValueError("Invalid output")
        if not key or len(key) > 180:
            raise ValueError("Invocation required")
        code = bundle(kind)
        if staged is not None and staged != code:
            raise ValueError("Script is not reviewed")
        request = req.model_dump()
        with self.db() as db:
            policy = one(
                db, "select policy from cleaning_jobs where id=%s for update", job
            )["policy"]
            old = db.execute(
                "select * from processing_executions where job=%s and invocation=%s",
                (job, key),
            ).fetchone()
            if old and not dry:
                if old["spec"]["request"] != request:
                    raise ValueError("Invocation reused with different arguments")
                return self.answer(old)
            source = revision(db, job, req.input, req.revision)
            if source["kind"] != STAGES[kind][0]:
                raise ValueError("Wrong input schema")
            local = policy["provider"] == "local"
            profile = None
            if kind == "responses":
                if local and not policy.get("external_inference"):
                    profile = SEC_LOCAL if policy.get("sec_test") else FAKE
                else:
                    if not (
                        source["public_sec"]
                        and policy.get("external_inference")
                        and policy.get("paid")
                    ):
                        raise ValueError("External inference disabled")
                    profile = PROFILE
            if not local and not dry and not policy.get("paid"):
                raise ValueError("Paid dispatch disabled")
            spec = {
                "request": request,
                "kind": kind,
                "code": digest(code),
                "profile": profile,
                "image": policy["image"],
                "constraints": request["constraints"],
            }
            if not dry:
                in_flight = one(
                    db,
                    "select count(*) as n from processing_executions where job=%s and state not in ('FAILED','SUCCEEDED','CANCELLED')",
                    job,
                )
                if in_flight["n"] >= 8:
                    raise ValueError("Too many active executions")
                prev = db.execute(
                    "select revision from aliases where job=%s and name=%s",
                    (job, req.output),
                ).fetchone()
                out = one(
                    db,
                    "insert into dataset_revisions(job,name,kind,lineage,public_sec) values(%s,%s,%s,%s,%s) returning id",
                    job,
                    req.output,
                    kind,
                    J({"parent": source["id"], "code": spec["code"]}),
                    source["public_sec"],
                )["id"]
                e = one(
                    db,
                    """insert into processing_executions(job,invocation,spec,input_id,output_id,previous,deadline)
      values(%s,%s,%s,%s,%s,%s,clock_timestamp()+%s*interval '1 second') returning *""",
                    job,
                    key,
                    J(spec),
                    source["id"],
                    out,
                    prev and prev["revision"],
                    policy["timeout"],
                )
                return self.answer(e)
        return self.prepare(source, spec, policy, None)[1]

    def answer(self, e):
        return {
            "cleaning_job_id": e["job"],
            "execution_id": e["id"],
            "state": e["state"],
            "output": e["spec"]["request"]["output"],
        }

    def inspect(self, job, name, rev=None):
        with self.db() as db:
            r = revision(db, job, name, rev)
        m = self.load(r["manifest"])
        files = m["files"]
        sample = (
            files[:2]
            if r["kind"] == "source"
            else read_rows(self.store.get(files[0]))[:2]
            if files
            else []
        )
        return {
            "name": name,
            "revision": r["id"],
            "schema": r["kind"],
            "lineage": r["lineage"],
            "inventory": inventory(files),
            "quality": m["quality"],
            "sample": sample
            if len(encode(sample)) <= 16000
            else "Sample exceeds 16 KB",
        }

    def prepare(self, source, spec, policy, e):
        items = self.load(source["manifest"])["files"]
        prompt_tokens = 0
        if spec["kind"] == "responses":
            prepared = []
            profile = spec["profile"]
            external = profile == PROFILE
            if not external and profile not in (FAKE, SEC_LOCAL):
                raise ValueError("Invalid inference policy")
            token_bound = 0
            request_count = 0
            for item in items:
                requests = []
                for c in read_rows(self.store.get(item)):
                    req = next(
                        STAGES["responses"][1].process(
                            c,
                            {
                                "profile": profile,
                                "instructions": spec["request"]["instructions"],
                            },
                        )
                    )
                    count = len(encode(req["messages"]).split())
                    bound = prompt_bound(req["messages"]) if external else count
                    if bound + req["cap"] > profile["context"]:
                        raise ValueError("Context overflow")
                    prompt_tokens += count
                    token_bound += bound
                    request_count += 1
                    requests.append(req)
                if not requests:
                    continue
                # Limit replay exposure on lease loss and distribute large input files.
                width = 16 if external else len(requests)
                for offset in range(0, len(requests), width):
                    chunk = requests[offset : offset + width]
                    data = encode(chunk)
                    ref = (
                        self.store.put(
                            f"{prefix(e)}/manifests/{digest(data)}.json", data
                        )
                        if e
                        else {"key": digest(data), "size": len(data), "version": "dry"}
                    )
                    prepared.append(
                        dict(
                            **ref,
                            seconds=len(chunk) * (2 if external else 0.01),
                            evidence=item,
                        )
                    )
            items = prepared
        _, initial = plan(items, spec, policy)
        with self.db() as db:
            sample = db.execute(
                """select avg((metrics->>'bytes')::float / greatest(.01,(metrics->>'elapsed')::float)) as rate from benchmark_samples b join processing_executions e on b.execution=e.id where e.job=%s and signature=%s""",
                (source["job"], initial["signature"]),
            ).fetchone()
        groups, details = plan(items, spec, policy, sample["rate"])
        if spec["kind"] == "responses":
            details["prompt_tokens"] = prompt_tokens
            details["requests"] = request_count
            if external:
                # Each lease gets at most three attempts including lost leases.
                outputs = request_count * profile["output"]
                reserve = 3 * cost(token_bound, outputs)
                details["api_reserve_usd"] = reserve
                details["reserve_usd"] += reserve
                details["estimate_usd"] += cost(prompt_tokens, outputs)
                details["allowed"] &= details["reserve_usd"] <= min(
                    policy["budget"], spec["constraints"]["max_cost_usd"]
                )
        return groups, details

    def schedule(self, e, policy):
        with self.db() as db:
            source = one(
                db, "select * from dataset_revisions where id=%s", e["input_id"]
            )
        spec = e["spec"]
        eid = e["id"]
        if digest(bundle(spec["kind"])) != spec["code"]:
            raise ValueError("Code changed before scheduling")
        groups, details = self.prepare(source, spec, policy, e)
        if not details["allowed"]:
            raise ValueError(
                "Reservation or estimated work exceeds cost or runtime limit"
            )
        samples = []
        if (
            len(groups) > 1
            and spec["kind"] != "responses"
            and details["confidence"] == "low"
        ):
            classes = {}
            for group in groups:
                for item in group:
                    classes.setdefault(item.get("format", "parquet"), []).append(item)
            for _, items in sorted(classes.items()):
                ordered = sorted(items, key=lambda i: i["size"])
                samples.extend(
                    [ordered[i]] for i in sorted({0, len(items) // 2, len(items) - 1})
                )
        details["profile_shards"] = len(samples)
        self.store.put(prefix(e) + "/spec/transform.py", bundle(spec["kind"]))
        self.store.put(
            prefix(e) + "/spec/run.json",
            encode({"spec": spec, "plan": details, "input": source["manifest"]}),
        )
        shards = []
        for n, g in enumerate(samples + groups, start=-len(samples)):
            ref = self.store.put(f"{prefix(e)}/manifests/shard{n}.json", encode(g))
            units = (
                sum(i["rows"] for i in g) if spec["kind"] == "candidates" else len(g)
            )
            shards.append((eid, n, J(ref), units, sum(i["size"] for i in g)))
        with self.db() as db:
            db.execute("select pg_advisory_xact_lock(437210)")
            if (
                one(
                    db,
                    "select state from processing_executions where id=%s for update",
                    eid,
                )["state"]
                != "PLANNING"
            ):
                return
            ledger = one(
                db,
                "select coalesce(sum(reserved+spent),0) total,coalesce(sum(reserved+spent) filter(where job=%s),0) own from processing_executions",
                e["job"],
            )
            amount = details["reserve_usd"]
            if (
                float(ledger["total"]) + amount > self.platform_budget
                or float(ledger["own"]) + amount > policy["budget"]
            ):
                raise ValueError("Budget unavailable")
            with db.cursor() as cur:
                cur.executemany(
                    "insert into processing_shards(execution,n,manifest,units,weight) values(%s,%s,%s,%s,%s)",
                    shards,
                )
            db.execute(
                "update processing_executions set plan=%s,reserved=%s where id=%s",
                (J(details), amount, eid),
            )
            transition(
                db,
                eid,
                "PROFILING" if samples else "QUEUED" if shards else "VALIDATING",
            )
            for _ in range(details["workers"]):
                wid = "cleaner-" + secrets.token_hex(16)
                provider = (
                    "openrouter"
                    if spec["profile"] == PROFILE
                    else "local"
                    if policy["provider"] == "local"
                    else "batch"
                )
                db.execute(
                    "insert into worker_allocations(id,execution,provider,deadline,rate,shape) values(%s,%s,%s,%s,%s,%s)",
                    (
                        wid,
                        eid,
                        provider,
                        e["deadline"],
                        details["hourly"],
                        J({"image": spec["image"]}),
                    ),
                )
                event(db, eid, "launch/" + wid, {"worker": wid})

    def objects(self, token, n, generation):
        ref, key, e = self.lease(token, n, generation, "objects")
        return self.load(ref), key, e

    def complete(self, token, n, generation, sha256):
        with self.db() as db:
            e, w = self.auth(db, token)
            s = one(
                db,
                "select receipt from processing_shards where execution=%s and n=%s and generation=%s and worker=%s",
                e["id"],
                n,
                generation,
                w,
            )
            if s["receipt"]:
                if s["receipt"]["file"]["sha256"] != sha256:
                    raise ValueError("Receipt mismatch")
                return s["receipt"]
        items, key, e = self.objects(token, n, generation)
        ref = self.store.head(key)
        if ref["sha256"] != sha256:
            raise ValueError("Checksum mismatch")
        output = self.load(ref)
        attempt = Attempt.model_validate(output, strict=True)
        if attempt.metrics.records != len(attempt.rows) or attempt.metrics.bytes != sum(
            i["size"] for i in items
        ):
            raise ValueError("Output metrics mismatch")
        kind = e["kind"]
        expected = [
            d.get("id", d.get("document_id"))
            for d, _ in inputs(kind, items, self.store.get)
        ]
        if output["coverage"] != expected or len(set(expected)) != len(expected):
            raise ValueError("Missing coverage")
        rows = output["rows"]
        if kind in ("parsed", "responses") and [r["id"] for r in rows] != expected:
            raise ValueError("Output ID mismatch")
        if kind == "responses":
            for r, (req, _) in zip(rows, inputs(kind, items, self.store.get)):
                if (
                    r["candidate_id"] != req["candidate_id"]
                    or r["model"] != req["model"]
                    or r["error"]
                    or r["finish"] != "stop"
                ):
                    raise ValueError("Invalid response")
                response = InferenceRow.model_validate(r)
                if (
                    response.attempt != generation
                    or response.output_tokens > req["cap"]
                    or response.input_tokens + response.output_tokens
                    > e["spec"]["profile"]["context"]
                ):
                    raise ValueError("Invalid generation or usage")
        if kind == "candidates" and any(r["document_id"] not in expected for r in rows):
            raise ValueError("Unknown document")
        receipt = {
            "file": ref,
            "metrics": output["metrics"],
            "rows": len(rows),
            "covered": len(expected),
        }
        if kind == "responses":
            receipt["usage"] = {
                "requests": len(rows),
                "input_tokens": sum(r["input_tokens"] for r in rows),
                "output_tokens": sum(r["output_tokens"] for r in rows),
                "seconds": sum(r["latency"] for r in rows),
            }
            if e["spec"]["profile"] == PROFILE:
                receipt["usage"]["cost_usd"] = cost(
                    receipt["usage"]["input_tokens"], receipt["usage"]["output_tokens"]
                )
        return self.lease(token, n, generation, "complete", receipt)

    def publish(self, e):
        eid = e["id"]
        job = e["job"]
        rev = e["output_id"]
        spec = e["spec"]
        kind = spec["kind"]
        with self.db() as db:
            current = one(
                db,
                "select state from processing_executions where id=%s for update",
                eid,
            )
            if current["state"] not in ("VALIDATING", "PUBLISHING"):
                return
            shards = db.execute(
                "select * from processing_shards where execution=%s and n>=0 order by n",
                (eid,),
            ).fetchall()
            if len(shards) != e["plan"]["shards"] or any(
                s["state"] != "SUCCEEDED" for s in shards
            ):
                raise ValueError("Incomplete coverage")
            transition(db, eid, "PUBLISHING")
        root = f"jobs/{job}/artifacts/{spec['request']['output']}/{rev}"
        files = []
        events = []
        seen = set()
        quality = {
            "covered": 0,
            "rows": 0,
            "errors": 0,
            "conflicts": 0,
            "duplicates": 0,
            "review": 0,
            "tokens": 0,
            "matches": 0,
            "reserved_usd": float(e["reserved"]),
        }

        def emit(rows):
            if not rows:
                return
            data = parquet(rows)
            ref = self.store.put(f"{root}/{len(files)}.parquet", data)
            self.store.get(ref)
            files.append(dict(**ref, expanded=len(encode(rows)), rows=len(rows)))
            quality["rows"] += len(rows)

        for s in shards:
            out = self.load(s["receipt"]["file"])
            rows = out["rows"]
            if seen.intersection(out["coverage"]):
                raise ValueError("Overlapping coverage")
            seen.update(out["coverage"])
            quality["covered"] += len(out["coverage"])
            if kind == "events":
                events.extend(rows)
                if len(events) > 100000:
                    raise ValueError("Single reducer limit exceeded")
                continue
            if kind == "parsed":
                quality["tokens"] += sum(
                    len(block["text"].split())
                    for row in rows
                    for block in row["blocks"]
                )
            if kind == "responses":
                evidence = {
                    c["id"]: c
                    for item in self.load(s["manifest"])
                    for c in read_rows(self.store.get(item["evidence"]))
                }
                for r in rows:
                    r["candidate"] = evidence[r["candidate_id"]]
                    quality["tokens"] += r["input_tokens"] + r["output_tokens"]
            if kind == "candidates":
                quality["matches"] += sum(len(r["matches"]) for r in rows)
                quality["tokens"] += sum(r["tokens"] for r in rows)
            emit(rows)
        if kind == "candidates":
            with self.db() as db:
                parent = one(
                    db,
                    "select manifest from dataset_revisions where id=%s",
                    e["input_id"],
                )
            quality["input_tokens"] = self.load(parent["manifest"])["quality"]["tokens"]
            quality["tokens_saved"] = quality["input_tokens"] - quality["tokens"]
            quality["candidates"] = quality["rows"]
            quality["merged_window_ratio"] = (
                1 - quality["rows"] / quality["matches"] if quality["matches"] else 0
            )
        if kind == "events":
            rows = list(reduce_events(events))
            quality.update(
                duplicates=len(events) - len(rows),
                conflicts=sum(bool(r["conflicts"]) for r in rows),
                review=sum(r["review"] != "accepted" for r in rows),
            )
            emit(rows)
        manifest = self.store.put(
            root + "/manifest.json",
            encode(
                {
                    "files": files,
                    "quality": quality,
                    "revision": rev,
                    "input": e["input_id"],
                    "spec": spec,
                    "plan": e["plan"],
                }
            ),
        )
        with self.db() as db:
            if (
                one(
                    db,
                    "select state from processing_executions where id=%s for update",
                    eid,
                )["state"]
                != "PUBLISHING"
            ):
                return
            promote(db, job, spec["request"]["output"], rev, e["previous"])
            db.execute(
                "update dataset_revisions set manifest=%s where id=%s",
                (J(manifest), rev),
            )
            transition(db, eid, "SUCCEEDED")

    def status(self, job, eid):
        with self.db() as db:
            e = one(
                db,
                "select * from processing_executions where job=%s and id=%s",
                job,
                eid,
            )
            counts = db.execute(
                """select state,count(*) n,sum(weight) bytes,sum(generation) attempts from processing_shards where execution=%s and n>=0 group by state""",
                (eid,),
            ).fetchall()
            utilization = one(
                db,
                """select coalesce(sum(extract(epoch from coalesce(ended,now())-started)*rate/3600),0)::float as cost from worker_allocations where execution=%s""",
                eid,
            )
            progress = one(
                db,
                """select coalesce(max((metrics->>'peak_rss')::bigint),0) as peak,
             coalesce(sum((metrics->>'elapsed')::float),0) as seconds from benchmark_samples where execution=%s""",
                eid,
            )
            remaining = one(
                db,
                "select count(*) n from worker_allocations where execution=%s and state!='STOPPED'",
                eid,
            )["n"]
            failed_shards = db.execute(
                "select n,manifest from processing_shards where execution=%s and state='FAILED' order by n limit 10",
                (eid,),
            ).fetchall()
            r = one(
                db, "select manifest from dataset_revisions where id=%s", e["output_id"]
            )
        done = sum(int(c["bytes"]) for c in counts if c["state"] == "SUCCEEDED")
        total = sum(int(c["bytes"]) for c in counts)
        speed = done / progress["seconds"] if progress["seconds"] else 0
        return dict(
            **self.answer(e),
            progress=done / total if total else float(e["state"] == "SUCCEEDED"),
            peak_rss=progress["peak"],
            throughput_bytes_s=speed,
            eta_seconds=(total - done) / speed / max(remaining, 1) if speed else None,
            accrued_compute_usd=utilization["cost"],
            retries=sum(max(0, int(c["attempts"]) - c["n"]) for c in counts),
            revision=e["output_id"] if r["manifest"] else None,
            quality=self.load(r["manifest"])["quality"] if r["manifest"] else None,
            shards={c["state"]: c["n"] for c in counts},
            bytes_processed=sum(
                c["bytes"] for c in counts if c["state"] == "SUCCEEDED"
            ),
            last_progress=e["updated"].isoformat(),
            error=e["error"],
            plan=e["plan"],
            reserved_usd=float(e["reserved"]),
            spent_usd=float(e["spent"]),
            allocations_remaining=remaining,
            review=[
                {
                    "shard": s["n"],
                    "inputs": [
                        item.get("document_id", item["key"])
                        for item in self.load(s["manifest"])
                    ],
                }
                for s in failed_shards
            ],
        )

    def promote_shared(self, job, rev, target, previous=None):
        path(target)
        with self.db() as db:
            j = one(db, "select * from cleaning_jobs where id=%s", job)
            if (
                not target.startswith("cleaned/")
                or target not in j["policy"]["targets"]
                or j["policy"]["provider"] == "local"
            ):
                raise ValueError("Publication not authorized")
            r = one(
                db,
                "select * from dataset_revisions where job=%s and id=%s and kind='events' and manifest is not null",
                job,
                rev,
            )
        m = self.load(r["manifest"])
        if m["quality"]["review"] or m["quality"]["errors"]:
            raise ValueError("Resolve review items first")
        root = f"{target}/{job}/{rev}"
        files = []
        for i, f in enumerate(m["files"]):
            ref = self.store.put(f"{root}/{i}.parquet", self.store.get(f))
            self.store.get(ref)
            files.append(f | ref)
        ref = self.store.put(root + "/manifest.json", encode(m | {"files": files}))
        scope = j["tenant"], j["project"], target
        with self.db() as db:
            db.execute(
                "insert into publications values(%s,%s,%s,%s,%s) on conflict do nothing",
                (*scope, rev, J(ref)),
            )
            if previous is None:
                row = db.execute(
                    "insert into shared_aliases values(%s,%s,%s,%s) on conflict do nothing returning revision",
                    (*scope, rev),
                ).fetchone()
            else:
                row = db.execute(
                    "update shared_aliases set revision=%s where tenant=%s and project=%s and name=%s and revision=%s and revision<%s returning revision",
                    (rev, *scope, previous, rev),
                ).fetchone()
            if (
                not row
                and one(
                    db,
                    "select revision from shared_aliases where tenant=%s and project=%s and name=%s",
                    *scope,
                )["revision"]
                != rev
            ):
                raise ValueError("Publication race")
        return {"revision": rev, "target": target}
