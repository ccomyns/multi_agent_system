import { useMemo, useSyncExternalStore } from "react";

export type Theme = {
  id: string;
  name: string;
  ink: string;
  accent: string;
  paper: string;
  author: string;
};

export const orbit: Theme = {
  id: "orbit", name: "Orbit", ink: "#0d1016", accent: "#ff5914",
  paper: "#f1eee8", author: "Cody Comyns",
};

export type Layout =
  | { type: "title"; title: string; author: string; date: string }
  | { type: "section"; title: string }
  | { type: "content"; title: string; visual: string; bullets: string };

export function layouts(theme: Theme, title = "Title Here"): Layout[] {
  return [
    { type: "title", title, author: theme.author, date: "Date Here" },
    { type: "section", title: "Section Transition Slide #1: Section Name" },
    { type: "content", title: "Content Slide: Content Slide Title",
      visual: "IMAGE/DIAGRAM/DATA VISUAL HERE", bullets: "•   Bullet Point #1\n•   Bullet Point #2\n•   Etc..." },
  ];
}

export function isLayout(value: unknown): value is Layout {
  if (!value || typeof value !== "object" || !("title" in value) || typeof value.title !== "string" || !("type" in value)) return false;
  switch (value.type) {
    case "title": return "author" in value && typeof value.author === "string" && "date" in value && typeof value.date === "string";
    case "section": return true;
    case "content": return "visual" in value && typeof value.visual === "string" && "bullets" in value && typeof value.bullets === "string";
    default: return false;
  }
}

export function isTheme(value: Theme) {
  return value && typeof value.id === "string" && typeof value.name === "string" &&
    typeof value.author === "string" && [value.ink, value.paper, value.accent].every(color => /^#[0-9a-f]{6}$/i.test(color));
}

const key = "research-control.slide-themes";

function snapshot() {
  try { return localStorage.getItem(key) ?? "[]"; }
  catch { return ""; }
}

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener("themes-changed", refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener("themes-changed", refresh);
  };
}

export function useThemes() {
  const raw = useSyncExternalStore(subscribe, snapshot, () => null);
  return useMemo(() => {
    if (raw === null) return undefined;
    try { return parseThemes(raw); }
    catch { return null; }
  }, [raw]);
}

function parseThemes(raw: string): Theme[] {
  const saved = JSON.parse(raw);
  if (!Array.isArray(saved) || !saved.every(isTheme)) throw new Error("Invalid themes");
  return [orbit, ...saved];
}

export function saveTheme(theme: Theme) {
  const themes = parseThemes(snapshot());
  if (themes.some(item => item.name.toLowerCase() === theme.name.toLowerCase())) {
    throw new Error("Choose a different template name.");
  }
  localStorage.setItem(key, JSON.stringify([...themes.slice(1), theme]));
  window.dispatchEvent(new Event("themes-changed"));
}
