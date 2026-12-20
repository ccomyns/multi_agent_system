"use client";

import { ArrowLeft, ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import library from "@/components/library.module.css";
import styles from "../data.module.css";

type Company = Record<string, string | null>;
type Results = { companies: Company[]; page: number; pageSize: number; total: number };
const number = new Intl.NumberFormat("en-US");
const compact = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 2,
});
const groups = [
  [
    "Overview",
    "company_id",
    "name",
    "sec_name",
    "primary_ticker",
    "primary_exchange",
    "listing_tier",
    "company_type",
    "website",
    "founded_year",
    "ipo_year",
    "employees",
    "employees_as_of",
  ],
  ["Classification", "sector", "industry", "nasdaq_sector", "nasdaq_industry", "sic", "sic_description"],
  [
    "Headquarters",
    "hq_street",
    "hq_city",
    "hq_region",
    "hq_postal_code",
    "hq_country",
    "phone",
    "hq_source",
    "us_based",
    "nasdaq_country",
    "country_conflict",
  ],
  [
    "Financials",
    "market_cap_usd",
    "market_cap_check",
    "market_cap_from_sec_shares_usd",
    "shares_outstanding",
    "shares_outstanding_as_of",
    "financials_currency",
    "revenue",
    "net_income",
    "financials_period_end",
    "total_assets",
    "total_assets_as_of",
    "financials_review",
    "financials_cik",
  ],
  [
    "Filings & identifiers",
    "cik",
    "predecessor_cik",
    "ein",
    "lei",
    "state_of_incorporation",
    "fiscal_year_end",
    "filer_category",
    "sec_reporting_status",
    "latest_annual_form",
    "latest_annual_filing_date",
    "latest_filing_date",
  ],
];

function fieldName(key: string) {
  return key
    .split("_")
    .map((word) => (/^(id|us|usd|ipo|sic|sec|hq|cik|ein|lei)$/.test(word) ? word.toUpperCase() : word))
    .join(" ");
}

export function Companies() {
  const [q, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [data, setData] = useState<Results>();
  const [error, setError] = useState("");
  const [company, setCompany] = useState<Company>();
  const details = useRef<HTMLDialogElement>(null);
  const main = useRef<HTMLElement>(null);
  const pages = data ? Math.ceil(data.total / data.pageSize) : 0;
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(
      async () => {
        try {
          const response = await fetch(
            "/api/data/companies?" + new URLSearchParams({ q, page: String(page) }),
            { signal: controller.signal },
          );
          const result = await response.json();
          if (!response.ok) throw Error(result.error);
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

  function go(next: number) {
    setError("");
    setData(undefined);
    setPage(next);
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
                setQuery(event.target.value);
                go(1);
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
                <span>Market cap (USD)</span>
              </div>
              {data.companies.map((item) => (
                <button
                  key={item.company_id}
                  className={styles.record}
                  onClick={() => {
                    setCompany(item);
                    details.current?.showModal();
                    details.current?.scrollTo(0, 0);
                  }}
                >
                  <span>
                    <strong>{item.name}</strong>
                    <small>
                      {item.primary_ticker} · {item.primary_exchange}
                    </small>
                  </span>
                  <span>{item.sector || "—"}</span>
                  <span>{[item.hq_city, item.hq_country].filter(Boolean).join(", ") || "—"}</span>
                  <span>{item.market_cap_usd ? compact.format(Number(item.market_cap_usd)) : "—"}</span>
                  <ChevronRight size={16} aria-hidden />
                </button>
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
      <dialog className={styles.details} ref={details} aria-labelledby="company-heading">
        <button aria-label="Close company details" onClick={() => details.current?.close()}>
          <X size={18} />
        </button>
        <h2 id="company-heading">{company?.name}</h2>
        {company?.description && <p>{company.description}</p>}
        {company &&
          groups.map(([title, ...keys]) => (
            <section key={title}>
              <h3>{title}</h3>
              <dl>
                {keys.map((key) => (
                  <div key={key}>
                    <dt>{fieldName(key)}</dt>
                    <dd>{company[key] ?? "—"}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
      </dialog>
    </main>
  );
}
