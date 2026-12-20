import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { search } from "@/lib/company-search";

let pool: Pool | undefined;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const q = (params.get("q") ?? "").trim();
  const page = Number(params.get("page") ?? "1");
  if (!Number.isSafeInteger(page) || page < 1 || q.length > 150 || q.includes("\0")) {
    return Response.json({ error: "Invalid company search." }, { status: 400 });
  }
  const host = process.env.SHARED_DATA_HOST;
  const password = process.env.COMPANY_READER_PASSWORD;
  const caPath = process.env.POSTGRESQL_CA_BUNDLE_PATH;
  if (!host || !password || !caPath) {
    return Response.json({ error: "Company search is not configured." }, { status: 503 });
  }
  try {
    if (!pool) {
      pool = new Pool({
        host,
        port: 5432,
        database: "shared_data",
        user: "company_reader",
        password,
        ssl: { ca: readFileSync(caPath, "utf8"), rejectUnauthorized: true },
        max: 4,
        connectionTimeoutMillis: 10000,
        statement_timeout: 15000,
      });
      pool.on("error", (error) => console.error("Idle company connection failed", error.name));
    }
    const data = await search(pool, { q, page });
    return Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Company search failed", error instanceof Error ? error.name : "Unknown error");
    return Response.json(
      { error: "Companies are unavailable. Check that the shared database import has finished." },
      { status: 503 },
    );
  }
}
