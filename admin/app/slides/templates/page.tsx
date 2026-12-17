"use client";

import { ArrowLeft, Plus } from "lucide-react";
import Link from "next/link";
import { LibraryHeader } from "@/components/library-header";
import styles from "@/components/library.module.css";
import { Preview } from "../native-slide";
import { orbit, useThemes } from "../themes";
import slide from "../slides.module.css";

export default function TemplateLibrary() {
  const themes = useThemes();
  const rows = themes ?? [orbit];
  return (
    <div className="app-shell app-layout">
      <main className={styles.main}>
        <div className={styles.content}>
          <LibraryHeader title="Template Library" item="template" count={rows.length}
            templates={<Link className={styles.create} href="/slides">
              <ArrowLeft size={17} aria-hidden />Slide Library
            </Link>}
            href="/slides/templates/new" action="New Template" />
          {themes === null && <p role="alert">Couldn’t load custom templates from this browser.</p>}
          <div className={slide.rows}>
            {rows.map(theme => (
              <Link key={theme.id} className={`${styles.card} ${slide.template}`}
                href={`/slides/templates/${encodeURIComponent(theme.id)}`}>
                <h2>{theme.name}</h2>
                <Preview theme={theme} />
              </Link>
            ))}
            <Link className={`${styles.card} ${slide.add}`} href="/slides/templates/new">
              <Plus size={20} aria-hidden />Create Template
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
