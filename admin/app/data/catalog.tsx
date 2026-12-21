"use client";

import { ArrowUpRight, BookOpen, Building2, Search, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import library from "@/components/library.module.css";
import styles from "./data.module.css";

const datasets = [
  {
    name: "Companies",
    description: "Public and private companies, investment firms and their portfolios.",
    href: "/data/companies",
    icon: Building2,
  },
  {
    name: "People",
    description: "Browse UVA PKP alumni and NCCS updates.",
    href: "/data/people",
    icon: Users,
  },
  {
    name: "AI Publications",
    description: "Read papers from ICML, ICLR, NeurIPS, ACL, EMNLP and COLM.",
    href: "/data/publications",
    icon: BookOpen,
  },
];

export function DataCatalog() {
  const [query, setQuery] = useState("");
  const matches = datasets.filter((d) =>
    (d.name + " " + d.description).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <main className={`app-shell ${library.main}`}>
      <div className={library.content}>
        <header className={library.header}>
          <div className={library.heading}>
            <h1>Data Library</h1>
            <p aria-live="polite">
              {matches.length} {matches.length === 1 ? "dataset" : "datasets"}
            </p>
          </div>
          <label className={styles.search}>
            <Search size={17} aria-hidden />
            <input
              type="search"
              placeholder="Search datasets"
              aria-label="Search datasets"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </header>
        <div className={styles.grid}>
          {matches.map(({ name, href, description, icon: Icon }) => (
            <Link key={href} href={href} className={`${library.card} ${styles.dataset}`}>
              <span className={styles.icon}>
                <Icon size={24} aria-hidden />
              </span>
              <ArrowUpRight size={19} aria-hidden />
              <h2>{name}</h2>
              <p>{description}</p>
            </Link>
          ))}
        </div>
        {!matches.length && <p className={library.empty}>No datasets match your search.</p>}
      </div>
    </main>
  );
}
