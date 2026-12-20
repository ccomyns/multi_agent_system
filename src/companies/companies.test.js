const { test } = require("node:test");
const assert = require("node:assert/strict");
const { PGlite } = require("@electric-sql/pglite");
const columns = Object.keys(require("../../admin/lib/company-schema.json"));
const { records, bootstrap } = require("./index.js");

const { search, companyById } = require("../../admin/lib/company-search.ts");

test("import, upsert, search and paginate using PostgreSQL", async () => {
  const sample = Array.from({ length: 101 }, (_, i) => ({
    company_id: String(i),
    name: "Company " + i,
    market_cap_usd: "9999",
  }));
  Object.assign(sample[0], {
    name: "Example Inc.",
    primary_ticker: "EXMP",
    cik: "0000320193",
    description: "Example description",
    us_based: "true",
    hq_city: "Cupertino",
    market_cap_usd: "16823940.358",
  });
  sample[1].primary_ticker = "AAA";
  sample[2].primary_ticker = "AAA";
  const rows = records(
    [columns.join(","), ...sample.map((row) => columns.map((key) => row[key]).join(","))].join("\n"),
  );
  const db = new PGlite();
  try {
    const local = {
      query: (sql, params) => db.query(sql.replace("DATABASE shared_data", "DATABASE postgres"), params),
    };
    await bootstrap(local, rows, "x".repeat(40));
    await bootstrap(local, rows.slice(0, 2), "x".repeat(40));
    await db.query("SET ROLE company_reader");
    await assert.rejects(db.query("DELETE FROM public.companies"), /permission denied/);
    const first = await search(db, {});
    assert.equal(first.total, rows.length);
    assert.deepEqual(
      first.companies.slice(0, 3).map((c) => c.company_id),
      ["1", "2", "0"],
    );
    assert.equal(first.companies.length, 100);
    assert.equal(Object.keys(first.companies[0]).length, 7);
    assert.equal((await search(db, { page: 200 })).page, 2);
    assert.equal((await search(db, { page: 2 })).companies.length, 1);
    const match = (await search(db, { q: "exmp" })).companies[0];
    const example = await companyById(db, match.company_id);
    assert.equal(Object.keys(example).length, 53);
    assert.equal(await companyById(db, "missing"), null);
    assert.equal(example.cik, "0000320193");
    assert.equal(example.name, "Example Inc.");
    assert.equal(example.us_based, "true");
    assert.equal(example.description, rows[0].description);
    assert.equal((await search(db, { q: "' OR 1=1 --" })).total, 0);
    assert.ok((await search(db, { q: "Cupertino" })).total > 0);
    assert.ok((await search(db, { q: "16823940.358" })).total > 0);
  } finally {
    await db.close();
  }
});
