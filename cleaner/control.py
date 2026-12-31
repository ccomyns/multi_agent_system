import logging
import multiprocessing
import secrets
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

from .contracts import digest
from .openrouter import PROFILE, TemporaryError
from .planning import STAGES
from .queue import one, transition
from .telemetry import monitor
from .worker import perform


def local_worker(service, bootstrap, processes):
    token = service.register(bootstrap)
    while True:
        task = service.claim(token)
        if task["action"] != "WORK":
            return
        lease = (token, task["n"], task["generation"])
        items, key, _ = service.objects(*lease)
        try:
            future = processes.submit(perform, task, items, service.store.get)
            while True:
                try:
                    data = future.result(timeout=30)
                    break
                except TimeoutError:
                    if future.done():
                        raise
                    service.lease(*lease, "heartbeat")
            service.store.put(key, data)
        except Exception as exc:  # noqa: BLE001 - isolate task failures and redact provider details
            logging.getLogger(__name__).error(
                "shard %s failed (%s)", task["n"], type(exc).__name__
            )
            service.lease(
                *lease,
                "fail",
                reason="malformed" if isinstance(exc, ValueError) else "code",
            )
            return
        service.complete(*lease, digest(data))


def allocations(service, provider):
    workers = []
    with service.db() as db:
        for w in db.execute(
            """select w.id from worker_allocations w join processing_executions e on e.id=w.execution
   where e.state in ('PROFILING','QUEUED','RUNNING') and w.provider=%s and w.state in ('INTENT','ACTIVE')
   and not exists(select 1 from processing_shards where worker=w.id and state='RUNNING')
   limit 8 for update of w skip locked""",
            (provider,),
        ).fetchall():
            token = secrets.token_urlsafe(32)
            db.execute(
                "update worker_allocations set state='ACTIVE',bootstrap=%s,session=null,started=coalesce(started,now()) where id=%s",
                (digest(token), w["id"]),
            )
            db.execute(
                "update outbox set delivered=now() where operation=%s",
                ("launch/" + w["id"],),
            )
            workers.append(token)
    return workers


def inference_worker(service, bootstrap, infer):
    token = service.register(bootstrap)
    while True:
        task = service.claim(token)
        if task["action"] != "WORK":
            return
        lease = (token, task["n"], task["generation"])
        if task["kind"] != "responses" or task["profile"] != PROFILE:
            service.lease(*lease, "fail", reason="code")
            return

        def send(req, lease=lease):
            # A revoked or expired lease must not start another paid request.
            service.lease(*lease, "heartbeat")
            return infer(req)

        def report(usage, lease=lease):
            service.lease(*lease, "usage", receipt=usage)

        try:
            items, key, _ = service.objects(*lease)
            data = perform(task, items, service.store.get, send, report)
            service.store.put(key, data)
            service.complete(*lease, digest(data))
        except TemporaryError:
            service.lease(*lease, "fail", reason="transient")
            return
        except ValueError:
            service.lease(*lease, "fail", reason="malformed")
            return


class InferencePool:
    """Run bounded inference consumers outside the scheduler thread."""

    def __init__(self, client):
        self.client = client
        self.pool = ThreadPoolExecutor(max_workers=8)
        self.pending = []

    def poll(self, service):
        if self.pending and not all(f.done() for f in self.pending):
            return
        for future in self.pending:
            try:
                future.result()
            except Exception as exc:  # noqa: BLE001 - leave lost leases for recovery
                logging.getLogger(__name__).warning(
                    "Inference stopped: %s", type(exc).__name__
                )
        self.pending = [
            self.pool.submit(inference_worker, service, bootstrap, self.client)
            for bootstrap in allocations(service, "openrouter")
        ]

    def close(self):
        self.pool.shutdown()
        self.client.close()


def start_local(service):
    workers = allocations(service, "local")
    if not workers:
        return
    with (
        ProcessPoolExecutor(
            max_workers=len(workers), mp_context=multiprocessing.get_context("spawn")
        ) as processes,
        ThreadPoolExecutor(max_workers=8) as pool,
    ):
        futures = [pool.submit(local_worker, service, t, processes) for t in workers]
        for f in futures:
            try:
                f.result()
            except ValueError:
                pass  # cancellation or lost lease


def cleanup(service):
    with service.db() as db:
        db.execute("""update worker_allocations w set state='STOPPED',session=null,bootstrap=null,ended=now()
   from processing_executions e where e.id=w.execution and e.state not in ('PROFILING','QUEUED','RUNNING')
   and (w.provider in ('local','openrouter') or w.state='INTENT') and w.state!='STOPPED'""")
        db.execute("""update outbox set delivered=now() where operation='cleanup' and delivered is null and not exists
   (select 1 from worker_allocations w where w.execution=outbox.execution and state!='STOPPED')""")
        db.execute("""update processing_executions e set reserved=0,spent=coalesce((plan->>'overhead_usd')::numeric,0)
   + case when plan ? 'api_reserve_usd' and exists (
       select 1 from shard_attempts a where a.execution=e.id and a.receipt is null)
     then (plan->>'api_reserve_usd')::numeric
     else coalesce((select sum((p.receipt->'usage'->>'cost_usd')::numeric) from processing_shards p where p.execution=e.id),0) end
   +coalesce(
   (select sum(extract(epoch from ended-started)*rate/3600) from worker_allocations w where w.execution=e.id),0)
   where reserved>0 and exists(select 1 from outbox o where o.execution=e.id and operation='cleanup' and delivered is not null)""")


def workflow(
    service, job, request, source=None, instructions="", cancel=False, sec_test=False
):
    from .service import revision

    with service.db() as db:
        if source is not None:
            rev = revision(db, job, source)
            if sec_test and (
                source != "raw/sec-pilot" or rev["lineage"]["documents"] != 100
            ):
                raise ValueError("SEC Test requires the registered 100-document pilot")
            if rev["kind"] != "source" or len(instructions) > 2000:
                raise ValueError("Invalid workflow")
            db.execute(
                "insert into workflows(job,request,source,instructions,source_revision) values(%s,%s,%s,%s,%s) on conflict do nothing",
                (job, request, source, instructions, rev["id"]),
            )
        row = one(
            db,
            "select * from workflows where job=%s and request=%s for update",
            job,
            request,
        )
        if source and (source, instructions) != (row["source"], row["instructions"]):
            raise ValueError("Request already used")
        if cancel:
            db.execute(
                "update workflows set cancelled=true where job=%s and request=%s",
                (job, request),
            )
    if cancel and row["current_id"]:
        service.cancel(job, row["current_id"])
    row["cancelled"] |= cancel
    return workflow_status(service, row)


def workflow_status(service, row):
    info = (
        service.status(row["job"], row["current_id"])
        if row["current_id"]
        else {"state": "PLANNING"}
    )
    info.update(monitor(service, row))
    if row["error"]:
        info.update(state="FAILED", error=row["error"])
    if row["cancelled"] and info["state"] not in ("FAILED", "CANCELLED"):
        info["state"] = "CANCEL_REQUESTED"
    if row["cancelled"] and (not row["current_id"] or info.get("revision")):
        info["state"] = "CANCELLED"
    return dict(
        **info,
        request=row["request"],
        stage=row["stage"],
        done=info["state"] in ("FAILED", "CANCELLED")
        or row["stage"] == 4
        and info["state"] == "SUCCEEDED",
    )


def advance(service):
    with service.db() as db:
        pending = db.execute("""select w.* from workflows w left join processing_executions e on e.id=w.current_id
    where not cancelled and w.error is null and stage<4 and (current_id is null or e.state='SUCCEEDED')""").fetchall()
    for row in pending:
        job, key, i = row["job"], row["request"], row["stage"]
        kind = list(STAGES)[i]
        name = f"runs/{key}/"
        args = {
            "script": "scripts/" + Path(STAGES[kind][1].__file__).name,
            "input": name + list(STAGES)[i - 1] if i else row["source"],
            "output": name + kind,
        }
        if row["source"] == "raw/sec-pilot":
            args["constraints"] = {"optimization": "speed"}
        if i == 2:
            args["instructions"] = row["instructions"]
        if i:
            args["revision"] = service.status(job, row["current_id"])["revision"]
        else:
            args["revision"] = row["source_revision"]
        try:
            result = service.submit(job, f"workflow/{key}/{i}", args)
        except (ValueError, KeyError) as exc:
            with service.db() as db:
                db.execute(
                    "update workflows set error=%s where job=%s and request=%s",
                    (str(exc)[:180], job, key),
                )
            continue
        with service.db() as db:
            db.execute(
                "update workflows set current_id=%s,stage=stage+1 where job=%s and request=%s and stage=%s",
                (result["execution_id"], job, key, i),
            )
            cancelled = one(
                db,
                "select cancelled from workflows where job=%s and request=%s",
                job,
                key,
            )["cancelled"]
        if cancelled:
            service.cancel(job, result["execution_id"])


def tick(service, cloud=None, reaper_only=False, *, inference=None):
    service.reap()
    cleanup(service)
    if cloud:
        cloud.reconcile(service, reaper_only)
    if reaper_only:
        with service.db() as db:
            for alert in db.execute("""select e.id,e.state from processing_executions e
               where (e.state in ('QUEUED','RUNNING','PROFILING','PUBLISHING','VALIDATING') and e.updated<now()-interval '10 minutes')
               or exists(select 1 from worker_allocations w where w.execution=e.id and w.state!='STOPPED' and w.deadline<now()+interval '60 seconds')
               or (e.reserved>0 and e.reserved*0.9<(select sum(extract(epoch from coalesce(ended,now())-started)*rate/3600) from worker_allocations w where w.execution=e.id))"""):
                logging.getLogger(__name__).error(
                    "Cleaner stalled or near budget execution=%s state=%s",
                    alert["id"],
                    alert["state"],
                )
        return
    advance(service)
    with service.db() as db:
        pending = db.execute("""select e.*,j.policy from processing_executions e join cleaning_jobs j on j.id=e.job
   where state in ('PLANNING','VALIDATING','PUBLISHING') order by e.id""").fetchall()
    for e in pending:
        try:
            if e["state"] == "PLANNING":
                if e["spec"]["profile"] == PROFILE and inference is None:
                    raise ValueError("OpenRouter dispatch is disabled")
                service.schedule(e, e["policy"])
            else:
                service.publish(e)
        except (ValueError, KeyError, TypeError) as exc:
            with service.db() as db:
                state = one(
                    db,
                    "select state from processing_executions where id=%s for update",
                    e["id"],
                )["state"]
                if state in ("PLANNING", "VALIDATING", "PUBLISHING"):
                    transition(
                        db,
                        e["id"],
                        "FAILED",
                        str(exc)[:180]
                        if type(exc) is ValueError
                        else type(exc).__name__,
                    )
        except Exception as exc:  # noqa: BLE001 - one unavailable store must not starve other executions
            logging.getLogger(__name__).error(
                "Cleaner retry execution=%s class=%s", e["id"], type(exc).__name__
            )
    if inference:
        inference.poll(service)
    start_local(service)
    cleanup(service)
