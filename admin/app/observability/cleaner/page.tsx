"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { cleaner, type Run } from "@/lib/cleaner";
import s from "./[request]/monitor.module.css";

type Entry = Pick<Run, "request" | "source" | "stage" | "documents" | "state"> & { created: string | null };

export default function CleanerRuns() {
  const [runs, setRuns] = useState<Entry[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const data = await cleaner<Entry[]>("runs", {}, controller.signal);
        if (controller.signal.aborted) return;
        setRuns(data);
        setError("");
      } catch (e) {
        if (controller.signal.aborted) return;
        setError((e as Error).message);
      }
      timer = setTimeout(load, 5000);
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);

  return <main className={`app-shell ${s.page}`}>
    <div className={s.content}>
      <header className={s.top}>
        <h1>Data Cleaner</h1>
        <div className={s.actions}><Link href="/software/new?pipeline=cleaner">New run</Link></div>
      </header>
      {error && <p role="alert" className={s.error}>{error}</p>}
      <section className={s.card}>
        <header><h2>Recent runs</h2></header>
        {!runs && !error && <p role="status">Loading runs…</p>}
        {runs?.length === 0 && <p>No runs submitted yet.</p>}
        {runs?.map(run => (
          <Link className={s.history} key={run.request} href={`/observability/cleaner/${encodeURIComponent(run.request)}`}>
            <div><strong>{run.source === "raw/sec-pilot" ? "SEC Test" : run.source} · {run.documents} documents</strong>
              <small>{run.created ? new Date(run.created).toLocaleString() : "Queued"} · {run.request}</small>
            </div>
            <span className={s.tag}>{run.state.toLowerCase().replaceAll("_", " ")}</span>
            <ChevronRight size={16} aria-hidden />
          </Link>
        ))}
      </section>
    </div>
  </main>;
}
