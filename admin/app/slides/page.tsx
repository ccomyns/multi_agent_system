"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { LibraryHeader } from "@/components/library-header";
import styles from "@/components/library.module.css";
import slide from "./slides.module.css";
import { templates, useDecks } from "./decks";

const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

export default function SlideLibrary() {
  const decks = useDecks();
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const filtered = decks?.filter(deck => deck.title.toLowerCase().includes(search));
  return (
    <div className="app-shell app-layout">
      <main className={styles.main}>
        <div className={styles.content}>
          <LibraryHeader title="Slide library" item="deck" count={filtered?.length}
            query={query} onSearch={setQuery} href="/slides/new" action="New deck" />
          {!search && <section aria-labelledby="starters">
            <h2 className={slide.label} id="starters">Start a deck</h2>
            <div className={styles.grid}>
              {templates.map(template => (
                <Link className={styles.card} key={template.id} href={`/slides/new?template=${template.id}`}>
                  <div className={styles.site}>
                    <div aria-hidden="true" className={`${slide.cover} ${slide[template.id]}`}>
                      {template.id === "blank" ? <Plus size={32} /> : <strong>{template.slides[0]}</strong>}
                    </div>
                    <h3>{template.title}</h3>
                    <p>{template.slides.length} slides</p>
                  </div>
                </Link>
              ))}
            </div>
          </section>}
          <section aria-labelledby="drafts">
            <h2 className={slide.label} id="drafts">Saved in this browser</h2>
            {decks === null && <p role="alert">Browser storage is unavailable or unreadable.</p>}
            {filtered?.length === 0 && <p className={slide.empty}>{search
              ? "No decks match your search." : "Save a draft in Slide Builder to see it here."}</p>}
            <div className={styles.grid}>
              {filtered?.map(deck => (
                <article className={styles.card} key={deck.id}>
                  <Link className={styles.site} href={`/slides/${deck.id}`}>
                    <div className={`${slide.cover} ${slide[deck.theme]}`} aria-hidden="true">
                      <strong>{deck.slides[0] || deck.title}</strong>
                    </div>
                    <h3 title={deck.title}>{deck.title}</h3>
                    <p>Updated <time dateTime={deck.updatedAt}>{dateFormat.format(new Date(deck.updatedAt))}</time></p>
                  </Link>
                </article>
              ))}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
