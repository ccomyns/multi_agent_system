"use client";

import { ArrowLeft, Eye, Pencil } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import { type Deck, saveDeck } from "./decks";
import { NativeSlide } from "./native-slide";
import styles from "./slides.module.css";

export function Editor({ initial, templateView = false, cloud = false }: { initial: Deck; templateView?: boolean; cloud?: boolean }) {
  const router = useRouter();
  const [deck, setDeck] = useState(initial);
  const [editing, setEditing] = useState(!cloud);
  const canvas = useRef<HTMLElement>(null);
  const anchor = useRef<{ row: Element; fraction: number } | null>(null);

  function toggleEditing() {
    const section = canvas.current;
    if (section && section.scrollTop > 0) {
      const top = section.getBoundingClientRect().top;
      const row = Array.from(section.querySelectorAll(".slide-row")).find(
        item => item.getBoundingClientRect().bottom > top,
      );
      if (row) {
        const rect = row.getBoundingClientRect();
        anchor.current = { row, fraction: (top - rect.top) / rect.height };
      }
    }
    setEditing(!editing);
  }

  useLayoutEffect(() => {
    const section = canvas.current;
    if (!section || !anchor.current) return;
    const { row, fraction } = anchor.current;
    const rect = row.getBoundingClientRect();
    section.scrollTop += rect.top - section.getBoundingClientRect().top + fraction * rect.height;
    anchor.current = null;
  }, [editing]);

  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  function updateSlide(index: number, slide: Deck["slides"][number]) {
    setDeck({ ...deck, slides: deck.slides.map((item, i) => index === i ? slide : item) });
  }
  async function save() {
    setSaving(true);
    try {
      if (cloud) {
        const response = await fetch("/api/slides/" + deck.id, { method: "PUT",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify(deck) });
        if (!response.ok) throw Error((await response.json()).error || "Save failed.");
      } else saveDeck({ ...deck, id: deck.id || crypto.randomUUID(), title: deck.title.trim() || "Untitled deck",
        updatedAt: new Date().toISOString() });
      router.push("/slides");
    } catch (error) {
      setSaving(false);
      setError(error instanceof Error ? error.message : "Save failed.");
    }
  }

  return (
    <div className="app-shell app-layout">
      <div className="app-body slide-builder-shell">
        <main className={`slide-builder-main ${cloud ? styles.workspace : ""} ${editing ? "" : styles.viewer}`}>
          {cloud && (
            <header className={`slide-canvas-heading ${styles.controls}`}>
              <Link className={styles.control} href="/slides">
                <ArrowLeft size={15} /> Slide Library
              </Link>
              <button type="button" className={styles.control} onClick={toggleEditing}
                disabled={saving} aria-expanded={editing} aria-controls="deck-editor">
                {editing ? <><Eye size={15} /> Preview</> : <><Pencil size={15} /> Edit</>}
              </button>
            </header>
          )}
          <section ref={canvas} className="slide-canvas" aria-label="Presentation canvas">
            {!cloud && (
              <div className="slide-canvas-heading">
                <Link className="slide-pill" href={templateView ? "/slides/templates" : "/slides"}>
                  ← {templateView ? "Template Library" : "Slide Library"}
                </Link>
                <span className="slide-pill">{deck.slides.length} {deck.slides.length === 1 ? "slide" : "slides"}</span>
              </div>
            )}
            <div className="slide-stack">
              {deck.slides.map((text, i) => (
                <div className="slide-row" key={i}>
                  <span className="slide-number">{i + 1}</span>
                  {typeof text === "string" ? (
                    <div className={`presentation-slide ${styles.cover} ${styles[deck.theme]}`}>
                      <textarea aria-label={`Slide ${i + 1}`} placeholder="Add slide text" value={text}
                        onChange={event => updateSlide(i, event.target.value)} />
                    </div>
                  ) : deck.design && (
                    <NativeSlide theme={deck.design} slide={text} assetBase={cloud ? "/api/slides/" + deck.id + "/assets/" : undefined} onChange={editing ? next => updateSlide(i, next) : undefined} />
                  )}
                </div>
              ))}
            </div>
          </section>
          {editing && <aside id="deck-editor" className="slide-brief-panel" aria-label="Slide deck brief">
            {deck.mode && <strong>{deck.mode}</strong>}
            <label className={styles.title}>Deck title
              <input placeholder="Untitled deck" value={deck.title} maxLength={120}
                onChange={event => setDeck({ ...deck, title: event.target.value })} />
            </label>
            {cloud ? (
              <label className="slide-brief-field">Follow-up message
                <textarea disabled placeholder="Follow-up messages aren’t available yet." />
              </label>
            ) : (
            <label className="slide-brief-field">Task or vision
              <textarea value={deck.brief} onChange={event => setDeck({ ...deck, brief: event.target.value })}
                placeholder="Describe the audience, objective, key message, visual style, and any must-have slides…" />
            </label>
            )}
            <button className="primary-button" disabled={saving} onClick={save}>{cloud ? "Save changes" : templateView ? "Save as draft" : "Save draft"}</button>
            <p className={styles.note}>{cloud ? "Changes are saved as a new cloud version." : "Drafts are saved in this browser only."}</p>
            {error && <p role="alert">{error}</p>}
          </aside>}
        </main>
      </div>
    </div>
  );
}
