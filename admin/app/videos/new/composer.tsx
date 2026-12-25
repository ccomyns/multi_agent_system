"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, ArrowUp, Clock, LayoutTemplate } from "lucide-react";
import { GenerationChat } from "../../slides/generation-chat";
import styles from "../../slides/composer.module.css";
import s from "../videos.module.css";
import { durations, templates, templateFor, durationLabel } from "../catalog";

export function Composer({
  selected,
  configured,
}: {
  selected: string;
  configured: boolean;
}) {
  const router = useRouter();
  const [brief, setBrief] = useState("");
  const [template, setTemplate] = useState(selected);
  const [seconds, setSeconds] = useState(30);
  const [narration, setNarration] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function launch() {
    if (!brief.trim() || busy || !configured) return;
    setBusy(true);
    try {
      const res = await fetch("/api/videos/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brief: brief.trim(),
          template,
          seconds,
          narration,
        }),
      });
      const value = await res.json();
      if (!res.ok) throw Error(value.error || "Launch failed.");
      router.push("/videos/jobs/" + value.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Launch failed.");
      setBusy(false);
    }
  }
  if (busy) return <GenerationChat kind="videos" brief={brief.trim()} />;
  return (
    <main className={`app-shell ${styles.page}`}>
      <Link href="/videos" className={styles.back}>
        <ArrowLeft size={16} />
        Video Library
      </Link>
      <div className={styles.center}>
        <h1>What would you like to film?</h1>
        <form
          className={styles.box}
          onSubmit={(event) => {
            event.preventDefault();
            void launch();
          }}
        >
          <textarea
            aria-label="Video prompt"
            placeholder={templateFor(template)?.example}
            rows={4}
            maxLength={16000}
            required
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
          />
          <div className={s.toolbar}>
            <label>
              <LayoutTemplate size={16} />
              <select
                aria-label="Template"
                value={template}
                onChange={(e) => setTemplate(e.target.value)}
              >
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <Clock size={16} />
              <select
                aria-label="Duration"
                value={seconds}
                onChange={(e) => setSeconds(Number(e.target.value))}
              >
                {durations.map((n) => (
                  <option key={n} value={n}>
                    {durationLabel(n)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={narration}
                onChange={(e) => setNarration(e.target.checked)}
              />
              Voice narration
            </label>
            <button
              className={styles.send}
              aria-label="Generate video on EC2"
              disabled={!brief.trim() || !configured}
            >
              <ArrowUp size={21} />
            </button>
          </div>
        </form>
        <p className={styles.reference}>{templateFor(template)?.description}</p>
        <p className={styles.reference}>
          720p MP4 · Timed captions ·{" "}
          {narration ? "ElevenLabs v4 Turbo" : "No audio"}
        </p>
        <p className={styles.reference}>
          {configured &&
            narration &&
            "The narration script goes to ElevenLabs and uses credits. "}
          {configured
            ? "Send starts a billable EC2 and Codex job."
            : "Cloud rendering is not configured."}
        </p>
        {error && <p role="alert">{error}</p>}
      </div>
    </main>
  );
}
