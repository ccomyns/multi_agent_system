const { Client } = require("pg");
const { readFileSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");

async function importPeople(db, { uva, nccs }, password) {
  if (!/^[a-f0-9]{64}$/.test(password)) throw Error("Invalid People reader configuration");
  await db.query("BEGIN");
  try {
    await db.query("CREATE SCHEMA people");
    await db.query("REVOKE ALL ON SCHEMA people FROM PUBLIC");
    await db.query(`CREATE TABLE people.uva_pkp (
      id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name text NOT NULL, grad_year smallint, collected_on date NOT NULL,
      company_name text, business_title text)`);
    await db.query(`CREATE TABLE people.nccs (
      id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name text NOT NULL, description text NOT NULL)`);
    await db.query(
      `INSERT INTO people.uva_pkp (name,grad_year,collected_on,company_name,business_title)
      SELECT name,grad_year,DATE '2024-08-01',company_name,business_title
      FROM jsonb_populate_recordset(NULL::people.uva_pkp,$1)`,
      [JSON.stringify(uva)],
    );
    await db.query(
      `INSERT INTO people.nccs (name,description)
      SELECT name,description FROM jsonb_populate_recordset(NULL::people.nccs,$1)`,
      [JSON.stringify(nccs)],
    );
    await db.query(`CREATE ROLE people_reader LOGIN PASSWORD '${password}'`);
    await db.query("GRANT CONNECT ON DATABASE shared_data TO people_reader");
    await db.query("GRANT USAGE ON SCHEMA people TO people_reader");
    await db.query("GRANT SELECT ON people.uva_pkp, people.nccs TO people_reader");
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

async function main() {
  const seed = JSON.parse(execFileSync("python3", [join(__dirname, "read_people.py"), process.argv[2]]));
  const {
    SHARED_DATA_HOST: host,
    SHARED_ADMIN_PASSWORD: password,
    POSTGRESQL_CA_BUNDLE_PATH: ca,
    PEOPLE_READER_PASSWORD: reader,
  } = process.env;
  if (!host || !password || !ca) throw Error("Missing RDS configuration");
  const db = new Client({
    host,
    user: "sharedadmin",
    database: "shared_data",
    password,
    ssl: { ca: readFileSync(ca, "utf8"), rejectUnauthorized: true },
    connectionTimeoutMillis: 15000,
  });
  await db.connect();
  try {
    await importPeople(db, seed, reader);
    console.log("Imported", seed.uva.length, "UVA PKP and", seed.nccs.length, "NCCS records");
  } finally {
    await db.end();
  }
}
if (require.main === module)
  main().catch((error) => {
    console.error("People import failed", error.code || error.message);
    process.exitCode = 1;
  });
module.exports = { importPeople };
