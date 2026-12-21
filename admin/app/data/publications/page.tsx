import Link from "next/link";
import { ArrowLeft, ChevronLeft, ChevronRight, FileText, Search, Star } from "lucide-react";
import { conferences, listPapers, paperPath, venue, pageSize } from "@/lib/publications";
import library from "@/components/library.module.css";
import s from "./papers.module.css";

export const metadata = { title: "AI Publications · Research Control", robots: { index: false } };
const filters = {pdf: "PDF available", featured: "Spotlight & oral", workshops: "Workshops"};

export default async function Publications({searchParams}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const param = (k: string) => typeof params[k] === "string" ? params[k] : "";
  const q = param("q").trim().slice(0, 200);
  const conference = conferences.includes(param("conference")) ? param("conference") : "";
  const filter = Object.hasOwn(filters, param("filter")) ? param("filter") : "";
  const page = Math.max(1, Math.floor(Number(param("page"))) || 1);
  const {rows, total, current, last} = await listPapers(q, conference, filter, page);
  const link = (n: number) => {
    const query = new URLSearchParams();
    if (q) query.set("q", q);
    if (conference) query.set("conference", conference);
    if (filter) query.set("filter", filter);
    if (n > 1) query.set("page", String(n));
    return query.size ? "?" + query : "";
  };
  const offset = (current - 1) * pageSize;
  const pager = <nav className={s.pager} aria-label="Publication pages">
    <span>{total ? (offset + 1).toLocaleString() : 0}–{(offset + rows.length).toLocaleString()} of {total.toLocaleString()}</span>
    {current > 1 && <Link aria-label="Previous page" href={"/data/publications"+link(current-1)}><ChevronLeft size={17}/></Link>}
    {current < last && <Link aria-label="Next page" href={"/data/publications"+link(current+1)}><ChevronRight size={17}/></Link>}
  </nav>;
  return <main className={"app-shell "+library.main} key={link(current)}>
    <div className={library.content}>
      <Link className={s.back} href="/data"><ArrowLeft size={16}/>Data Library</Link>
      <header className={library.header}>
        <div className={library.heading}><h1>AI Publications</h1><p>Spotlight and oral papers first</p></div>
      </header>
      <form className={s.filters} action="/data/publications">
        <label><Search size={17}/><input name="q" type="search" maxLength={200} aria-label="Search publications" placeholder="Search titles, authors or workshops" defaultValue={q}/></label>
        <select name="conference" aria-label="Conference" defaultValue={conference}>
          <option value="">All conferences</option>
          {conferences.map(c => <option value={c} key={c}>{venue(c)}</option>)}
        </select>
        <select name="filter" aria-label="Paper type" defaultValue={filter}>
          <option value="">All papers</option>
          {Object.entries(filters).map(([k,v]) => <option value={k} key={k}>{v}</option>)}
        </select>
        <button>Search</button>
        {(q || conference || filter) && <Link href="/data/publications">Clear</Link>}
      </form>
      {pager}
      <div className={s.list}>
        {rows.map(p => <Link prefetch={false} key={paperPath(p)} className={s.row} href={paperPath(p)+link(current)}>
          <span className={s.venue}>{venue(p.conference)} {p.year}</span>
          <div><h2>{p.title}</h2><p>{p.authors.join(", ")}</p>{p.workshop && <small>{p.workshop}</small>}</div>
          <span className={s[p.status] || s.status}>{p.status === "Spotlight" && <Star size={13}/>}
            {p.status}{p.status === "Spotlight" && p.presentation === "Oral" && " · Oral"}</span>
          <span className={s.file}>{p.pages ? <><FileText size={15}/>PDF</> : "Details only"}</span>
        </Link>)}
        {!total && <p className={library.empty}>No papers match these filters.</p>}
      </div>
      {rows.length > 8 && pager}
    </div>
  </main>;
}
