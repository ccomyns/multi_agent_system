import type { Pool } from "pg";
import fields from "./company-schema.json" with { type: "json" };

type Database = Pick<Pool, "query">;
const pageSize = 100;

export async function companyById(db: Database, id: string) {
  const { rows } = await db.query<Record<string, string | null>>(
    `SELECT ${Object.keys(fields)
      .map((c) => c + "::text AS " + c)
      .join(",")}
     FROM public.companies WHERE company_id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function search(db: Database, { q = "", page = 1 }: { q?: string; page?: number }) {
  if (typeof q !== "string" || q.length > 150 || !Number.isSafeInteger(page) || page < 1)
    throw Error("Invalid search");
  const query = q.trim();
  // Share filtered matches across the count and page. For an unfiltered list,
  // let PostgreSQL use separate index scans in the same round trip.
  const {
    rows: [result],
  } = await db.query(
    `WITH matches AS ${query ? "MATERIALIZED" : "NOT MATERIALIZED"} (
       SELECT company_id, name, primary_ticker, primary_exchange, sector, hq_city, hq_country
       FROM public.companies
       ${query ? "WHERE strpos(lower(search_text),lower($2)) > 0" : ""}
     ), counts AS (
       SELECT count(*)::integer AS total FROM matches
     ), pager AS (
       SELECT total, least($1::bigint, greatest(1, (total + ${pageSize - 1}) / ${pageSize}))::integer AS page FROM counts
     )
     SELECT total, page, (SELECT coalesce(json_agg(page_row), '[]') FROM (
       SELECT * FROM matches
       ORDER BY ${query ? "(lower(primary_ticker)=lower($2)) DESC NULLS LAST," : ""}
         primary_ticker ASC NULLS LAST, company_id
       LIMIT ${pageSize} OFFSET (pager.page - 1) * ${pageSize}
     ) page_row) AS companies FROM pager`,
    query ? [page, query] : [page],
  );
  return { ...result, pageSize };
}
