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

test("portfolio screening, search, linked profiles and reader isolation", async () => {
  const { importPortfolio } = require("./portfolio");
  const { profile } = require("../../admin/lib/company-search.ts");
  const db = new PGlite();
  try {
    const local = {
      query: (sql, params) => db.query(sql.replace("DATABASE shared_data", "DATABASE postgres"), params),
    };
    await bootstrap(
      local,
      [
        {
          company_id: "CIK1",
          name: "Listed Inc.",
          website: "https://www.listed.test",
          search_text: "Listed",
        },
      ],
      "x".repeat(40),
    );
    const companies = [
      { name: "Startup", status: "shut_down" },
      { name: "Listed" },
      { name: "Alias", website: "https://listed.test/about" },
      { name: "Unclear", status: "public_unverified" },
    ].map((c, i) => ({ company_id: "vcco_" + i, status: "active", ...c }));
    const firm = { investment_firm_id: "vc_firm_1", name: "Investor", firm_type: "venture_capital" };
    const investments = [...companies.map((c) => c.company_id), "CIK1"].map((company_id) => ({
      company_id,
      investment_firm_id: firm.investment_firm_id,
      company_kind: company_id === "CIK1" ? "public" : "private",
    }));
    await assert.rejects(
      importPortfolio(db, { companies: [{ company_id: "CIK1" }], firms: [], investments: [] }),
      /Public company ID/,
    );
    await importPortfolio(db, { companies, firms: [firm], investments });
    await db.query("SET ROLE company_reader");
    await assert.rejects(db.query("SELECT * FROM private_company_seed"), /permission denied/);
    const list = await search(db, { kind: "private" });
    assert.equal(list.total, 1);
    assert.equal(list.companies[0].status, "shut_down");
    assert.equal(await profile(db, "private", "vcco_1"), null);
    assert.equal((await profile(db, "private", "vcco_0")).related[0].name, "Investor");
    assert.equal((await profile(db, "firms", "vc_firm_1")).related.length, 2);
    const result = await search(db, { kind: "firms", q: "investor" });
    assert.equal(result.companies[0].private_count, 1);
    assert.equal(result.companies[0].public_count, 1);
  } finally {
    await db.close();
  }
});

test("alumni import preserves missing fields and restricts access to the People reader", async () => {
  const { importPeople } = require("./people");
  const db = new PGlite();
  try {
    const local = {
      query: (sql, params) => db.query(sql.replace("DATABASE shared_data", "DATABASE postgres"), params),
    };
    const description = "A long update. ".repeat(200);
    await db.query("CREATE ROLE company_reader");
    await importPeople(
      local,
      {
        uva: [
          { name: "Example", grad_year: null },
          { name: "Example", grad_year: 2010 },
        ],
        nccs: [{ name: "Another", description }],
      },
      "a".repeat(64),
    );
    await db.query("SET ROLE company_reader");
    await assert.rejects(db.query("SELECT * FROM people.nccs"), /permission denied/);
    await db.query("RESET ROLE");
    await db.query("SET ROLE people_reader");
    assert.equal((await db.query("SELECT description FROM people.nccs")).rows[0].description, description);
    const rows = (await db.query("SELECT grad_year, collected_on::text FROM people.uva_pkp ORDER BY id"))
      .rows;
    assert.deepEqual(
      rows.map((r) => r.grad_year),
      [null, 2010],
    );
    assert.ok(rows.every((r) => r.collected_on === "2024-08-01"));
    await assert.rejects(db.query("DELETE FROM people.uva_pkp"), /permission denied/);
  } finally {
    await db.close();
  }
});
