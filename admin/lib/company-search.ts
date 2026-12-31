import type { Directory } from "./directories";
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

const sources = {
  public: {
    select: "company_id, name, primary_ticker, primary_exchange, sector, hq_city, hq_country",
    from: "public.companies",
    search: "search_text",
    order: "primary_ticker ASC NULLS LAST",
  },
  private: {
    select: "company_id, name, website, status, vc_count, latest_investment_year",
    from: "public.private_companies",
    search: "concat_ws(' ',name,other_names,website,vc_firms,description,status)",
    order: "lower(name)",
  },
  firms: {
    select:
      "investment_firm_id AS company_id, name, website, firm_type, coalesce(private_count,0) AS private_count, coalesce(public_count,0) AS public_count",
    from: `public.investment_firms LEFT JOIN (
      SELECT investment_firm_id, count(*) FILTER (WHERE company_kind='private') AS private_count,
        count(*) FILTER (WHERE company_kind='public') AS public_count
      FROM public.firm_portfolio GROUP BY investment_firm_id
    ) counts USING (investment_firm_id)`,
    search: "concat_ws(' ',name,website,description,firm_type)",
    order: "lower(name)",
  },
};

export async function search(
  db: Database,
  { q = "", page = 1, kind = "public" }: { q?: string; page?: number; kind?: Directory },
) {
  if (typeof q !== "string" || q.length > 150 || !Number.isSafeInteger(page) || page < 1)
    throw Error("Invalid search");
  const query = q.trim();
  const source = sources[kind];
  // Share filtered matches across the count and page. For an unfiltered list,
  // let PostgreSQL use separate index scans in the same round trip.
  const {
    rows: [result],
  } = await db.query(
    `WITH matches AS ${query ? "MATERIALIZED" : "NOT MATERIALIZED"} (
       SELECT ${source.select} FROM ${source.from}
       ${query ? `WHERE strpos(lower(${source.search}),lower($2)) > 0` : ""}
     ), counts AS (
       SELECT count(*)::integer AS total FROM matches
     ), pager AS (
       SELECT total, least($1::bigint, greatest(1, (total + ${pageSize - 1}) / ${pageSize}))::integer AS page FROM counts
     )
     SELECT total, page, (SELECT coalesce(json_agg(page_row), '[]') FROM (
       SELECT * FROM matches
       ORDER BY ${query && kind === "public" ? "(lower(primary_ticker)=lower($2)) DESC NULLS LAST," : ""}
         ${source.order}, company_id
       LIMIT ${pageSize} OFFSET (pager.page - 1) * ${pageSize}
     ) page_row) AS companies FROM pager`,
    query ? [page, query] : [page],
  );
  return { ...result, pageSize };
}

export async function profile(db: Database, kind: Directory, id: string) {
  const company =
    kind === "public"
      ? await companyById(db, id)
      : (
          await db.query<Record<string, string | null>>(
            kind === "private"
              ? "SELECT * FROM public.private_companies WHERE company_id=$1"
              : "SELECT * FROM public.investment_firms WHERE investment_firm_id=$1",
            [id],
          )
        ).rows[0];
  if (!company) return null;
  const related = await db.query<{
    id: string;
    name: string;
    kind: Directory;
    years: string | null;
    tentative: boolean;
  }>(
    kind === "firms"
      ? `SELECT company_id AS id, name, company_kind AS kind, investment_years AS years, matched_by_name_only AS tentative
      FROM public.firm_portfolio WHERE investment_firm_id=$1 ORDER BY lower(name), company_id`
      : `SELECT investment_firm_id AS id, f.name, 'firms' AS kind, investment_years AS years, matched_by_name_only AS tentative
      FROM public.firm_portfolio JOIN public.investment_firms f USING (investment_firm_id)
      WHERE company_id=$1 ORDER BY lower(f.name), investment_firm_id`,
    [id],
  );
  return { company, related: related.rows };
}

export type CompanyFiling = {
  accession_number: string;
  form_type: string;
  filing_date: string;
  source_url: string;
  s3_path: string;
};

export async function companyFilings(db: Database, companyId: string) {
  const { rows } = await db.query<CompanyFiling>(
    `SELECT accession_number, form_type, filing_date::text, source_url, s3_path
     FROM public.company_sec_filings AS f
     WHERE company_id = $1
     ORDER BY f.filing_date DESC, accession_number DESC`,
    [companyId],
  );
  return rows;
}
