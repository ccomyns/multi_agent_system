import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { DeckCard } from "./schema";
import styles from "@/components/library.module.css";
import slide from "./slides.module.css";

const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

export function GeneratedLibrary({ onCount }: { onCount: (count: number) => void }) {
  const [cards, setCards] = useState<DeckCard[]>([]);
  const [active, setActive] = useState<string>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      if (document.hidden) return;
      try {
        const response = await fetch("/api/slides", { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw Error();
        const { decks, activeId } = await response.json();
        setCards(decks);
        onCount(decks.length);
        setActive(activeId);
        setError(false);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void refresh();
    const timer = setInterval(refresh, active ? 5000 : 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [active, onCount]);
  if (!active && !cards.length && !error) return null;
  return (
    <section aria-label="Generated presentations">
      <h2 className={slide.label}>Generated Decks</h2>
      {error && <p role="alert">Couldn’t refresh cloud presentations.</p>}
      <div className={styles.grid}>
        {active && (
          <Link className={slide.empty} href={"/slides/generated/" + active}>
            Generating deck · View progress →
          </Link>
        )}
        {cards.map((card) => (
          <Link key={card.id} href={"/slides/generated/" + card.id + "/view"} className={styles.card}>
            <div className={styles.site}>
              <Image
                unoptimized
                src={"/api/slides/" + card.id + "/assets/thumbnail.png"}
                alt=""
                width={1600}
                height={900}
                style={{ width: "100%", height: "auto", borderRadius: 13 }}
              />
              <h3>{card.title}</h3>
              <p>
                Updated <time dateTime={card.updatedAt}>{dateFormat.format(new Date(card.updatedAt))}</time>
                {" · "}{card.count} {card.count === 1 ? "slide" : "slides"}
              </p>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
