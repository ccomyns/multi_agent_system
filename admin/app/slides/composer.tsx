import { ArrowLeft, ArrowUp, Check, ChevronDown, SlidersHorizontal, X } from "lucide-react";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useRef, useState } from "react";
import type { Deck } from "./decks";
import { GenerationChat } from "./generation-chat";
import { Preview } from "./native-slide";
import { TemplatePicker } from "./template-picker";
import { layouts, orbit, type Theme } from "./themes";
import styles from "./composer.module.css";

export function Composer({ onStart }: { onStart: (deck: Deck) => void }) {
  const [prompt, setPrompt] = useState("");
  const [mode, setMode] = useState<Deck["mode"]>();
  const [theme, setTheme] = useState<Theme>();
  const modes = useRef<HTMLDetailsElement>(null);

  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function launch() {
    if (!prompt.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/slides/jobs", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brief: prompt.trim(), design: theme ?? orbit, mode }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || "Couldn’t start the job.");
      router.push("/slides/generated/" + result.id);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Slide Builder unavailable.");
      setBusy(false);
    }
  }

  function start() {
    const brief = prompt.trim();
    if (!brief) return;
    const title = brief.split("\n")[0].slice(0, 120);
    onStart({
      id: "", title, brief, mode, theme: theme ? "orbit" : "blank", design: theme,
      slides: theme ? layouts(theme, title) : [title, ""], updatedAt: "",
    });
  }

  if (busy) return <GenerationChat brief={prompt.trim()} />;

  return (
    <main className={`app-shell ${styles.page}`}>
      <Link href="/slides" className={styles.back}><ArrowLeft size={16} /> Slide Library</Link>
      <div className={styles.center}>
        <h1>What would you like to present?</h1>
        <form className={styles.box} onSubmit={event => { event.preventDefault(); void launch(); }}>
          <textarea aria-label="Deck prompt" placeholder="Describe your presentation, audience, and key points…"
            rows={4} maxLength={16000} disabled={busy} value={prompt} onChange={event => setPrompt(event.target.value)} />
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
            <TemplatePicker className={styles.control} selected={theme} onSelect={setTheme} />
            <button className={styles.send} disabled={busy || !prompt.trim()} aria-label="Generate deck on EC2" title="Generate deck on EC2">
              <ArrowUp size={21} />
            </button>
          </div>
        </form>
        <div className={styles.launchNote}>
          <span>{busy ? "Starting Slide Builder…" : "Send starts a billable EC2 job · " + (theme ?? orbit).name}</span>
          <button type="button" disabled={!prompt.trim() || busy} onClick={start}>Open local draft</button>
        </div>
        {mode && <p className={styles.reference}>Engineering uses two diagram references for SVG layout and styling.</p>}
        {error && <p role="alert">{error}</p>}
        {theme && <section className={styles.row} aria-label="Selected theme">
          <div className={styles.heading}>
            <strong>{theme.name}</strong>
            <button aria-label="Remove template" onClick={() => setTheme(undefined)}><X size={17} /></button>
          </div>
          <Preview theme={theme} />
        </section>}
      </div>
    </main>
  );
}
