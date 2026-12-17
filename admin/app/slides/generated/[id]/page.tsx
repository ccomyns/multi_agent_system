"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Editor } from "../../editor";
import type { PublishedDeck } from "../../schema";

export default function GeneratedDeck() {
  const { id } = useParams<{ id: string }>();
  const [deck, setDeck] = useState<PublishedDeck>();
  const [message, setMessage] = useState("Checking slide job…");
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal, cache: "no-store" as const };
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const response = await fetch("/api/slides/jobs?id=" + encodeURIComponent(id), options);
        if (response.status === 404) return setMessage("Slide job unavailable.");
        if (!response.ok) throw Error();
        const job = await response.json();
        if (job.status === "failed") return setMessage(job.error || "Generation failed.");
        if (job.status === "completed") {
          const result = await fetch("/api/slides/" + id, options);
          if (!result.ok) throw Error();
          setDeck(await result.json());
          return;
        }
        setMessage(job.phase || "Starting the EC2 instance…");
      } catch {
        if (controller.signal.aborted) return;
        setMessage("Couldn’t load this job. Retrying…");
      }
      timer = setTimeout(check, 5000);
    }
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id]);
  if (deck?.id === id) return <Editor key={id} initial={deck} cloud />;
  return (
    <main className="section-placeholder">
      <h1>Slide Builder</h1>
      <p role="status">{message}</p>
      <Link href="/slides">← Slide Library</Link>
    </main>
  );
}
