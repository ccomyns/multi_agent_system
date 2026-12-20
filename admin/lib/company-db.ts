import { readFileSync } from "node:fs";
import { Pool } from "pg";

let pool: Pool | undefined;

export function companyPool() {
  if (pool) return pool;
  const host = process.env.SHARED_DATA_HOST;
  const password = process.env.COMPANY_READER_PASSWORD;
  const caPath = process.env.POSTGRESQL_CA_BUNDLE_PATH;
  if (!host || !password || !caPath) {
    throw new Error("Company search is not configured.");
  }
  pool = new Pool({
    host,
    port: 5432,
    database: "shared_data",
    user: "company_reader",
    password,
    ssl: { ca: readFileSync(caPath, "utf8"), rejectUnauthorized: true },
    max: 4,
    idleTimeoutMillis: 120000,
    keepAlive: true,
    connectionTimeoutMillis: 10000,
    statement_timeout: 15000,
  });
  pool.on("error", (error) => console.error("Idle company connection failed", error.name));
  return pool;
}
