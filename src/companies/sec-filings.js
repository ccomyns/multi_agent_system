const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { setTimeout: sleep } = require("node:timers/promises");
const { Pool } = require("pg");

function filing({ id, receipt }, bucket) {
  const r = JSON.parse(receipt);
  const { ciks, form, filing_date } = r.metadata;
  if (id !== r.document_id || r.format !== "html" || !Array.isArray(ciks) || !ciks.length ||
      !ciks.every((n) => Number.isSafeInteger(n) && n > 0 && n < 1e10)) {
    throw Error("Invalid SEC receipt for " + id);
  }
  return {
    accession_number: id, form_type: form, filing_date, source_url: r.url,
    s3_bucket: bucket, s3_key: "data-cleaner/" + r.key, s3_version_id: r.version,
    sha256: r.sha256, size_bytes: r.size, ingested_at: r.ingested,
    ciks: [...new Set(ciks.map(String))],
  };
}

// One atomic statement. An unmatched CIK produces a NULL company_id and rejects
// the entire batch. Replaying a committed batch cannot duplicate files or links.
const insert = `
  WITH incoming AS (
    SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(
      accession_number text, form_type text, filing_date date, source_url text,
      s3_bucket text, s3_key text, s3_version_id text, sha256 text,
      size_bytes bigint, ingested_at timestamptz, ciks text[]
    )
  ), added AS (
    INSERT INTO public.sec_filings (
      accession_number, form_type, filing_date, source_url, s3_bucket, s3_key,
      s3_version_id, sha256, size_bytes, ingested_at
    )
    SELECT accession_number, form_type, filing_date, source_url, s3_bucket, s3_key,
           s3_version_id, sha256, size_bytes, ingested_at
    FROM incoming ON CONFLICT (accession_number) DO NOTHING
    RETURNING accession_number
  )
  INSERT INTO public.sec_filing_companies (company_id, accession_number)
  SELECT c.company_id, r.accession_number
  FROM incoming r CROSS JOIN LATERAL unnest(r.ciks) AS registrant(cik)
  LEFT JOIN public.companies c ON ltrim(c.cik, '0') = registrant.cik
  ON CONFLICT (company_id, accession_number) DO NOTHING`;

function synchronizer(ledger, db, bucket) {
  // The downloader finishes out of order and can retry older rows. Scan only
  // the covering index, then load receipts for unseen rows in bounded batches.
  const done = ledger.prepare("SELECT rowid FROM items WHERE state = 'done'");
  const receipts = ledger.prepare(
    "SELECT id, receipt FROM items NOT INDEXED WHERE state = 'done' AND rowid IN (SELECT value FROM json_each(?))",
  );
  const synced = new Set();
  return async function sync() {
    const pending = done.all().filter(({ rowid }) => !synced.has(rowid)).map(({ rowid }) => rowid);
    for (let i = 0; i < pending.length; i += 500) {
      const batch = pending.slice(i, i + 500);
      const rows = receipts.all(JSON.stringify(batch)).map((r) => filing(r, bucket));
      if (rows.length !== batch.length) throw Error("Transfer ledger changed during sync");
      await db.query(insert, [JSON.stringify(rows)]);
      for (const id of batch) synced.add(id);
    }
    return { processed: pending.length, total: synced.size };
  };
}

async function main(dir, watch) {
  const env = process.env;
  for (const key of ["SHARED_DATA_HOST", "SHARED_DATA_BUCKET", "POSTGRESQL_CA_BUNDLE_PATH", "SEC_FILING_INGEST_PASSWORD"]) {
    if (!env[key]) throw Error("Missing " + key);
  }
  const ledger = new DatabaseSync(join(dir, "transfer.sqlite"), { readOnly: true });
  ledger.exec("PRAGMA busy_timeout = 10000");
  const pool = new Pool({
    database: "shared_data", host: env.SHARED_DATA_HOST,
    user: "sec_filing_ingest", password: env.SEC_FILING_INGEST_PASSWORD,
    ssl: { ca: readFileSync(env.POSTGRESQL_CA_BUNDLE_PATH, "utf8"), rejectUnauthorized: true },
    max: 1, connectionTimeoutMillis: 12000, idleTimeoutMillis: 90000, statement_timeout: 30000,
  });
  pool.on("error", (err) => console.error(new Date().toISOString(), err.code));
  const sync = synchronizer(ledger, pool, env.SHARED_DATA_BUCKET);
  try {
    do {
      try {
        // Read terminal status before the last scan to include the last upload.
        const state = watch && JSON.parse(readFileSync(join(dir, "status.json"), "utf8")).state;
        const result = await sync();
        if (result.processed || !watch) console.log(new Date().toISOString(), result);
        if (!watch || ["COMPLETE", "REVIEW_REQUIRED", "STOPPED"].includes(state)) {
          console.log("Sync finished", state || "single pass", result.total);
          return;
        }
      } catch (err) {
        if (!watch) throw err;
        console.error(new Date().toISOString(), err.code, err.message);
      }
      await sleep(30000);
    } while (watch);
  } finally {
    ledger.close();
    await pool.end();
  }
}

if (require.main === module) {
  main(process.argv[2], process.argv[3] === "--watch").catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}

module.exports = { synchronizer };
