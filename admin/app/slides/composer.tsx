import { ArrowLeft, ArrowUp, Check, ChevronDown, LayoutTemplate, SlidersHorizontal, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRef, useState } from "react";
import type { Deck } from "./decks";
import title from "./orbit/title.png";
import section from "./orbit/section.png";
import content from "./orbit/content.png";
import styles from "./composer.module.css";

const themes = [
  { id: "orbit", name: "Orbit", title, section, content },
];

function Preview({ theme }: { theme: typeof themes[number] }) {
  return (
    <span className={styles.previews}>
      <Image src={theme.title} alt="Title slide" unoptimized />
      <Image src={theme.section} alt="Section transition slide" unoptimized />
      <Image src={theme.content} alt="Content slide" unoptimized />
    </span>
  );
}

export function Composer({ onStart }: { onStart: (deck: Deck) => void }) {
  const [prompt, setPrompt] = useState("");
  const [mode, setMode] = useState<Deck["mode"]>();
  const [theme, setTheme] = useState<typeof themes[number]>();
  const dialog = useRef<HTMLDialogElement>(null);
  const modes = useRef<HTMLDetailsElement>(null);

  function start() {
    const brief = prompt.trim();
    if (!brief) return;
    const title = brief.split("\n")[0].slice(0, 120);
    onStart({
      id: "", title, brief, mode, theme: theme?.id ?? "blank",
      slides: theme ? [title, "", ""] : [title, ""], updatedAt: "",
    });
  }

  return (
    <main className={`app-shell ${styles.page}`}>
      <Link href="/slides" className={styles.back}><ArrowLeft size={16} /> Slide Library</Link>
      <div className={styles.center}>
        <h1>What would you like to present?</h1>
        <form className={styles.box} onSubmit={event => { event.preventDefault(); start(); }}>
          <textarea aria-label="Deck prompt" placeholder="Describe your presentation, audience, and key points…"
            rows={4} value={prompt} onChange={event => setPrompt(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                start();
              }
            }} />
          <div className={styles.toolbar}>
            <details ref={modes} className={styles.modes}
              onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
              }}
              onKeyDown={event => {
                if (event.key === "Escape") {
                  event.currentTarget.open = false;
                  event.currentTarget.querySelector("summary")?.focus();
                }
              }}>
              <summary className={styles.control}>
                <SlidersHorizontal size={16} />{mode ?? "Modes"}<ChevronDown size={14} />
              </summary>
              <button type="button" aria-pressed={!!mode} onClick={() => {
                setMode(mode ? undefined : "Engineering");
                if (modes.current) {
                  modes.current.open = false;
                  modes.current.querySelector("summary")?.focus();
                }
              }}>Engineering {mode && <Check size={16} />}</button>
            </details>
            <button type="button" className={styles.control} aria-haspopup="dialog"
              onClick={() => dialog.current?.showModal()}>
              <LayoutTemplate size={16} />Templates
            </button>
            <button className={styles.send} disabled={!prompt.trim()} aria-label="Open draft editor" title="Open draft editor">
              <ArrowUp size={21} />
            </button>
          </div>
        </form>
        {theme && <section className={styles.row} aria-label="Selected theme">
          <div className={styles.heading}>
            <strong>{theme.name}</strong>
            <button aria-label="Remove template" onClick={() => setTheme(undefined)}><X size={17} /></button>
          </div>
          <Preview theme={theme} />
        </section>}
      </div>
      <dialog className={styles.dialog} ref={dialog} aria-labelledby="templates-heading">
        <div className={styles.heading}>
          <h2 id="templates-heading">Templates</h2>
          <button aria-label="Close templates" onClick={() => dialog.current?.close()}><X size={20} /></button>
        </div>
        {themes.map(option => (
          <button key={option.id} className={styles.row} aria-pressed={theme === option}
            onClick={() => { setTheme(option); dialog.current?.close(); }}>
            <span className={styles.heading}><strong>{option.name}</strong>{theme === option && <Check size={18} />}</span>
            <Preview theme={option} />
          </button>
        ))}
      </dialog>
    </main>
  );
}
