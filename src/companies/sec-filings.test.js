const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const { PGlite } = require("@electric-sql/pglite");
const { synchronizer } = require("./sec-filings");
const { companyFilings } = require("../../admin/lib/company-search.ts");

test("SEC receipts, joint filings, late uploads, replay and reader permissions", async () => {
  const db = new PGlite();
  const ledger = new DatabaseSync(":memory:");
  try {
    await db.exec(`
      CREATE ROLE company_reader;
      CREATE TABLE public.companies (company_id text PRIMARY KEY, cik text);
      INSERT INTO public.companies VALUES ('acme','0000012345'), ('beta','67890');
    `);
    await db.exec(readFileSync(__dirname + "/sec-filings.sql", "utf8")
      .replace("DATABASE shared_data", "DATABASE postgres"));
    await db.exec("SET ROLE sec_filing_ingest");
    await assert.rejects(db.query("DELETE FROM public.sec_filings"), /permission denied/);
    ledger.exec("CREATE TABLE items (id TEXT PRIMARY KEY, state TEXT, receipt TEXT)");
    function add(n, state, ciks) {
      const id = "0000012345-26-00000" + n;
      ledger.prepare("INSERT INTO items VALUES (?,?,?)").run(id, state, JSON.stringify({
        document_id: id, format: "html", version: "v1", size: 500,
        url: "https://www.sec.gov/Archives/edgar/data/12345/report.htm",
        sha256: "a".repeat(64), ingested: "2026-05-20T15:23:11Z",
        metadata: { ciks, form: "8-K", filing_date: "2026-05-2" + n },
        key: "raw/sec-filings/8-K/2026/" + id + ".html",
      }));
    }
    add(1, "waiting", [12345]);
    add(2, "done", [12345, 67890, 67890]);
    add(3, "failed", [12345]);
    const start = () => synchronizer(ledger, db, "test-bucket");
    const sync = start();
    assert.deepEqual(await sync(), { processed: 1, total: 1 });
    assert.equal((await db.query("SELECT * FROM public.sec_filing_companies")).rows.length, 2);
    ledger.exec("UPDATE items SET state='done' WHERE state='waiting'");
    assert.deepEqual(await sync(), { processed: 1, total: 2 });
    assert.equal((await sync()).processed, 0);
    await start()();
    add(4, "done", [12345, 99999]);
    await assert.rejects(sync(), /not-null constraint/);
    await db.exec("RESET ROLE; SET ROLE company_reader");
    await assert.rejects(db.query("DELETE FROM public.sec_filings"), /permission denied/);
    assert.equal((await db.query("SELECT * FROM public.sec_filings")).rows.length, 2);
    const result = await db.query("SELECT * FROM public.company_sec_filings ORDER BY company_id, filing_date");
    assert.deepEqual(result.rows.map((r) => r.company_id), ["acme", "acme", "beta"]);
    const filings = await companyFilings(db, "acme");
    assert.deepEqual(filings.map((row) => row.filing_date), ["2026-05-22", "2026-05-21"]);
    assert.equal((await companyFilings(db, "beta"))[0].s3_path, filings[0].s3_path);
    assert.deepEqual(await companyFilings(db, "missing"), []);
    assert.equal(result.rows[0].s3_path, "s3://test-bucket/data-cleaner/raw/sec-filings/8-K/2026/0000012345-26-000001.html");
  } finally {
    ledger.close();
    await db.close();
  }
});
