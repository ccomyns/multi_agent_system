"""Deploy /workers separately from private /tools ingress."""

import re
import threading
import time

from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse

from .contracts import Usage, digest
from .control import workflow
from .planning import resolve
from .telemetry import stages


def app_for(service, grants, enabled=False):
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    limits = {}
    lock = threading.Lock()

    def bearer(header):
        if not header.startswith("Bearer ") or len(header) < 30:
            raise HTTPException(401)
        token = header[7:]
        return token

    @app.exception_handler(ValueError)
    async def invalid(request, exc):
        return JSONResponse(
            status_code=409,
            content={
                "error": str(exc)[:180]
                if type(exc) is ValueError
                else "Invalid parameters"
            },
        )

    @app.exception_handler(KeyError)
    async def bad(request, exc):
        return JSONResponse(status_code=400, content={"error": "Missing field"})

    @app.post("/workers/{action}")
    def worker(action: str, body: dict, authorization: str = Header()):
        token = bearer(authorization)
        if action == "register":
            return {"session": service.register(token)}
        with lock:
            minute = int(time.monotonic() / 60)
            if len(limits) > 4096:
                limits.clear()
            key = digest(token), minute
            limits[key] = limits.get(key, 0) + 1
            if limits[key] > 300:
                raise HTTPException(429)
        if action == "claim":
            return service.claim(token)
        lease = token, int(body["n"]), int(body["generation"])
        if action == "objects":
            items, key, _e = service.objects(*lease)
            return service.store.authorize(
                [{k: v for k, v in i.items() if k != "evidence"} for i in items], key
            )
        if action == "usage":
            usage = Usage.model_validate(body["usage"])
            return service.lease(*lease, action, receipt=usage.model_dump())
        if action == "complete":
            return service.complete(*lease, body["sha256"])
        if action in ("heartbeat", "fail"):
            return service.lease(*lease, action, reason=body.get("reason"))
        raise HTTPException(404)

    @app.post("/tools/{action}")
    def tools(action: str, body: dict, authorization: str = Header()):
        grant = grants.get(digest(bearer(authorization)))
        if not grant:
            raise HTTPException(403)
        job = grant["job"]
        if action == "context":
            with service.db() as db:
                active = db.execute(
                    "select id,state from processing_executions where job=%s and state not in ('FAILED','CANCELLED','SUCCEEDED') order by id",
                    (job,),
                ).fetchall()
                sources = db.execute(
                    "select name,revision from aliases where job=%s order by name limit 100",
                    (job,),
                ).fetchall()
            return {"job": job, "active": active, "datasets": sources}
        if action == "runs":
            with service.db() as db:
                return db.execute(
                    """select f.request,f.source,f.stage,e.created,
                    (r.lineage->>'documents')::int documents,
                    case when f.error is not null then 'FAILED'
                         when f.cancelled and (c.id is null or c.state='SUCCEEDED') then 'CANCELLED'
                         when f.stage<4 and c.state='SUCCEEDED' then 'ADVANCING'
                         else coalesce(c.state,'PLANNING') end state
                    from workflows f
                    join dataset_revisions r on r.id=f.source_revision and r.job=f.job
                    left join processing_executions e on e.job=f.job
                        and e.invocation='workflow/' || f.request || '/0'
                    left join processing_executions c on c.job=f.job and c.id=f.current_id
                    where f.job=%s order by e.created desc nulls first, f.request limit 50""",
                    (job,),
                ).fetchall()
        if action == "sources":
            with service.db() as db:
                sources = db.execute(
                    "select a.name,a.revision,(r.lineage->>'documents')::int as documents from aliases a join dataset_revisions r on r.id=a.revision where a.job=%s and kind='source' order by name",
                    (job,),
                ).fetchall()
                settings = db.execute(
                    "select policy->>'provider'='local' as local, policy @> '{\"external_inference\":true}' as external_inference from cleaning_jobs where id=%s",
                    (job,),
                ).fetchone()
            return {"sources": sources, "enabled": enabled, **settings}
        if action in ("run", "progress", "stop"):
            key = body["request"]
            if not isinstance(key, str) or not re.fullmatch("[a-zA-Z0-9-]{1,64}", key):
                raise ValueError("Invalid workflow")
            if action == "run":
                if not enabled:
                    raise HTTPException(403)
                return workflow(
                    service,
                    job,
                    key,
                    body["source"],
                    body.get("instructions", ""),
                    sec_test=body.get("sec_test") is True,
                )
            info = workflow(service, job, key, cancel=action == "stop")
            if info["done"] and info["state"] == "SUCCEEDED":
                info["sample"] = service.inspect(job, info["output"], info["revision"])[
                    "sample"
                ]
            return info
        if action == "inspect_dataset":
            return service.inspect(job, body["name"], body.get("revision"))
        if action == "publish_dataset":
            if not grant.get("publisher"):
                raise HTTPException(403)
            return service.promote_shared(
                job, body["revision"], body["target"], body.get("previous")
            )
        if action in ("get_job_status", "cancel_job"):
            eid = int(body["execution_id"])
            if action == "cancel_job":
                service.cancel(job, eid)
            info = service.status(job, eid)
            with service.db() as db:
                info["telemetry"] = stages(db, job, [eid])[0]
            return info
        if action == "events":
            with service.db() as db:
                return db.execute(
                    """select o.payload from outbox o join processing_executions e on e.id=o.execution
     where job=%s and operation='completion' and delivered is null order by e.id limit 50""",
                    (job,),
                ).fetchall()
        if action == "ack":
            with service.db() as db:
                db.execute(
                    """update outbox set delivered=now() where operation='completion' and execution=%s and execution in
     (select id from processing_executions where job=%s)""",
                    (body["execution_id"], job),
                )
            return {"ok": True}
        if action in ("submit_inference_job", "submit_cpu_job", "estimate_job_cost"):
            dry = action == "estimate_job_cost"
            if not dry and not enabled:
                raise HTTPException(403)
            args = body["args"]
            if not dry and (action == "submit_inference_job") != (
                resolve(args["script"]) == "responses"
            ):
                raise ValueError("Wrong tool")
            return service.submit(
                job, body["invocation"], args, dry, body["script_source"].encode()
            )
        raise HTTPException(404)

    return app
