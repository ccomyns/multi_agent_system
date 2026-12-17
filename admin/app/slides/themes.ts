import { useMemo, useSyncExternalStore } from "react";

import { isTheme, orbit, type Theme } from "./schema";
export { isTheme, isLayout, orbit, layouts, type Layout, type Theme } from "./schema";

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
