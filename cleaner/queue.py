"""All state changes take execution, allocation, shard locks in that order."""

import secrets

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb as J
from psycopg_pool import ConnectionPool

from .contracts import CloudPolicy, digest

ACTIVE = ("PROFILING", "QUEUED", "RUNNING")
TERMINAL = ("FAILED", "SUCCEEDED", "CANCELLED")


def one(db, sql, *args):
    row = db.execute(sql, args).fetchone()
    if row is None:
        raise ValueError("Unavailable or stale")
    return row


def event(db, eid, operation, payload):
    db.execute(
        "insert into outbox(execution,operation,payload) values(%s,%s,%s) on conflict do nothing",
        (eid, operation, J(payload)),
    )


def transition(db, eid, state, error=None):
    db.execute(
        "update processing_executions set state=%s,error=%s,updated=clock_timestamp() where id=%s",
        (state, error, eid),
    )
    if state in ("CANCELLED", "FAILED"):
        db.execute(
            "update shard_attempts set ended=now(),error='revoked' where execution=%s and ended is null",
            (eid,),
        )
        db.execute(
            "update processing_shards set state='REVOKED',expiry=null where execution=%s and state in ('PENDING','RUNNING','RETRY_WAIT')",
            (eid,),
        )
    if state in TERMINAL or state == "CANCEL_REQUESTED":
        event(db, eid, "cleanup", {})
        if state in TERMINAL:
            event(db, eid, "completion", {"state": state, "execution_id": eid})


def attempt_key(e, n, g):
    if n < 0:
        n = f"profile{-n}"
    return f"jobs/{e['job']}/executions/{e['id']}/attempts/{n}/{g}.json"


def failed(db, s, reason):
    retry = reason in ("lost", "transient") and s["generation"] < 3
    params = s["execution"], s["n"], s["generation"]
    db.execute(
        "update shard_attempts set ended=now(),error=%s where execution=%s and n=%s and generation=%s",
        (reason, *params),
    )
    db.execute(
        """update processing_shards set state=%s,expiry=null,retry=clock_timestamp()+(power(2,generation)+random())*interval '1 second'
 where execution=%s and n=%s and generation=%s""",
        ("RETRY_WAIT" if retry else "FAILED", *params),
    )
    if not retry:
        transition(db, s["execution"], "FAILED", f"shard {s['n']}: {reason}")


class Queue:
    def __init__(self, uri):
        self.pool = ConnectionPool(
            uri,
            open=True,
            min_size=1,
            max_size=6,
            kwargs={
                "row_factory": dict_row,
                "options": "-c search_path=cleaner,pg_catalog",
            },
        )
        self.db = self.pool.connection

    def job(self, tenant, project, owner, objective, policy):
        if policy["provider"] != "local":
            policy = CloudPolicy.model_validate(policy).model_dump()
        with self.db() as db:
            return one(
                db,
                "insert into cleaning_jobs(tenant,project,owner_id,objective,policy) values(%s,%s,%s,%s,%s) returning id",
                tenant,
                project,
                owner,
                objective,
                J(policy),
            )["id"]

    def cancel(self, job, eid):
        with self.db() as db:
            e = one(
                db,
                "select state from processing_executions where job=%s and id=%s for update",
                job,
                eid,
            )
            if e["state"] not in TERMINAL:
                transition(db, eid, "CANCEL_REQUESTED")

    def register(self, token):
        session = secrets.token_urlsafe(32)
        with self.db() as db:
            one(
                db,
                """update worker_allocations set bootstrap=null,session=%s,registered=coalesce(registered,clock_timestamp()),expires=clock_timestamp()+interval '5 minutes',heartbeat=now()
    where bootstrap=%s and state in ('STARTING','ACTIVE') and deadline>clock_timestamp() returning id""",
                digest(session),
                digest(token),
            )
        return session

    def auth(self, db, token):
        h = digest(token)
        e = one(
            db,
            """select e.*,r.kind from processing_executions e join dataset_revisions r on r.id=e.output_id
   where e.id=(select execution from worker_allocations where session=%s) for update of e""",
            h,
        )
        w = one(
            db,
            """update worker_allocations set heartbeat=clock_timestamp(),expires=clock_timestamp()+interval '5 minutes'
   where session=%s and state in ('STARTING','ACTIVE') and expires>clock_timestamp() and deadline>clock_timestamp() returning id""",
            h,
        )
        return e, w["id"]

    def claim(self, token):
        with self.db() as db:
            e, w = self.auth(db, token)
            if e["state"] not in ACTIVE:
                return {"action": "STOP"}
            eid = e["id"]
            s = db.execute(
                "select * from processing_shards where worker=%s and state='RUNNING'",
                (w,),
            ).fetchone()
            if not s:
                s = db.execute(
                    """with pick as (select n from processing_shards where execution=%s and state in ('PENDING','RETRY_WAIT')
      and (n<0)=%s and retry<=clock_timestamp() order by weight desc,n limit 1 for update skip locked)
     update processing_shards set state='RUNNING',worker=%s,generation=generation+1,expiry=clock_timestamp()+interval '180 seconds'
     where execution=%s and n in (select n from pick) returning *""",
                    (eid, e["state"] == "PROFILING", w, eid),
                ).fetchone()
                if not s:
                    return {"action": "WAIT", "delay": 2}
                db.execute(
                    "insert into shard_attempts(execution,n,generation,worker) values(%s,%s,%s,%s)",
                    (eid, s["n"], s["generation"], w),
                )
                if s["n"] >= 0:
                    transition(db, eid, "RUNNING")
            return {
                "action": "WORK",
                "n": s["n"],
                "generation": s["generation"],
                "kind": e["kind"],
                "revision": e["input_id"],
                "code": e["spec"]["code"],
                "profile": e["spec"]["profile"],
            }

    def lease(self, token, n, generation, action, receipt=None, reason=None):
        with self.db() as db:
            e, w = self.auth(db, token)
            p = e["id"], n, generation, w
            s = one(
                db,
                """select *,expiry>clock_timestamp() as valid from processing_shards
    where execution=%s and n=%s and generation=%s and worker=%s for update""",
                *p,
            )
            if action == "complete" and s["receipt"] and receipt == s["receipt"]:
                return receipt
            if e["state"] not in ACTIVE or s["state"] != "RUNNING" or not s["valid"]:
                raise ValueError("Lease revoked")
            if action == "objects":
                return s["manifest"], attempt_key(e, n, generation), e
            if action == "usage":
                if e["kind"] != "responses" or n < 0:
                    raise ValueError("Usage requires an inference lease")
                db.execute(
                    """update shard_attempts set usage=%s
                    where execution=%s and n=%s and generation=%s and worker=%s
                    and (usage is null or (usage->>'requests')::int < %s)""",
                    (J(receipt), *p, receipt["requests"]),
                )
            elif action == "heartbeat":
                one(
                    db,
                    "update processing_shards set expiry=clock_timestamp()+interval '180 seconds' where execution=%s and n=%s and expiry>clock_timestamp() returning n",
                    *p[:2],
                )
            elif action == "fail":
                failed(
                    db,
                    s,
                    reason
                    if reason in ("transient", "malformed", "oom", "code", "context")
                    else "unknown",
                )
            elif action == "complete":
                one(
                    db,
                    """update processing_shards set state='SUCCEEDED',receipt=%s,expiry=null
     where execution=%s and n=%s and generation=%s and worker=%s and expiry>clock_timestamp() returning n""",
                    J(receipt),
                    *p,
                )
                db.execute(
                    "update shard_attempts set ended=now(),receipt=%s where execution=%s and n=%s and generation=%s and worker=%s",
                    (J(receipt), *p),
                )
                db.execute(
                    "insert into benchmark_samples values(%s,%s,%s)",
                    (e["id"], e["plan"]["signature"], J(receipt["metrics"])),
                )
                if n < 0:
                    more = db.execute(
                        "select 1 from processing_shards where execution=%s and n<0 and state!='SUCCEEDED' limit 1",
                        (e["id"],),
                    ).fetchone()
                    if not more:
                        measurements = one(
                            db,
                            "select sum((receipt->'metrics'->>'elapsed')::float) seconds,sum(weight) bytes from processing_shards where execution=%s and n<0",
                            e["id"],
                        )
                        rate = float(measurements["bytes"]) / max(
                            0.001, measurements["seconds"]
                        )
                        plan = e["plan"]
                        plan.update(
                            throughput_bytes_s=rate,
                            confidence="profiled",
                            seconds=plan["inventory"]["bytes"] / rate,
                        )
                        db.execute(
                            "update processing_executions set plan=%s where id=%s",
                            (J(plan), e["id"]),
                        )
                        transition(db, e["id"], "QUEUED")
                    return receipt
                outstanding = db.execute(
                    "select 1 from processing_shards where execution=%s and state!='SUCCEEDED' limit 1",
                    (e["id"],),
                ).fetchone()
                transition(db, e["id"], "RUNNING" if outstanding else "VALIDATING")
                return receipt
            else:
                raise ValueError("Unknown action")
            return {"ok": True}

    def reap(self):
        with self.db() as db:
            for e in db.execute("""select *,deadline<=clock_timestamp() as late from processing_executions
     where state not in ('SUCCEEDED','FAILED','CANCELLED') order by id for update skip locked""").fetchall():
                eid = e["id"]
                if e["state"] == "CANCEL_REQUESTED":
                    transition(db, eid, "CANCELLED")
                elif e["late"]:
                    transition(db, eid, "FAILED", "deadline exceeded")
                elif e["state"] in ACTIVE:
                    for s in db.execute(
                        "select * from processing_shards where execution=%s and state='RUNNING' and expiry<=clock_timestamp() for update",
                        (eid,),
                    ).fetchall():
                        failed(db, s, "lost")
