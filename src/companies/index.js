const { parse } = require("csv-parse/sync");
const fields = require("../../admin/lib/company-schema.json");
const columns = Object.keys(fields);

function records(csv) {
  const [header, ...rows] = parse(csv, { bom: true, skip_empty_lines: true });
  if (header.join(",") !== columns.join(",") || !rows.length) throw Error("Unexpected companies.csv schema");
  const ids = new Set();
  return rows.map((row) => {
    if (!row[0] || ids.has(row[0])) throw Error("Missing or duplicate company ID");
    ids.add(row[0]);
    const record = Object.fromEntries(columns.map((key, i) => [key, row[i] || null]));
    record.search_text = row.join("\n");
    return record;
  });
}

async function ingest(db, rows) {
  const names = [...columns, "search_text"];
  await db.query(`CREATE TABLE IF NOT EXISTS public.companies (
    ${columns.map((c) => c + " " + fields[c]).join(", ")}, search_text text NOT NULL)`);
  const sql = `INSERT INTO public.companies (${names.join(",")})
    SELECT ${names.join(",")} FROM jsonb_populate_recordset(NULL::public.companies, $1::jsonb)
    ON CONFLICT (company_id) DO UPDATE SET
    ${names
      .slice(1)
      .map((c) => c + "=excluded." + c)
      .join(",")}`;
  for (let i = 0; i < rows.length; i += 250) {
    await db.query(sql, [JSON.stringify(rows.slice(i, i + 250))]);
  }
  await db.query(
    "CREATE INDEX IF NOT EXISTS companies_market_cap ON public.companies (market_cap_usd DESC NULLS LAST, company_id)",
  );
}

async function bootstrap(db, rows, password) {
  if (!/^[A-Za-z0-9]{40}$/.test(password)) throw Error("Invalid reader configuration");
  await db.query("BEGIN");
  await ingest(db, rows);
  await db.query("REVOKE ALL ON DATABASE shared_data FROM PUBLIC");
  await db.query("REVOKE ALL ON SCHEMA public FROM PUBLIC");
  await db.query(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='company_reader')
      THEN CREATE ROLE company_reader LOGIN; END IF; END $$`);
  await db.query(`ALTER ROLE company_reader PASSWORD '${password}'`);
  await db.query("GRANT CONNECT ON DATABASE shared_data TO company_reader");
  await db.query("GRANT USAGE ON SCHEMA public TO company_reader");
  await db.query("GRANT SELECT ON public.companies TO company_reader");
  await db.query("COMMIT");
}

module.exports = { records, bootstrap };
