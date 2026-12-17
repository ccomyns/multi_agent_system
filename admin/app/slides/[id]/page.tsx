"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { type Deck, saveDeck, templates, useDecks } from "../decks";
import { Composer } from "../composer";
import styles from "../slides.module.css";

export default function SlideDeckBuilderPage() {
  const { id } = useParams<{ id: string }>();
  const theme = useSearchParams().get("template");
  const decks = useDecks();
  const [draft, setDraft] = useState<Deck>();
  if (id === "new" && !theme) {
    return draft ? <Editor initial={draft} /> : <Composer onStart={setDraft} />;
  }
  const template = templates.find(item => item.id === theme) ?? templates[0];
  if (decks === undefined) return null;
  const deck = id === "new" ? {
    id: "", title: template.id === "blank" ? "" : template.title,
    theme: template.id, slides: template.slides, brief: "", updatedAt: "",
  } : decks?.find(item => item.id === id);
  if (!deck) return <main className="section-placeholder">Deck unavailable in this browser.
    <Link href="/slides">Back to slide library</Link></main>;
  return <Editor key={id + template.id} initial={deck} />;
}

function Editor({ initial }: { initial: Deck }) {
  const router = useRouter();
  const [deck, setDeck] = useState(initial);
  const [error, setError] = useState(false);
  function save() {
    try {
      saveDeck({ ...deck, id: deck.id || crypto.randomUUID(), title: deck.title.trim() || "Untitled deck",
        updatedAt: new Date().toISOString() });
      router.push("/slides");
    } catch {
      setError(true);
    }
  }

  return (
    <div className="app-shell app-layout">
      <div className="app-body slide-builder-shell">
        <main className="slide-builder-main">
          <section className="slide-canvas" aria-label="Presentation canvas">
            <div className="slide-canvas-heading">
              <Link className="slide-pill" href="/slides">← Slide Library</Link>
              <span className="slide-pill">{deck.slides.length} slides</span>
            </div>
            <div className="slide-stack">
              {deck.slides.map((text, i) => (
                <div className="slide-row" key={i}>
                  <span className="slide-number">{i + 1}</span>
                  <div className={`presentation-slide ${styles.cover} ${styles[deck.theme]} ${deck.theme === "orbit" && i > 0 ? styles.paper : ""}`}>
                    <textarea aria-label={`Slide ${i + 1}`} placeholder="Add slide text" value={text}
                      onChange={event => setDeck({ ...deck, slides: deck.slides.map((s, n) => n === i ? event.target.value : s) })} />
                  </div>
                </div>
              ))}
            </div>
          </section>
          <aside className="slide-brief-panel" aria-label="Slide deck brief">
            {deck.mode && <strong>{deck.mode}</strong>}
            <label className={styles.title}>Deck title
              <input placeholder="Untitled deck" value={deck.title} maxLength={120}
                onChange={event => setDeck({ ...deck, title: event.target.value })} />
            </label>
            <label className="slide-brief-field">Task or vision
              <textarea value={deck.brief} onChange={event => setDeck({ ...deck, brief: event.target.value })}
                placeholder="Describe the audience, objective, key message, visual style, and any must-have slides…" />
            </label>
            <button className="primary-button" onClick={save}>Save draft</button>
            <p className={styles.note}>Drafts are saved in this browser only.</p>
            {error && <p role="alert">Couldn’t save the draft. Check browser storage and try again.</p>}
          </aside>
        </main>
      </div>
    </div>
  );
}
