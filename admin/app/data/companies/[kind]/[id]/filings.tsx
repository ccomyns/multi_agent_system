"use client";

import { useState } from "react";
import { ArrowUpRight, Copy } from "lucide-react";
import type { CompanyFiling } from "@/lib/company-search";
import styles from "./filings.module.css";

const pageSize = 10;

export function Filings({ filings }: { filings: CompanyFiling[] }) {
  const [form, setForm] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [notice, setNotice] = useState<{ id: string; message: string }>();
  const matches = form ? filings.filter((row) => row.form_type === form) : filings;

  async function copyPath(row: CompanyFiling) {
    const id = row.accession_number;
    try {
      await navigator.clipboard.writeText(row.s3_path);
      setNotice({ id, message: "Copied" });
    } catch {
      setNotice({ id, message: "Select the path to copy it manually." });
    }
  }

  return (
    <section className={styles.filings}>
      <header>
        <h2>Archived filings ({matches.length})</h2>
        <select aria-label="Form type" value={form} onChange={(event) => {
          setForm(event.target.value);
          setLimit(pageSize);
        }}>
          <option value="">All forms</option>
          {["10-K", "10-Q", "8-K"].map((type) => <option key={type}>{type}</option>)}
        </select>
      </header>
      {!matches.length && <p>No {form || "SEC"} filings have been uploaded for this company yet.</p>}
      {matches.slice(0, limit).map((row) => (
        <div key={row.accession_number} className={styles.row}>
          <div>
            <a href={row.source_url} target="_blank" rel="noreferrer">
              {row.form_type} <ArrowUpRight size={14} aria-hidden />
            </a>
            <time dateTime={row.filing_date}>{row.filing_date}</time>
            <button type="button" onClick={() => copyPath(row)} aria-label={`Copy S3 path for ${row.accession_number}`}>
              <Copy size={14} aria-hidden /> Copy S3 path
            </button>
          </div>
          <code>{row.s3_path}</code>
          <span role="status">{notice?.id === row.accession_number && notice.message}</span>
        </div>
      ))}
      {matches.length > limit && (
        <button type="button" onClick={() => setLimit(limit + pageSize)}>
          Show {Math.min(pageSize, matches.length - limit)} more
        </button>
      )}
    </section>
  );
}
