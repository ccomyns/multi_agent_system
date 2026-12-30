import { ArrowLeft, BrushCleaning, Database, Pickaxe, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { useRouter, useSearchParams } from "next/navigation";

import chat from "../../slides/composer.module.css";
import styles from "./project-chooser.module.css";

export function ProjectChooser() {
  return (
    <main className={`app-shell ${chat.page}`}>
      <header className={styles.header}>
        <Link href="/software">
          <ArrowLeft size={16} aria-hidden /> Data Engineering Library
        </Link>
        <h1>New Project</h1>
      </header>
      <div className={chat.center}>
        <div className={styles.choices}>
          <Link href="/software/new?pipeline=miner">
            <Pickaxe size={36} strokeWidth={1.6} aria-hidden />
            Data Miner
          </Link>
          <Link href="/software/new?pipeline=cleaner">
            <BrushCleaning size={36} strokeWidth={1.6} aria-hidden />
            Data Cleaner
          </Link>
        </div>
      </div>
    </main>
  );
}

type Catalog = { sources: { name: string; revision: number }[]; enabled: boolean; local: boolean };
type Deal = { id: string; target: string | null; acquirer: string | null; closed: string | null;
  currency: string | null; cash_paid: number | null; net_consideration: number | null; review: string };
type Run = { stage: number; state: string; done: boolean; error?: string; output?: string;
  allocations_remaining?: number; revision?: number; quality?: { rows: number; review: number };
  shards?: Record<string, number>; sample?: Deal[] | string };

async function cleaner<T>(action: string, fields = {}): Promise<T> {
  const response = await fetch("/api/cleaner", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, ...fields }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Could not reach Data Cleaner.");
  return result;
}

const steps = ["Parse filings", "Find passages", "Extract acquisitions", "Validate deals"];

export function DataCleaner() {
  const picker = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const request = useSearchParams().get("run");
  const [catalog, setCatalog] = useState<Catalog>();
  const [source, setSource] = useState("");
  const [instructions, setInstructions] = useState("");
  const [run, setRun] = useState<Run>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<string | null>(null);

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const data = await cleaner<Run>("progress", { request });
        if (disposed) return;
        setRun(data);
        setError("");
        if (data.done && !data.allocations_remaining) return;
      } catch (e) {
        if (disposed) return;
        setError((e as Error).message);
      }
      timer = setTimeout(refresh, 3000);
    }
    cleaner<Catalog>("sources").then(data => {
      if (!disposed) setCatalog(data);
    }).catch(e => { if (!disposed) setError(e.message); });
    if (request) void refresh();
    return () => { disposed = true; clearTimeout(timer); };
  }, [request]);

  async function submit() {
    setBusy(true);
    setError("");
    const id = request || (pending.current ??= crypto.randomUUID());
    try {
      const data = await cleaner<Run>(request ? "stop" : "run", { request: id, source, instructions });
      setRun(data);
      if (!request) router.push(`/software/new?pipeline=cleaner&run=${id}`);
      pending.current = null;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={`app-shell ${chat.page}`}>
      <Link className={chat.back} href="/software/new">
        <ArrowLeft size={16} aria-hidden /> New Project
      </Link>
      <div className={chat.center}>
        <h1>Data Cleaner</h1>
        <div className={`${chat.box} ${styles.cleaner}`}>
          <h2>SEC acquisition history</h2>
          {catalog?.local && <p>Synthetic demo · Recorded responses ignore custom instructions.</p>}
          {request ? <>
            <ol>{steps.map((step, index) => (
              <li key={step}><span>{step}</span><strong>{!run || run.stage <= index ? "Pending" :
                run.stage > index + 1 ? "Complete" : run.state}</strong></li>
            ))}</ol>
            <p role="status">{run?.error || (run?.done ? run.state : "Tracking this run. You can reopen this link later.")}</p>
            {!!run?.allocations_remaining && <p>{run.allocations_remaining} worker allocations remaining</p>}
            {run?.done && run.quality && <>
              <p>{run.quality.rows} {run.quality.rows === 1 ? "result" : "results"} · {run.quality.review} for review</p>
              <p>{run.output} · revision {run.revision}</p>
              {Array.isArray(run.sample) && run.sample.map(deal => (
                <article className={styles.deal} key={deal.id}>
                  <h3>{deal.acquirer || "Unknown buyer"} · {deal.target || "Unknown target"}</h3>
                  <p>{deal.closed || "Closing date unknown"} · {deal.review}</p>
                  <dl>
                    <dt>Cash paid</dt><dd>{deal.cash_paid === null ? "Unknown" : `${deal.currency ?? ""} ${deal.cash_paid.toLocaleString("en-US")}`}</dd>
                    <dt>Net consideration</dt><dd>{deal.net_consideration === null ? "Unknown" : `${deal.currency ?? ""} ${deal.net_consideration.toLocaleString("en-US")}`}</dd>
                  </dl>
                  <details><summary>View record and evidence</summary><pre>{JSON.stringify(deal, null, 2)}</pre></details>
                </article>
              ))}
              {typeof run.sample === "string" && <p>{run.sample}</p>}
            </>}
            {run?.done ? <Link href="/software/new?pipeline=cleaner">Start another run</Link> :
              <button className={chat.control} disabled={busy || !run} onClick={submit}>Cancel run</button>}
          </> : <>
            <textarea rows={4} aria-label="Data cleaning instructions" maxLength={2000} value={instructions}
              disabled={busy || catalog?.local} onChange={e => { pending.current = null; setInstructions(e.target.value); }}
              placeholder="Optional instructions for extracting acquisitions from SEC filings" />
            <div className={chat.toolbar}>
              <button className={chat.control} type="button" aria-haspopup="dialog" disabled={busy || !catalog}
                onClick={() => picker.current?.showModal()}>
                <Database size={16} aria-hidden /> {source || "Select Your Data Source"}
              </button>
              <button className={chat.control} onClick={submit} disabled={!source || busy || !catalog?.enabled}>
                {busy ? "Starting…" : catalog?.local ? "Run demo" : "Start cleaning"}
              </button>
            </div>
            {catalog && !catalog.enabled && <p>New submissions are paused.</p>}
            {catalog?.enabled && !catalog.local && <p>Starting a run uses paid compute within the configured budget.</p>}
          </>}
          {error && <p role="alert">{error}</p>}
        </div>
      </div>
      <dialog ref={picker} className={`${chat.dialog} ${styles.picker}`} aria-label="Select Your Data Source">
        <div className={chat.heading}>
          <h2>Select Your Data Source</h2>
          <button type="button" aria-label="Close data source picker" onClick={() => picker.current?.close()}>
            <X size={20} aria-hidden />
          </button>
        </div>
        {catalog?.sources.map(item => <button key={item.name} className={chat.row} aria-pressed={source === item.name}
          onClick={() => { pending.current = null; setSource(item.name); picker.current?.close(); }}>
          {item.name} · revision {item.revision}
        </button>)}
        {!catalog?.sources.length && <p>No source revisions have been registered.</p>}
      </dialog>
    </main>
  );
}
