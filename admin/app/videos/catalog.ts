export const templates = [
  {
    id: "lecture",
    name: "Illustrated lecture",
    description:
      "Build an idea step by step with annotated diagrams and clear explanations.",
    example:
      "Explain why a satellite stays in orbit by showing how gravity bends its path.",
  },
  {
    id: "motion",
    name: "Motion graphics",
    description:
      "Use animated geometry, typography and transitions to reveal a process.",
    example:
      "Trace a message through a neural network, showing how each layer changes its representation.",
  },
  {
    id: "documentary",
    name: "Short documentary",
    description:
      "Pair a visual story with maps, sources and verified Creative Commons footage when available.",
    example: "Show how mangrove forests protect a shoreline during a storm.",
  },
] as const;

export const durations = [15, 30, 60, 90, 120, 180];
export const templateFor = (id: unknown) =>
  templates.find((item) => item.id === id);
export const durationLabel = (seconds: number) =>
  Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");

export function filmName(revision = 0) {
  return revision ? `film_${revision}.mp4` : "film.mp4";
}

export type Video = {
  revision?: number;
  id: string;
  title: string;
  template: string;
  seconds: number;
  updatedAt: string;
  sources: { url: string; credit: string }[];
};
