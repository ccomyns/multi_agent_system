"use client";

import { ArrowLeft, ChevronLeft, ChevronRight, Search } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import library from "@/components/library.module.css";
import styles from "../data.module.css";
import table from "./people.module.css";

const pageSize = 100;
type Person = { id: number; cells: (string | null)[] };

export function PeopleTable({ group, rows }: { group: "uva-pkp" | "nccs"; rows: Person[] }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const main = useRef<HTMLElement>(null);
  const uva = group === "uva-pkp";
  const title = uva ? "UVA PKP" : "NCCS";
  const headings = uva ? ["Name", "Year", "Date", "Company Name", "Business Title"] : ["Name", "Description"];
  const q = query.trim().toLowerCase();
  const matches = q ? rows.filter((row) => row.cells.some((cell) => cell?.toLowerCase().includes(q))) : rows;
  const start = (page - 1) * pageSize;
  const pages = Math.ceil(matches.length / pageSize);
  function go(next: number) {
    setPage(next);
    main.current?.scrollTo(0, 0);
  }
  const pager = pages > 1 && (
    <div className={styles.pager}>
      <button aria-label="Previous page" disabled={page === 1} onClick={() => go(page - 1)}>
        <ChevronLeft size={16} />
      </button>
      Page {page} of {pages}
      <button aria-label="Next page" disabled={page === pages} onClick={() => go(page + 1)}>
        <ChevronRight size={16} />
      </button>
    </div>
  );
  return (
    <main ref={main} className={`app-shell ${library.main}`}>
      <div className={library.content}>
        <header className={library.header}>
          <div className={library.heading}>
            <h1>{title}</h1>
            <p aria-live="polite">
              {matches.length.toLocaleString("en-US")} {matches.length === 1 ? "person" : "people"}
            </p>
          </div>
          <label className={styles.search}>
            <Search size={17} aria-hidden />
            <input
              type="search"
              placeholder={`Search ${title}…`}
              aria-label={`Search ${title}`}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                go(1);
              }}
            />
          </label>
        </header>
        <div className={styles.bar}>
          <Link href="/data/people">
            <ArrowLeft size={16} />
            People
          </Link>
          {pager}
        </div>
        {matches.length === 0 ? (
          <p className={library.empty}>No people match your search.</p>
        ) : (
          <>
            <div className={`${styles.list} ${table.scroll}`}>
              <table aria-label={title} className={uva ? table.uva : table.nccs}>
                <thead>
                  <tr>
                    {headings.map((h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {matches.slice(start, start + pageSize).map(({ id, cells }) => (
                    <tr key={id}>
                      <th scope="row">{cells[0]}</th>
                      {cells.slice(1).map((value, i) => (
                        <td key={headings[i + 1]}>
                          {uva ? (value ?? "—") : <p className={table.description}>{value}</p>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className={styles.bar}>
              <span>
                {start + 1}–{Math.min(start + pageSize, matches.length)} of {matches.length}
              </span>
              {pager}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
