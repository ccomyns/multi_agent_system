import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { paper, related, venue, paperPath, type PaperId } from "@/lib/publications";
import { Reader } from "../../../reader";
import s from "../../../papers.module.css";

export const metadata = { title: "Read paper · AI Publications", robots: { index: false } };

export default async function Publication({params, searchParams}: {
  params: Promise<PaperId>; searchParams: Promise<Record<string,string | string[] | undefined>>;
}) {
  const p = await paper(await params);
  if (!p) notFound();
  const query = new URLSearchParams();
  for (const [key,value] of Object.entries(await searchParams)) {
    if (["q","conference","filter","page"].includes(key) && typeof value === "string") query.set(key,value);
  }
  const alternatives = p.s3_key ? [] : await related(p);
  const label = [venue(p.conference) + " " + p.year, p.status,
    p.presentation !== p.status ? p.presentation : null].filter(Boolean).join(" · ");
  return <main className={"app-shell "+s.reading}>
    <div className={s.article}>
      <header className={s.readerHeader}>
        <Link className={s.back} aria-label="Back to AI Publications" href={"/data/publications" + (query.size ? "?" + query : "")}>
          <ArrowLeft size={16}/><span>AI Publications</span>
        </Link>
        {/^https?:\/\//i.test(p.source_url) ?
          <a className={s.meta} href={p.source_url} target="_blank" rel="noopener noreferrer"
            title="Open publication source in a new tab">{label}</a> :
          <span className={s.meta}>{label}</span>}
      </header>
      {p.s3_key ? <Reader key={paperPath(p)} url={paperPath(p)+"/pdf"}/> :
        <section className={s.missing}>
          <h1>{p.title}</h1>
          <p>{p.authors.join(", ")}</p>
          {p.workshop && <p>{p.workshop}</p>}
          {p.abstract && <p>{p.abstract}</p>}
          <h2>PDF unavailable</h2>
          <p>This publication has no verified copy in the library. Use the conference button above to check the source.</p>
          {!!alternatives.length && <>
            <h3>Related versions</h3>
            <p>These copies match the title and authors. Their contents may differ.</p>
            {alternatives.map(a => <Link key={paperPath(a)} href={paperPath(a)}>{a.workshop || venue(a.conference)+" "+a.year}</Link>)}
          </>}
        </section>}
    </div>
  </main>;
}
