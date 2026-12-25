"use client";

import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  LoaderCircle,
  Presentation,
  Film,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import styles from "./composer.module.css";
import { FollowUp } from "../videos/follow-up";
import { durationLabel } from "../videos/catalog";

type Progress = {
  status: string;
  phase?: string;
  events?: string[];
  deck?: { title: string; count: number };
  video?: { title: string; seconds: number };
  error?: string;
};

export type VideoTurn = {
  id: string;
  brief: string;
  events: string[];
  result: NonNullable<Progress["video"]>;
};

type Props = {
  history?: VideoTurn[];
  initialVideo?: Progress["video"];
  kind?: "slides" | "videos";
  id?: string;
  brief: string;
  initialEvents?: string[];
  initialPhase?: string;
};

export function GenerationChat({
  kind = "slides",
  id,
  brief,
  initialEvents,
  initialPhase,
  history = [],
  initialVideo,
}: Props) {
  const [events, setEvents] = useState(
    initialEvents ?? (initialPhase ? [initialPhase] : []),
  );
  const [result, setResult] = useState<Progress["deck"] | Progress["video"]>(
    initialVideo,
  );
  const film = kind === "videos";

  const [error, setError] = useState("");
  const [retrying, setRetrying] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const follow = useRef(true);

  useEffect(() => {
    if (!id || initialVideo) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const response = await fetch(`/api/${kind}/jobs?id=` + id, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (response.status === 404) return setError("Job unavailable.");
        if (!response.ok) throw Error();
        const job: Progress = await response.json();
        if (controller.signal.aborted) return;
        setRetrying(false);
        const { events, phase } = job;
        if (events) setEvents(events);
        else if (phase)
          setEvents((previous) =>
            previous.at(-1) === phase ? previous : [...previous, phase],
          );
        if (job.status === "failed")
          return setError(job.error || "Generation failed.");
        if (job.deck || job.video) return setResult(job.deck ?? job.video);
      } catch {
        if (controller.signal.aborted) return;
        setRetrying(true);
      }
      timer = setTimeout(check, 5000);
    }
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, kind, initialVideo]);

  useEffect(() => {
    if (follow.current) bottom.current?.scrollIntoView({ block: "nearest" });
  }, [events.length, result, error, retrying]);

  const editId = result ? id : error ? history.at(-1)?.id : undefined;
  return (
    <main
      className={`app-shell ${styles.page} ${film ? styles.videoChat : ""}`}
    >
      <div
        className={styles.scroll}
        onScroll={({ currentTarget: el }) => {
          follow.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <Link href={`/${kind}`} className={styles.back}>
          <ArrowLeft size={16} /> {film ? "Video" : "Slide"} Library
        </Link>
        <div className={styles.thread}>
          {history.map((turn) => (
            <Turn key={turn.id} {...turn} film />
          ))}
          <Turn {...{ film, id, brief, events, result, error, retrying }} />
          <div ref={bottom} />
        </div>
      </div>
      {film && (!error || editId) && <FollowUp parentId={editId} />}
    </main>
  );
}

function Turn({
  film,
  id,
  brief,
  events,
  result,
  error,
  retrying,
}: {
  film: boolean;
  id?: string;
  brief: string;
  events: string[];
  result?: Progress["video"] | Progress["deck"];
  error?: string;
  retrying?: boolean;
}) {
  const Icon = film ? Film : Presentation;
  const messages = ["Starting the EC2 instance...", ...events];
  return (
    <section className={styles.turn}>
      <p className={styles.sent}>
        <span className="sr-only">You </span>
        {brief}
      </p>
      <h1 className={styles.agent}>
        <Icon size={18} />
        {film ? "Videographer" : "Slide Builder"}
      </h1>
      <div aria-live="polite" aria-relevant="additions text">
        <ol className={styles.steps}>
          {messages.map((message, index) => {
            const current = index === messages.length - 1 && !result;
            return (
              <li key={index} className={current ? styles.current : undefined}>
                {current && !error ? (
                  <LoaderCircle
                    size={16}
                    className={styles.spinner}
                    aria-hidden
                  />
                ) : current ? null : (
                  <Check size={16} aria-hidden />
                )}
                {message}
              </li>
            );
          })}
        </ol>
        {retrying && !error && <p>Reconnecting to the job…</p>}
        {error && (
          <p role="alert">
            {error}{" "}
            <Link href={`/${film ? "videos" : "slides"}/new`}>
              New {film ? "video" : "deck"}
            </Link>
          </p>
        )}
        {result && (
          <Link
            href={film ? `/videos/${id}` : `/slides/generated/${id}/view`}
            prefetch={false}
            className={styles.attachment}
          >
            <Icon size={24} aria-hidden />
            <span>
              <strong>{result.title}</strong>
              <small>
                {"seconds" in result
                  ? durationLabel(result.seconds)
                  : `${result.count} ${result.count === 1 ? "slide" : "slides"}`}
              </small>
            </span>
            <ArrowUpRight size={18} aria-hidden />
          </Link>
        )}
      </div>
    </section>
  );
}
