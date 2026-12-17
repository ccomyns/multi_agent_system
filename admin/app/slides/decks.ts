import { useMemo, useSyncExternalStore } from "react";

import { isLayout, isTheme, type Layout, type Theme } from "./themes";

export const templates = [
  { id: "blank", title: "Blank deck", slides: ["", ""] },
  { id: "pitch", title: "Pitch deck", slides: ["The opportunity", "Our solution", "Market size", "Business model", "Next steps"] },
  { id: "update", title: "Project update", slides: ["Project update", "Progress", "Open questions", "Next milestones"] },
];

export type Deck = {
  id: string;
  title: string;
  brief: string;
  mode?: "Engineering";
  slides: (string | Layout)[];
  design?: Theme;
  theme: string;
  updatedAt: string;
};

const key = "research-control.slide-drafts";
function snapshot() {
  try { return localStorage.getItem(key) ?? "[]"; }
  catch { return ""; }
}

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener("decks-changed", refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener("decks-changed", refresh);
  };
}

function parse(raw: string): Deck[] {
  const decks = JSON.parse(raw);
  if (!Array.isArray(decks) || !decks.every(deck =>
    deck && typeof deck.id === "string" && typeof deck.title === "string" &&
    typeof deck.brief === "string" && Array.isArray(deck.slides) &&
    deck.slides.length > 0 &&
    (deck.design ? isTheme(deck.design) && deck.slides.every(isLayout)
      : deck.slides.every((slide: unknown) => typeof slide === "string")) &&
    (deck.mode === undefined || deck.mode === "Engineering") &&
    (deck.theme === "orbit" || templates.some(template => template.id === deck.theme)) && Number.isFinite(Date.parse(deck.updatedAt))
  )) throw new Error("Invalid slide library");
  return decks;
}

export function useDecks() {
  const raw = useSyncExternalStore(subscribe, snapshot, () => null);
  return useMemo(() => {
    if (raw === null) return undefined;
    try { return parse(raw); } catch { return null; }
  }, [raw]);
}

export function saveDeck(deck: Deck) {
  const remaining = parse(snapshot()).filter(item => item.id !== deck.id);
  localStorage.setItem(key, JSON.stringify([deck, ...remaining]));
  window.dispatchEvent(new Event("decks-changed"));
}
