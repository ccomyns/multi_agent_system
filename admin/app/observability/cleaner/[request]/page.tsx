"use client";

import { useParams } from "next/navigation";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft, Check, Circle, Cpu, FileText, Gauge, LoaderCircle, X } from "lucide-react";
import { cleaner, type Run, type Stage } from "@/lib/cleaner";
import s from "./monitor.module.css";

const names = ["Parse filings", "Find passages", "Extract acquisitions", "Validate deals"];
const number = (n?: number | null) => n == null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: 1 });
const label = (state: string) => state.toLowerCase().replaceAll("_", " ");
function duration(seconds?: number | null) {
  if (seconds == null) return "—";
  const t = Math.round(seconds);
  if (t < 60) return t === 0 && seconds > 0 ? "<1s" : t + "s";
  return (t >= 3600 ? Math.floor(t / 3600) + "h " : "") + Math.floor(t / 60) % 60 + "m " + t % 60 + "s";
}
function time(value?: string | null) {
  return value ? new Date(value).toLocaleTimeString("en-US") : "—";
}

function Inference({ run, stage }: { run: Run; stage?: Stage }) {
  const external = run.external_inference;
  const status = !external ? "Local CPU" : !stage ? (run.done ? "Not requested" : "Pending") :
    stage.state === "SUCCEEDED" && !stage.planned_requests ? "No candidates" : label(stage.state);
  return (
    <section className={s.card}>
      <header><h2><Gauge size={19} /> {external ? "OpenRouter inference" : "Local extraction"}</h2><span className={s.tag}>{status}</span></header>
      {!external ? <p>Local processing uses no external model.</p> :
        <p>Mistral Nemo · Flex · {number(stage?.requests ?? 0)} / {number(stage?.planned_requests)} requests complete</p>}
      <dl className={s.grid}>
        <div><dt>Input tokens</dt><dd>{number(stage?.input_tokens)}</dd></div>
        <div><dt>Output tokens</dt><dd>{number(stage?.output_tokens)}</dd></div>
        <div><dt>Input tokens / s</dt><dd>{number(stage?.input_tps)}</dd></div>
        <div><dt>Output tokens / s</dt><dd>{number(stage?.output_tps)}</dd></div>
      </dl>
      <small>{external ?
        `Estimated API cost · $${(stage?.estimated_api_usd ?? 0).toFixed(6)} · Rates include network time and use elapsed time for concurrent requests.` :
        "Local processing has no billable tokens."}</small>
    </section>
  );
}

function Dashboard({ run }: { run: Run }) {
  const [raw, , inference] = run.stages;
  const current = run.stages.at(-1);
  const parsed = raw?.completed ?? 0;
  const percent = run.documents ? parsed / run.documents * 100 : 0;
  const cpu = run.stages.filter(stage => stage.compute === "cpu");
  const active = cpu.reduce((n, stage) => n + stage.active, 0);
  const stageETA = !run.done && current && current.state !== "SUCCEEDED" ? current.eta_seconds : null;
  const remaining = run.remaining_seconds ?? stageETA;
  return <>
    <section className={s.pipeline} aria-label="Workflow stages">
      {names.map((name, i) => {
        const stage = run.stages[i];
        const state = stage?.state ?? (run.done ? "SKIPPED" : "PENDING");
        const complete = state === "SUCCEEDED";
        const pending = !stage;
        const failed = state === "FAILED" || state === "CANCELLED";
        const Icon = complete ? Check : pending ? Circle : failed ? X : LoaderCircle;
        return <div key={name} className={complete ? s.complete : pending ? s.pending : failed ? s.failed : s.running}>
          <span><Icon size={17} aria-hidden /></span>
          <div><strong>{name}</strong><small>{complete ? "Complete" : label(state)}
            {stage?.elapsed_seconds != null && " · " + duration(stage.elapsed_seconds)}</small></div>
        </div>;
      })}
    </section>
    {run.error && <p className={s.error} role="alert">{run.error}</p>}
    <div className={s.cards}>
      <section className={s.card}>
        <header><h2><Cpu size={19} /> CPU workers</h2><span className={s.tag}>{active} active</span></header>
        <div className={s.progress}>
          <span>Raw documents parsed</span>
          <strong>{number(parsed)} / {number(run.documents)}</strong>
        </div>
        <progress aria-label="Raw documents parsed" value={parsed} max={run.documents || 1} />
        <div className={s.sub}>
          <span>{number(raw?.processing ?? 0)} in progress</span>
          <span>{number(percent)}% complete</span>
        </div>
        <dl className={s.grid}>
          <div><dt>Since CPU start</dt><dd>{duration(run.elapsed_seconds)}</dd></div>
          <div><dt>{run.remaining_seconds == null && !run.done ? "Stage ETA" : "Time left"}</dt>
            <dd>{run.done ? (run.state === "SUCCEEDED" ? "0s" : "—") :
              remaining == null ? <small>Estimating…</small> : "~" + duration(remaining)}</dd></div>
        </dl>
        <small>First CPU start · {time(raw?.registered_at ?? raw?.requested_at)}
          {run.remaining_seconds != null && !run.done && " · Estimate based on similar runs"}</small>
      </section>
      <Inference run={run} stage={inference} />
    </div>
    <section className={s.card}>
      <header><h2><FileText size={19} /> Execution details</h2>
        <small>{run.allocations_remaining} allocations remaining</small></header>
      <div className={s.table}>
        <table>
          <thead><tr><th>Stage</th><th>Compute</th><th>Started</th><th>Active</th><th>In progress</th><th>Processed</th><th>Elapsed</th></tr></thead>
          <tbody>{run.stages.map((stage, i) =>
            <tr key={stage.execution_id}><th>{names[i]}</th><td>{stage.compute.toUpperCase()}</td>
              <td>{time(stage.registered_at ?? stage.requested_at)}</td><td>{stage.active}</td>
              <td>{stage.processing}</td><td>{number(stage.completed)} / {number(stage.total)} {i < 2 ? "docs" : stage.total === 1 ? "batch" : "batches"}</td>
              <td>{duration(stage.elapsed_seconds)}</td></tr>)}</tbody>
        </table>
      </div>
    </section>
    {run.done && run.state === "SUCCEEDED" && run.quality && (
      <section className={s.card}>
        <header><h2>Results</h2><span className={s.tag}>{run.quality.rows} results · {run.quality.review} for review</span></header>
        <p>{run.output} · revision {run.revision}</p>
        {Array.isArray(run.sample) ? run.sample.map(deal => (
          <article key={deal.id}>
            <h3>{deal.acquirer || "Unknown buyer"} · {deal.target || "Unknown target"}</h3>
            <p>{deal.closed || "Closing date unknown"} · {deal.review}</p>
            <p>Cash paid {deal.currency} {number(deal.cash_paid)} · Net consideration {deal.currency} {number(deal.net_consideration)}</p>
            <details><summary>View record and evidence</summary><pre>{JSON.stringify(deal, null, 2)}</pre></details>
          </article>
        )) : <p>{run.sample}</p>}
      </section>
    )}
  </>;
}

export default function CleanerMonitor() {
  const { request } = useParams<{ request: string }>();
  return <Monitor key={request} request={request} />;
}

function Monitor({ request }: { request: string }) {
  const [run, setRun] = useState<Run>();
  const [error, setError] = useState("");
  const [stopping, setStopping] = useState(false);
  const [cancelError, setCancelError] = useState("");
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function refresh() {
      try {
        const data = await cleaner<Run>("progress", { request }, controller.signal);
        if (controller.signal.aborted) return;
        setRun(data);
        setError("");
        if (data.done && !data.allocations_remaining) return;
      } catch (e) {
        if (controller.signal.aborted) return;
        setError((e as Error).message);
      }
      timer = setTimeout(refresh, 1500);
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [request]);

  async function cancel() {
    setStopping(true);
    setCancelError("");
    try {
      await cleaner("stop", { request });
    } catch (e) {
      setCancelError((e as Error).message);
      setStopping(false);
    }
  }

  const state = !run ? "Connecting" : run.done ? label(run.state) :
    run.state === "SUCCEEDED" ? "Advancing" : label(run.state);
  return <main className={`app-shell ${s.page}`}>
    <div className={s.content}>
      <Link className={s.back} href="/observability/cleaner"><ArrowLeft size={16} /> Cleaner runs</Link>
      <header className={s.top}>
        <div><h1>{run?.source === "raw/sec-pilot" ? "SEC Test" : "SEC acquisition history"}</h1>
          <p>{run?.source ?? "Data Cleaner"} · Run {request}</p></div>
        <div className={s.actions}>
          <span role="status" className={`${s.pill} ${error || run?.state === "FAILED" ? s.failed : run?.state === "CANCELLED" ? s.pending : run?.done ? s.complete : s.running}`}>
            {error ? "Disconnected" : state}</span>
          {run?.done ? <Link href="/software/new?pipeline=cleaner">New run</Link> :
            <button disabled={!run || stopping} onClick={cancel}>{stopping ? "Cancelling…" : "Cancel run"}</button>}
        </div>
      </header>
      {(error || cancelError) && <p className={s.error} role="alert">{error || cancelError}</p>}
      {run && <Dashboard run={run} />}
    </div>
  </main>;
}
