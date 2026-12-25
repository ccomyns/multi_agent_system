import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";
import { video } from "@/lib/video-store";
import s from "../videos.module.css";

export default async function Watch({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const item = await video(id);
  if (!item) notFound();
  const prefix = "/api/videos/" + id;
  return (
    <main className={`app-shell ${s.watch}`}>
      <header>
        <Link href="/videos">
          <ArrowLeft size={16} />
          Video Library
        </Link>
        <a href={prefix + "/film.mp4"} download={item.title + ".mp4"}>
          <Download size={16} />
          Download
        </a>
      </header>
      <article>
        <video
          controls
          playsInline
          preload="metadata"
          poster={prefix + "/poster.jpg"}
          src={prefix + "/film.mp4"}
          aria-label={item.title}
        >
          <track
            default
            kind="captions"
            srcLang="en"
            label="Narration"
            src={prefix + "/captions.vtt"}
          />
        </video>
        <h1>{item.title}</h1>
        <a href={prefix + "/captions.vtt"} download="captions.vtt">
          Download captions
        </a>
        {!!item.sources.length && (
          <details>
            <summary>Sources and credits</summary>
            {item.sources.map(({ url, credit }, i) => (
              <p key={i}>
                <a href={url} target="_blank" rel="noopener noreferrer">
                  {credit}
                </a>
              </p>
            ))}
          </details>
        )}
      </article>
    </main>
  );
}
