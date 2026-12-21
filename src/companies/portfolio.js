const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { createHash } = require("node:crypto");
const { parse } = require("csv-parse/sync");
const { Client } = require("pg");

function loadSeed(directory) {
  const manifest = JSON.parse(readFileSync(join(directory, "manifest.json")));
  function read(file) {
    const bytes = readFileSync(join(directory, file));
    if (createHash("sha256").update(bytes).digest("hex") !== manifest[file].sha256)
      throw Error("Checksum mismatch for " + file);
    const rows = parse(bytes, { columns: true, cast: (value) => value || null });
    if (rows.length !== manifest[file].rows) throw Error("Unexpected row count for " + file);
    return rows;
  }
  return {
    companies: read("private_companies.csv"),
    firms: read("investment_firms.csv"),
    investments: read("investments.csv"),
  };
}

function domain(site) {
  if (!site) return;
  return URL.parse(site.includes("://") ? site : "https://" + site)?.hostname.replace(/^www\./, "");
}

function nameKey(name) {
  return name
    ?.toLowerCase()
    .replace(/\b(incorporated|inc|corp|corporation|ltd|limited|plc|llc|co|holdings)\b/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

// Flag uncertain identities for review. Never merge entities or redirect investments by name.
function screen(companies, listed) {
  const ids = new Set(listed.map((c) => c.company_id));
  const sites = new Set(listed.map((c) => domain(c.website)).filter(Boolean));
  const names = new Set(listed.flatMap((c) => [nameKey(c.name), nameKey(c.sec_name)]).filter(Boolean));
  for (const c of companies) {
    if (ids.has(c.company_id)) throw Error("Public company ID in private seed");
    const aliases = [c.name, ...(c.other_names?.split(" | ") ?? [])];
    c.review_reason =
      c.status === "public_unverified"
        ? c.status
        : sites.has(domain(c.website))
          ? "shared_domain"
          : aliases.some((name) => names.has(nameKey(name)))
            ? "similar_name"
            : null;
  }
}

async function importPortfolio(db, { companies, firms, investments }) {
  await db.query("BEGIN");
  try {
    await db.query("LOCK TABLE public.companies IN SHARE MODE");
    const listed = await db.query("SELECT company_id, name, sec_name, website FROM public.companies");
    screen(companies, listed.rows);
    await db.query(`CREATE TABLE public.private_company_seed (
      company_id text PRIMARY KEY CHECK (company_id LIKE 'vcco%'), name text NOT NULL,
      website text, status text NOT NULL, status_confidence text, status_source text,
      status_evidence text, acquirer text, vc_count integer, vc_firms text, description text,
      first_investment_year integer, latest_investment_year integer, other_names text,
      match_basis text, possible_duplicate boolean, review_reason text)`);
    await db.query(`CREATE TABLE public.investment_firms (
      investment_firm_id text PRIMARY KEY, name text NOT NULL, firm_type text NOT NULL,
      website text, description text)`);
    await db.query(`CREATE TABLE public.investments (
      investment_firm_id text REFERENCES public.investment_firms,
      company_id text NOT NULL, company_kind text NOT NULL CHECK (company_kind IN ('public','private')),
      investment_years text, matched_by_name_only boolean,
      public_id text GENERATED ALWAYS AS (CASE WHEN company_kind='public' THEN company_id END) STORED REFERENCES public.companies,
      private_id text GENERATED ALWAYS AS (CASE WHEN company_kind='private' THEN company_id END) STORED REFERENCES public.private_company_seed,
      PRIMARY KEY (investment_firm_id, company_id))`);
    async function insert(table, rows, columns) {
      for (let i = 0; i < rows.length; i += 3000) {
        await db.query(
          `INSERT INTO public.${table} (${columns})
          SELECT ${columns} FROM jsonb_populate_recordset(NULL::public.${table}, $1)`,
          [JSON.stringify(rows.slice(i, i + 3000))],
        );
      }
    }
    await insert(
      "private_company_seed",
      companies,
      "company_id,name,website,status,status_confidence,status_source,status_evidence,acquirer,vc_count,vc_firms,description,first_investment_year,latest_investment_year,other_names,match_basis,possible_duplicate,review_reason",
    );
    await insert("investment_firms", firms, "investment_firm_id,name,firm_type,website,description");
    await insert(
      "investments",
      investments,
      "investment_firm_id,company_id,company_kind,investment_years,matched_by_name_only",
    );
    await db.query("CREATE INDEX investments_company ON public.investments(company_id)");
    await db.query(
      "CREATE INDEX private_names ON public.private_company_seed(lower(name), company_id) WHERE review_reason IS NULL",
    );
    await db.query(`CREATE VIEW public.private_companies AS
      SELECT s.* FROM public.private_company_seed s WHERE review_reason IS NULL
      AND NOT EXISTS (SELECT FROM public.companies p WHERE p.company_id = s.company_id)`);
    await db.query(`CREATE VIEW public.firm_portfolio AS
      SELECT i.investment_firm_id, i.company_id, i.company_kind, i.investment_years, i.matched_by_name_only,
        coalesce(p.name, v.name) AS name
      FROM public.investments i LEFT JOIN public.companies p ON i.public_id=p.company_id
      LEFT JOIN public.private_companies v ON i.private_id=v.company_id
      WHERE p.company_id IS NOT NULL OR v.company_id IS NOT NULL`);
    await db.query(
      "GRANT SELECT ON public.private_companies, public.investment_firms, public.firm_portfolio TO company_reader",
    );
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

async function main() {
  const seed = loadSeed(process.argv[2]);
  const {
    SHARED_DATA_HOST: host,
    SHARED_ADMIN_PASSWORD: password,
    POSTGRESQL_CA_BUNDLE_PATH: ca,
  } = process.env;
  if (!host || !password || !ca) throw Error("Missing database configuration");
  const db = new Client({
    host,
    password,
    user: "sharedadmin",
    database: "shared_data",
    ssl: { ca: readFileSync(ca, "utf8"), rejectUnauthorized: true },
    connectionTimeoutMillis: 15000,
    statement_timeout: 30000,
  });
  await db.connect();
  try {
    await importPortfolio(db, seed);
    console.table(
      (
        await db.query(
          "SELECT review_reason,count(*) FROM public.private_company_seed GROUP BY review_reason",
        )
      ).rows,
    );
  } finally {
    await db.end();
  }
}

if (require.main === module)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
module.exports = { importPortfolio, loadSeed, screen };
