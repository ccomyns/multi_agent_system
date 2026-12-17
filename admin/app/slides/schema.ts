export type Theme = {
  id: string;
  name: string;
  ink: string;
  accent: string;
  paper: string;
  author: string;
};

export const orbit: Theme = {
  id: "orbit",
  name: "Orbit",
  ink: "#0d1016",
  accent: "#ff5914",
  paper: "#f1eee8",
  author: "Cody Comyns",
};

export type Layout =
  | { type: "title"; title: string; author: string; date: string }
  | { type: "section"; title: string }
  | { type: "content"; title: string; visual: string; asset?: string; bullets: string };

export function layouts(theme: Theme, title = "Title Here"): Layout[] {
  return [
    { type: "title", title, author: theme.author, date: "Date Here" },
    { type: "section", title: "Section Transition Slide #1: Section Name" },
    {
      type: "content",
      title: "Content Slide: Content Slide Title",
      visual: "IMAGE/DIAGRAM/DATA VISUAL HERE",
      bullets: "•   Bullet Point #1\n•   Bullet Point #2\n•   Etc...",
    },
  ];
}

export function isLayout(value: unknown): value is Layout {
  if (
    !value ||
    typeof value !== "object" ||
    !("title" in value) ||
    typeof value.title !== "string" ||
    !("type" in value)
  )
    return false;
  switch (value.type) {
    case "title":
      return (
        "author" in value &&
        typeof value.author === "string" &&
        "date" in value &&
        typeof value.date === "string"
      );
    case "section":
      return true;
    case "content":
      return (
        (!("asset" in value) || (validAsset(value.asset) && value.asset !== "thumbnail.png")) &&
        "visual" in value &&
        typeof value.visual === "string" &&
        "bullets" in value &&
        typeof value.bullets === "string"
      );
    default:
      return false;
  }
}

export function isTheme(value: Theme) {
  return (
    value &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    value.name.length <= 60 &&
    typeof value.author === "string" &&
    value.author.length <= 80 &&
    [value.ink, value.paper, value.accent].every(
      (color) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color),
    )
  );
}

export function validAsset(name: unknown): name is string {
  return typeof name === "string" && /^[a-z0-9][a-z0-9_-]{0,63}\.png$/.test(name);
}

export type Presentation = { title: string; slides: Layout[] };

export function validPresentation(value: unknown): value is Presentation {
  if (!value || typeof value !== "object" || !("title" in value) || !("slides" in value)) return false;
  const { title, slides } = value;
  return (
    typeof title === "string" &&
    !!title.trim() &&
    title.length <= 120 &&
    Array.isArray(slides) &&
    slides.length > 0 &&
    slides.length <= 60 &&
    slides[0]?.type === "title" &&
    slides.every(
      (s) =>
        isLayout(s) &&
        s.title.trim() &&
        s.title.length <= 160 &&
        (s.type !== "content" || (s.bullets.length <= 1400 && s.visual.length <= 300)) &&
        (s.type !== "title" || (s.author.length <= 100 && s.date.length <= 80)),
    )
  );
}

export type PublishedDeck = Presentation & {
  id: string;
  design: Theme;
  theme: "orbit";
  brief: string;
  mode?: "Engineering";
  updatedAt: string;
  schemaVersion: 1;
  rendererVersion: string;
};

export type DeckCard = { id: string; title: string; updatedAt: string; count: number };
