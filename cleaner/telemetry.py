"""Job-scoped live counters. Only current leases and winning receipts count."""

from .openrouter import cost
from .queue import TERMINAL, one


def stages(db, job, ids):
    # Group separately so worker counts never multiply shard totals. The
    # generation join fences provisional usage from abandoned attempts.
    rows = db.execute(
        """
        select e.id,e.state,e.spec->>'kind' kind,e.updated,
          e.spec->'profile'->>'revision' model, e.plan->'prompt_tokens' prompt_tokens, e.plan->'requests' planned_requests,
          e.spec->'profile'->>'tier' tier,
          now() observed,
          w.*,s.*
        from processing_executions e
        cross join lateral (
          select min(started) requested, min(registered) registered,
            count(*) filter(where state='ACTIVE' and registered is not null) active,
            count(*) filter(where state!='STOPPED') remaining,
            count(*) allocated, count(registered) consumers, count(*) filter(where started is not null) launched
          from worker_allocations where execution=e.id
        ) w
        cross join lateral (
          select coalesce(sum(units),0) total,
            coalesce(sum(units) filter(where state='SUCCEEDED'),0) completed,
            coalesce(sum(units) filter(where state='RUNNING'),0) processing,
            coalesce(sum(weight),0) bytes,
            coalesce(sum(weight) filter(where state='SUCCEEDED'),0) processed,
            coalesce(sum((usage->>'requests')::bigint),0)::bigint requests,
            coalesce(sum((usage->>'input_tokens')::bigint),0)::bigint input_tokens,
            coalesce(sum((usage->>'output_tokens')::bigint),0)::bigint output_tokens,
            coalesce(sum((usage->>'seconds')::float),0) seconds
          from (
            select p.state,p.units,p.weight,case
              when p.state='SUCCEEDED' then p.receipt->'usage'
              when p.state='RUNNING' and p.expiry>now() then a.usage end usage
            from processing_shards p left join shard_attempts a using(execution,n,generation)
            where p.execution=e.id and p.n>=0
          ) live
        ) s
        where e.job=%s and e.id=any(%s) order by e.id
        """,
        (job, ids),
    ).fetchall()
    result = []
    for row in rows:
        finished = row["state"] in TERMINAL
        start = row["registered"] or row["requested"]
        end = row["updated"] if finished else row["observed"]
        elapsed = max(0, (end - start).total_seconds()) if start else None
        ratio = float(row["processed"] / row["bytes"]) if row["bytes"] else 0
        eta = None
        if row["state"] == "SUCCEEDED":
            eta = 0
        elif not finished and elapsed and 0 < ratio < 1 and row["active"]:
            eta = elapsed * (1 - ratio) / ratio
        inference = row["kind"] == "responses"
        api = inference and row["model"] not in ("fixture-1", "sec-rules-1")
        # Concurrent request durations overlap. Measure aggregate rates over
        # wall time from first registration for parallel inference.
        seconds = row["seconds"] if api else 0
        if seconds and row["consumers"] > 1 and row["registered"]:
            seconds = max(0, (end - row["registered"]).total_seconds())
        result.append(
            {
                "execution_id": row["id"],
                "kind": row["kind"],
                "state": row["state"],
                "compute": "api" if api else "cpu",
                "model": row["model"] if api else None,
                "tier": row["tier"] if api else None,
                "requests": row["requests"] if api else None,
                "planned_requests": row["planned_requests"] if api else None,
                "estimated_api_usd": cost(row["input_tokens"], row["output_tokens"])
                if api
                else None,
                "requested_at": row["requested"],
                "registered_at": row["registered"],
                "finished_at": row["updated"] if finished else None,
                "elapsed_seconds": elapsed,
                "eta_seconds": eta,
                "active": row["active"],
                "allocated": row["allocated"],
                "launched": row["launched"],
                "remaining": row["remaining"],
                "total": int(row["total"]),
                "completed": int(row["completed"]),
                "processing": int(row["processing"]),
                "prompt_tokens": row["prompt_tokens"] if api else None,
                "input_tokens": row["input_tokens"] if api else None,
                "output_tokens": row["output_tokens"] if api else None,
                "input_tps": row["input_tokens"] / seconds if seconds else None,
                "output_tps": row["output_tokens"] / seconds if seconds else None,
            }
        )
    return result


def monitor(service, workflow):
    job = workflow["job"]
    keys = [f"workflow/{workflow['request']}/{i}" for i in range(workflow["stage"])]
    with service.db() as db:
        source = one(
            db,
            """
            select (r.lineage->>'documents')::int documents,
                   j.policy->>'provider'='local' as local,
                   j.policy @> '{"external_inference":true}' as external_inference
            from dataset_revisions r join cleaning_jobs j on j.id=r.job
            where r.job=%s and r.id=%s""",
            job,
            workflow["source_revision"],
        )
        ids = [
            r["id"]
            for r in db.execute(
                "select id from processing_executions where job=%s and invocation=any(%s)",
                (job, keys),
            ).fetchall()
        ]
        history = stages(db, job, ids)
        observed = one(db, "select now() as observed")["observed"]
        # A past duration is only comparable for this grant, pinned source
        # revision and prompt. Include waiting, startup and publication time.
        previous = one(
            db,
            """
            select percentile_cont(0.5) within group(order by runtime) as typical
            from (
              select extract(epoch from last.updated - min(coalesce(w.registered,w.started))) as runtime
              from workflows f
              join processing_executions first on first.job=f.job
                and first.invocation='workflow/' || f.request || '/0'
              join worker_allocations w on w.execution=first.id
              join processing_executions last on last.id=f.current_id and last.job=f.job
              where f.job=%s and f.source_revision=%s and f.instructions=%s
                and f.request<>%s and f.stage=4 and last.state='SUCCEEDED'
              group by last.id order by last.id desc limit 10
            ) recent""",
            job,
            workflow["source_revision"],
            workflow["instructions"],
            workflow["request"],
        )["typical"]

    start = history and (history[0]["registered_at"] or history[0]["requested_at"])
    last = history[-1] if history else None
    terminal = (
        workflow["cancelled"]
        or workflow["error"]
        or last
        and (
            last["state"] in ("CANCELLED", "FAILED")
            or len(history) == 4
            and last["state"] == "SUCCEEDED"
        )
    )
    end = last["finished_at"] if terminal and last else None
    elapsed = max(0, ((end or observed) - start).total_seconds()) if start else None
    eta = None
    if not terminal and elapsed is not None and previous and previous > elapsed:
        eta = max(previous - elapsed, last["eta_seconds"] or 0)
    return dict(
        **source,
        source=workflow["source"],
        stages=history,
        elapsed_seconds=elapsed,
        remaining_seconds=eta,
        allocations_remaining=sum(s["remaining"] for s in history),
    )
