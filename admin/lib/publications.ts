import { publicationPool } from "./shared-db";

export const conferences = ["ACL", "COLM", "EMNLP", "ICLR", "ICML", "NEURIPS"];
export const venue = (name: string) => name === "NEURIPS" ? "NeurIPS" : name;
export const pageSize = 100;
export type PaperId = { conference: string; year: string; id: string };
export type Paper = {
  conference: string; year: number; publication_id: string; title: string; authors: string[];
  status: string; presentation: string | null; workshop: string | null; pages: number | null;
};
export type Detail = Paper & {
  abstract: string | null; s3_key: string | null; s3_bucket: string;
  source_url: string; pdf_evidence: string | null;
};

export function paperPath(p: Pick<Paper, "conference" | "year" | "publication_id">) {
  return `/data/publications/${p.conference}/${p.year}/${encodeURIComponent(p.publication_id)}`;
}

export async function paper({conference, year, id}: PaperId) {
  if (!conferences.includes(conference) || !/^\d{4}$/.test(year) || !/^[\w.-]+$/.test(id)) return;
  const { rows } = await publicationPool().query<Detail>(
    "SELECT * FROM public.ai_conference_publications WHERE conference=$1 AND year=$2 AND publication_id=$3",
    [conference, year, id],
  );
  return rows[0];
}

export async function related(p: Paper) {
  const {rows} = await publicationPool().query<Pick<Paper, "conference" | "year" | "publication_id" | "workshop">>(
    `SELECT related_conference AS conference, year, related_publication_id AS publication_id, related_workshop AS workshop
     FROM public.ai_conference_related_versions WHERE conference=$1 AND year=$2 AND publication_id=$3`,
    [p.conference, p.year, p.publication_id]);
  return rows;
}

export async function listPapers(q: string, conference: string, filter: string, page: number) {
  const where = [conference ? "conference=$1" : "true"];
  const values = conference ? [conference] : [];
  if (q) {
    values.push(q);
    where.push(`strpos(lower(title || ' ' || array_to_string(authors, ', ') || ' ' || coalesce(workshop,'')), lower($${values.length})) > 0`);
  }
  if (filter === "pdf") where.push("s3_key IS NOT NULL");
  if (filter === "featured") where.push("(status IN ('Spotlight','Oral') OR presentation='Oral')");
  if (filter === "workshops") where.push("workshop IS NOT NULL");
  const from = "FROM public.ai_conference_publications WHERE " + where.join(" AND ");
  const db = publicationPool();
  const {rows: [count]} = await db.query<{total:number}>(`SELECT count(*)::int AS total ${from}`, values);
  const last = Math.max(1, Math.ceil(count.total / pageSize));
  const current = Math.min(last, page);
  const {rows} = await db.query<Paper>(
    `SELECT conference,year,publication_id,title,authors,status,presentation,workshop,pages
     ${from}
     ORDER BY CASE WHEN status='Spotlight' THEN 0
                   WHEN status='Oral' OR presentation='Oral' THEN 1 ELSE 2 END,
              workshop IS NOT NULL, s3_key IS NULL, lower(title), conference, year DESC, publication_id
     LIMIT ${pageSize} OFFSET $${values.length + 1}`, [...values, (current - 1) * pageSize]);
  return {rows, current, last, total: count.total};
}
