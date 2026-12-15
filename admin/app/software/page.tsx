"use client";

import { ArrowUpRight, Globe2, History, Plus, Search } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Sidebar } from "@/components/sidebar";
import type { Website } from "@/lib/website-library";
import styles from "./library.module.css";

const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

function WebsiteCard({ site }: { site: Website }) {
  const [preview, setPreview] = useState<{ src: string; url: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let src: string | undefined;
    async function load() {
      const response = await fetch(`/api/library/${site.jobId}/preview`, { signal: controller.signal });
      if (!response.ok) return;
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      src = URL.createObjectURL(blob);
      setPreview({ src, url: response.headers.get("X-Preview-Website") ?? site.url });
    }
    // A missing or protected homepage should still have a usable project card.
    void load().catch(() => {});
    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [site.jobId, site.url]);
  return (
    <article className={styles.card}>
      <a className={styles.site} href={preview?.url ?? site.url} target="_blank" rel="noopener noreferrer">
        <div className={styles.preview}>
          {preview ? <Image unoptimized width={960} height={600} src={preview.src} alt="" /> :
            <Globe2 size={42} strokeWidth={1.3} aria-hidden />}
          <span><ArrowUpRight size={17} aria-hidden /></span>
        </div>
        <h2 title={site.title}>{site.title}</h2>
        <p>Updated <time dateTime={site.updatedAt}>{dateFormat.format(new Date(site.updatedAt))}</time></p>
      </a>
      <Link className={styles.history} href={`/jobs/${site.jobId}`} title="View latest build"
        aria-label={`View latest build for ${site.title}`}><History size={16} aria-hidden /></Link>
    </article>
  );
}

export default function WebsiteLibrary() {
  const [sites, setSites] = useState<Website[] | null>(null);
  const [error, setError] = useState(false);
  const [query, setQuery] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    async function load() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const response = await fetch("/api/library", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const { websites } = await response.json();
        if (!Array.isArray(websites)) throw new Error();
        setSites(websites);
        setError(false);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        loading = false;
      }
    }
    void load();
    const timer = window.setInterval(load, 60000);
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [retry]);

  const search = query.trim().toLowerCase();
  const filtered = sites?.filter(site => (site.title + " " + site.url).toLowerCase().includes(search));
  return (
    <div className={`app-shell app-layout ${styles.shell}`}>
      <Sidebar />
      <main className={styles.main}>
        <div className={styles.content}>
          <header className={styles.header}>
            <h1>Website library</h1>
            <Link href="/software/new" className={styles.create}><Plus size={17} aria-hidden />New project</Link>
          </header>
          <div className={styles.toolbar}>
            <div aria-live="polite">{filtered && `${filtered.length} ${filtered.length === 1 ? "website" : "websites"}`}</div>
            <label className={styles.search}>
              <Search size={16} aria-hidden />
              <input type="search" placeholder="Search websites" aria-label="Search websites"
                value={query} onChange={event => setQuery(event.target.value)} />
            </label>
          </div>
          {error && <p role="alert" className={styles.error}>Couldn’t refresh the library. <button onClick={() => setRetry(retry + 1)}>Retry</button></p>}
          <div className={styles.grid} aria-busy={!sites && !error}>
            {!sites && !error && Array.from({ length: 6 }, (_, i) => <div key={i} className={styles.skeleton} />)}
            {filtered?.map(site => <WebsiteCard key={site.jobId} site={site} />)}
          </div>
          {filtered?.length === 0 && <p className={styles.empty}>{sites?.length
            ? "No websites match your search." : "Your first website will appear here after publication and build completion."}</p>}
        </div>
      </main>
    </div>
  );
}
