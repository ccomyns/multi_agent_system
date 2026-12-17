"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useState } from "react";
import { type Deck, templates, useDecks } from "../decks";
import { Editor } from "../editor";
import { Composer } from "../composer";

export default function SlideDeckBuilderPage() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const theme = params.get("template");
  const decks = useDecks();
  const [draft, setDraft] = useState<Deck>();
  if (decks === undefined) return null;
  if (id === "new" && !theme) {
    return draft ? <Editor initial={draft} /> : <Composer onStart={setDraft} />;
  }
  const template = templates.find(item => item.id === theme) ?? templates[0];
  const deck = id === "new" ? {
    id: "", title: template.id === "blank" ? "" : template.title,
    theme: template.id, slides: template.slides, brief: "", updatedAt: "",
  } : decks?.find(item => item.id === id);
  if (!deck) return <main className="section-placeholder">Deck unavailable in this browser.
    <Link href="/slides">Back to slide library</Link></main>;
  return <Editor key={id + template.id} initial={deck} />;
}
