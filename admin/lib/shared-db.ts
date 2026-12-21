import { readFileSync } from "node:fs";
import { Pool } from "pg";

let companies: Pool | undefined;
let people: Pool | undefined;

export function companyPool() {
  return (companies ??= readerPool("company_reader", process.env.COMPANY_READER_PASSWORD));
}

export function peoplePool() {
  return (people ??= readerPool("people_reader", process.env.PEOPLE_READER_PASSWORD));
}

function readerPool(user: string, password: string | undefined) {
  const host = process.env.SHARED_DATA_HOST;
  const caPath = process.env.POSTGRESQL_CA_BUNDLE_PATH;
  if (!host || !password || !caPath) {
    throw new Error("Shared database is not configured.");
  }
  const pool = new Pool({
    host,
    port: 5432,
    database: "shared_data",
    user,
    password,
    ssl: { ca: readFileSync(caPath, "utf8"), rejectUnauthorized: true },
    max: 4,
    idleTimeoutMillis: 120000,
    keepAlive: true,
    connectionTimeoutMillis: 10000,
    statement_timeout: 15000,
  });
  pool.on("error", (error) => console.error("Idle database connection failed", error.name));
  return pool;
}

let publications: Pool | undefined;

export function publicationPool() {
  return (publications ??= readerPool("publication_reader", process.env.PUBLICATION_READER_PASSWORD));
}
