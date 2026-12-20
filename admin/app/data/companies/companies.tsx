"use client";

import { ArrowLeft, ChevronLeft, ChevronRight, Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import library from "@/components/library.module.css";
import styles from "../data.module.css";

import { listCompanies, type Results } from "./list-data";
import { useSearchParams } from "next/navigation";
const number = new Intl.NumberFormat("en-US");

export function Companies() {
  const params = useSearchParams();
  const q = (params.get("q") ?? "").slice(0, 150);
  const requested = Number(params.get("page"));
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;

  const [retry, setRetry] = useState(0);
  const [data, setData] = useState<Results>();
  const [error, setError] = useState("");
  const main = useRef<HTMLElement>(null);
  const pages = data ? Math.ceil(data.total / data.pageSize) : 0;
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(
      async () => {
        try {
          const result = await listCompanies(q, page, controller.signal);
          if (!controller.signal.aborted) setData(result);
        } catch (err) {
          if (!controller.signal.aborted)
            setError(err instanceof Error ? err.message : "Unable to load companies.");
        }
      },
      q ? 250 : 0,
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [q, page, retry]);

  function go(next: number, query = q) {
    if (next === page && query === q) return;
    const nextParams = new URLSearchParams();
    if (query) nextParams.set("q", query);
    if (next > 1) nextParams.set("page", String(next));
    window.history.replaceState(null, "", location.pathname + (nextParams.size ? "?" + nextParams : ""));
    setError("");
    setData(undefined);
    main.current?.scrollTo(0, 0);
  }

  const pager = data && pages > 1 && (
    <div className={styles.pager}>
      <button aria-label="Previous page" disabled={data.page === 1} onClick={() => go(data.page - 1)}>
        <ChevronLeft size={16} />
      </button>
      Page {data.page} of {pages}
      <button aria-label="Next page" disabled={data.page === pages} onClick={() => go(data.page + 1)}>
        <ChevronRight size={16} />
      </button>
    </div>
  );

  return (
    <main ref={main} className={`app-shell ${library.main}`}>
      <div className={library.content}>
        <header className={library.header}>
          <div className={library.heading}>
            <h1>Companies</h1>
            <p aria-live="polite">
              {data
                ? number.format(data.total) + (data.total === 1 ? " company" : " companies")
                : !error && "Searching…"}
            </p>
          </div>
          <label className={styles.search}>
            <Search size={17} aria-hidden />
            <input
              type="search"
              aria-label="Search companies"
              placeholder="Search companies…"
              value={q}
              maxLength={150}
              onChange={(event) => {
                go(1, event.target.value);
              }}
            />
          </label>
        </header>
        <div className={styles.bar}>
          <Link href="/data">
            <ArrowLeft size={16} aria-hidden />
            Data Library
          </Link>
          {pager}
        </div>
        {error && (
          <p role="alert" className={library.error}>
            {error}{" "}
            <button
              onClick={() => {
                setError("");
                setRetry(retry + 1);
              }}
            >
              Retry
            </button>
          </p>
        )}
        {data?.total === 0 && <p className={library.empty}>No companies match your search.</p>}
        {!!data?.total && (
          <>
            <div className={styles.list}>
              <div aria-hidden className={styles.columns}>
                <span>Company</span>
                <span>Sector</span>
                <span>Headquarters</span>
                <span>Ticker</span>
              </div>
              {data.companies.map((item) => (
                <Link
                  prefetch={false}
                  href={
                    "/data/companies/" +
                    encodeURIComponent(item.company_id) +
                    (params.size ? "?" + params.toString() : "")
                  }
                  key={item.company_id}
                  className={styles.record}
                >
                  <span>
                    <strong>{item.name}</strong>
                    <small>{item.primary_exchange}</small>
                  </span>
                  <span>{item.sector || "—"}</span>
                  <span>{[item.hq_city, item.hq_country].filter(Boolean).join(", ") || "—"}</span>
                  <span className={styles.ticker}>{item.primary_ticker || "—"}</span>
                  <ChevronRight size={16} aria-hidden />
                </Link>
              ))}
            </div>
            <div className={styles.bar}>
              <span>
                {number.format((data.page - 1) * data.pageSize + 1)}–
                {number.format(Math.min(data.page * data.pageSize, data.total))} of{" "}
                {number.format(data.total)}
              </span>
              {pager}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
