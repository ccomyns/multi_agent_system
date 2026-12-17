import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { type Deck, saveDeck } from "./decks";
import { NativeSlide } from "./native-slide";
import styles from "./slides.module.css";

export function Editor({ initial, templateView = false }: { initial: Deck; templateView?: boolean }) {
  const router = useRouter();
  const [deck, setDeck] = useState(initial);
  const [error, setError] = useState(false);
  function updateSlide(index: number, slide: Deck["slides"][number]) {
    setDeck({ ...deck, slides: deck.slides.map((item, i) => index === i ? slide : item) });
  }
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
              <Link className="slide-pill" href={templateView ? "/slides/templates" : "/slides"}>
                ← {templateView ? "Template Library" : "Slide Library"}
              </Link>
              <span className="slide-pill">{deck.slides.length} slides</span>
            </div>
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
                    <NativeSlide theme={deck.design} slide={text} onChange={next => updateSlide(i, next)} />
                  )}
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
            <button className="primary-button" onClick={save}>{templateView ? "Save as draft" : "Save draft"}</button>
            <p className={styles.note}>Drafts are saved in this browser only.</p>
            {error && <p role="alert">Couldn’t save the draft. Check browser storage and try again.</p>}
          </aside>
        </main>
      </div>
    </div>
  );
}
