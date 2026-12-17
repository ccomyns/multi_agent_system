"use client";

import { GeneratedLibrary } from "./generated-library";
import { NativeSlide } from "./native-slide";
import { LayoutTemplate, Plus } from "lucide-react";
import { useState } from "react";
import Link from "next/link";
import { LibraryHeader } from "@/components/library-header";
import styles from "@/components/library.module.css";
import slide from "./slides.module.css";
import { templates, useDecks } from "./decks";

const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

export default function SlideLibrary() {
  const decks = useDecks();
  const [cloudCount, setCloudCount] = useState(0);
  return (
    <div className="app-shell app-layout">
      <main className={styles.main}>
        <div className={styles.content}>
          <LibraryHeader title="Slide Library" item="deck" count={(decks?.length ?? 0) + cloudCount}
            templates={<Link className={styles.create} href="/slides/templates">
              <LayoutTemplate size={17} aria-hidden />Templates
            </Link>}
            href="/slides/new" action="New Deck" />
          <GeneratedLibrary onCount={setCloudCount} />
          <section aria-labelledby="starters">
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
          </section>
          <section aria-labelledby="drafts">
            <h2 className={slide.label} id="drafts">Saved in this browser</h2>
            {decks === null && <p role="alert">Browser storage is unavailable or unreadable.</p>}
            {decks?.length === 0 && <p className={slide.empty}>Save a draft in Slide Builder to see it here.</p>}
            <div className={styles.grid}>
              {decks?.map(deck => (
                <article className={styles.card} key={deck.id}>
                  <Link className={styles.site} href={`/slides/${deck.id}`}>
                    {typeof deck.slides[0] !== "string" && deck.design ?
                      <NativeSlide theme={deck.design} slide={deck.slides[0]} /> :
                    <div className={`${slide.cover} ${slide[deck.theme]}`} aria-hidden="true">
                      <strong>{typeof deck.slides[0] === "string" && deck.slides[0] || deck.title}</strong>
                    </div>}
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
