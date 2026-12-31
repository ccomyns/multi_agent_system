import { ArrowLeft, BrushCleaning, Database, Pickaxe, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { useRouter } from "next/navigation";

import { cleaner, type Catalog, type Run } from "@/lib/cleaner";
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

export function DataCleaner() {
  const picker = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [catalog, setCatalog] = useState<Catalog>();
  const [source, setSource] = useState("");
  const [instructions, setInstructions] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<string | null>(null);

  useEffect(() => {
    let disposed = false;
    cleaner<Catalog>("sources").then(data => {
      if (!disposed) setCatalog(data);
    }).catch(e => { if (!disposed) setError(e.message); });
    return () => { disposed = true; };
  }, []);

  const pilot = catalog?.sources.find(item => item.name === "raw/sec-pilot" && item.documents === 100);
  const pilotOnly = pilot && catalog?.local && catalog.sources.length === 1;

  async function submit(test: boolean) {
    if (busy || !catalog?.enabled || (test && !pilot)) return;
    setBusy(true);
    setError("");
    const selected = test ? "raw/sec-pilot" : source;
    const request = pending.current ??= crypto.randomUUID();
    try {
      const run = await cleaner<Run>("run", {
        request, source: selected, instructions, sec_test: test,
      });
      router.push(`/observability/cleaner/${encodeURIComponent(run.request)}`);
    } catch (e) {
      setError((e as Error).message);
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
          {pilot && (
            <div className={styles.pilot}>
              <div>
                <strong>100 SEC filings</strong>
                <p>10-K, 10-Q and 8-K · {catalog?.local ? "Local CPU test" : "Cloud workers"}{catalog?.external_inference && " · Mistral Nemo Flex"}</p>
              </div>
              <button type="button" className={chat.control} onClick={() => submit(true)}
                disabled={busy || !catalog?.enabled}>
                {busy ? "Starting…" : "SEC Test"}
              </button>
            </div>
          )}
          {pilotOnly && <p>Parse filings, find passages and flag potential acquisitions for review.
            {catalog?.external_inference ? "Matching passages are sent to OpenRouter for paid extraction." : "This test uses local rules only."}</p>}
          {!catalog && !error && <p role="status">Checking available sources…</p>}
          {catalog && !pilotOnly && <>
            {catalog.local && <p>Local demo · Recorded responses ignore custom instructions.</p>}
            <textarea rows={4} aria-label="Data cleaning instructions" maxLength={2000} value={instructions}
              disabled={busy || catalog?.local} onChange={e => { pending.current = null; setInstructions(e.target.value); }}
              placeholder="Optional instructions for extracting acquisitions from SEC filings" />
            <div className={chat.toolbar}>
              <button className={chat.control} type="button" aria-haspopup="dialog" disabled={busy || !catalog}
                onClick={() => picker.current?.showModal()}>
                <Database size={16} aria-hidden /> {source || "Select Your Data Source"}
              </button>
              <button className={chat.control} onClick={() => submit(false)} disabled={!source || busy || !catalog?.enabled}>
                {busy ? "Starting…" : catalog?.local ? "Run demo" : "Start cleaning"}
              </button>
            </div>
            {catalog?.enabled && !catalog.local && <p>Starting a run uses paid compute within the configured budget.</p>}
          </>}
          {catalog && !catalog.enabled && <p>New submissions are paused.</p>}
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
