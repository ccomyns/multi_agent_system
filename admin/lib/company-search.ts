import type { Pool } from "pg";
import fields from "./company-schema.json" with { type: "json" };

const columns = Object.keys(fields);
const pageSize = 100;

export async function search(db: Pick<Pool, "query">, { q = "", page = 1 }: { q?: string; page?: number }) {
  if (typeof q !== "string" || q.length > 150 || !Number.isSafeInteger(page) || page < 1)
    throw Error("Invalid search");
  const query = q.trim();
  const where = query ? "WHERE strpos(lower(search_text),lower($1)) > 0" : "";
  const {
    rows: [count],
  } = await db.query(
    "SELECT count(*)::integer AS total FROM public.companies " + where,
    query ? [query] : [],
  );
  const total = count.total;
  const current = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
  const { rows } = await db.query(
    `SELECT ${columns.map((c) => c + "::text AS " + c).join(",")}
    FROM public.companies ${where}
    ORDER BY ${query ? "(lower(primary_ticker)=lower($1)) DESC NULLS LAST, " : ""}
      companies.market_cap_usd DESC NULLS LAST, companies.company_id
    LIMIT ${pageSize} OFFSET $${query ? 2 : 1}`,
    [...(query ? [query] : []), (current - 1) * pageSize],
  );
  return { companies: rows, page: current, total, pageSize };
}
