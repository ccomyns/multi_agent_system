import type { CSSProperties } from "react";
import { layouts, type Layout, type Theme } from "./schema";
import styles from "./native-slide.module.css";

type SlideProps = {
  theme: Theme;
  slide: Layout;
  assetBase?: string;
  onChange?: (next: Layout) => void;
};

export function NativeSlide({ theme, slide, onChange, assetBase }: SlideProps) {
  const palette = { "--ink": theme.ink, "--paper": theme.paper, "--accent": theme.accent } as CSSProperties;

  function field(label: string, value: string, update: (text: string) => Layout, className: string) {
    return onChange
      ? <textarea className={className} aria-label={label} placeholder={label} value={value}
          onChange={event => onChange(update(event.target.value))} />
      : <span className={className}>{value}</span>;
  }

  return (
    <span style={palette} className={`${styles.slide} ${styles[slide.type]} ${onChange ? "presentation-slide" : ""}`}>
      {slide.type === "title" && <>
        <svg viewBox="0 0 440 248" aria-hidden="true">
          {[37, 66, 95].map(r => <circle key={r} cx="325" cy="124" r={r} fill="none" stroke="white" strokeOpacity=".1" strokeWidth=".8" />)}
          <circle cx="292" cy="67" r="3.5" fill="var(--accent)" />
        </svg>
        {field("Slide title", slide.title, title => ({ ...slide, title }), styles.headline)}
        {field("Author", slide.author, author => ({ ...slide, author }), styles.author)}
        {field("Date", slide.date, date => ({ ...slide, date }), styles.date)}
      </>}
      {slide.type === "section" &&
        field("Section heading", slide.title, title => ({ ...slide, title }), styles.panel)}
      {slide.type === "content" && <>
        {field("Content heading", slide.title, title => ({ ...slide, title }), styles.panel)}
        {slide.asset && assetBase ?
          // Both the stand-alone renderer and the editor use the same PNG resource.
          // eslint-disable-next-line @next/next/no-img-element
          <img className={styles.diagram} alt={slide.visual} src={assetBase + slide.asset} /> :
          field("Visual placeholder", slide.visual, visual => ({ ...slide, visual }), styles.visual)}
        {field("Bullet points", slide.bullets, bullets => ({ ...slide, bullets }), styles.bullets)}
      </>}
    </span>
  );
}

export function Preview({ theme }: { theme: Theme }) {
  return (
    <span className={styles.previews} aria-hidden="true">
      {layouts(theme).map(slide => <NativeSlide key={slide.type} theme={theme} slide={slide} />)}
    </span>
  );
}
