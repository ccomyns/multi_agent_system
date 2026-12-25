"use client";

import Link from "next/link";
import Image from "next/image";
import { Clapperboard, LayoutTemplate, Play } from "lucide-react";
import { useEffect, useState } from "react";
import { LibraryHeader } from "@/components/library-header";
import library from "@/components/library.module.css";
import { durationLabel, type Video } from "./catalog";
import s from "./videos.module.css";

const date = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});
type Library = {
  configured: boolean;
  activeId?: string;
  videos: Omit<Video, "sources">[];
};

export default function VideoLibrary() {
  const [data, setData] = useState<Library>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      let active = false;
      try {
        const res = await fetch("/api/videos", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) throw Error();
        const value: Library = await res.json();
        active = !!value.activeId;
        setData(value);
        setError(false);
      } catch {
        if (controller.signal.aborted) return;
        setError(true);
      }
      if (!controller.signal.aborted)
        timer = setTimeout(sync, active ? 5000 : 30000);
    }
    void sync();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, []);
  return (
    <main className={`app-shell ${library.main}`}>
      <div className={library.content}>
        <LibraryHeader
          title="Video Library"
          item="video"
          count={data?.videos.length}
          templates={
            <Link className={library.create} href="/videos/templates">
              <LayoutTemplate size={17} />
              Templates
            </Link>
          }
          href="/videos/new"
          action="New Video"
        />
        {error && (
          <p className={library.error} role="alert">
            Couldn’t refresh videos. Retrying…
          </p>
        )}
        {!data && !error && <p className={library.empty}>Loading videos…</p>}
        {data?.activeId && (
          <Link className={s.progress} href={"/videos/jobs/" + data.activeId}>
            Generating video · View progress →
          </Link>
        )}
        {data && !data.videos.length && !data.activeId && (
          <section className={s.empty}>
            <Clapperboard size={34} strokeWidth={1.5} />
            <h2>
              {data.configured
                ? "Create your first video"
                : "Videographer setup pending"}
            </h2>
            <p>
              {data.configured
                ? "Choose a template or describe what you’d like to see."
                : "Explore the templates and prepare a prompt while cloud rendering is unavailable."}
            </p>
            <Link href="/videos/templates">Browse templates →</Link>
          </section>
        )}
        {!!data?.videos.length && (
          <section>
            <h2 className={s.heading}>Generated Videos</h2>
            <div className={library.grid}>
              {data.videos.map((item) => (
                <Link
                  key={item.id}
                  href={"/videos/" + item.id}
                  prefetch={false}
                  className={library.card}
                >
                  <div className={library.site}>
                    <div className={s.poster}>
                      <Image
                        unoptimized
                        width={800}
                        height={450}
                        src={`/api/videos/${item.id}/poster.jpg`}
                        alt=""
                      />
                      <Play size={18} fill="white" />
                    </div>
                    <h3 title={item.title}>{item.title}</h3>
                    <p>
                      Updated{" "}
                      <time dateTime={item.updatedAt}>
                        {date.format(new Date(item.updatedAt))}
                      </time>{" "}
                      · {durationLabel(item.seconds)}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
