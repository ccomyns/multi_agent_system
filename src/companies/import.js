const { Client } = require("pg");
const { readFileSync, writeFileSync, renameSync } = require("node:fs");
const { records, bootstrap } = require("./index.js");

async function main() {
  const file = readFileSync("../../companies.csv");
  const rows = records(file);
  const path = "../../admin/.env.local";
  const env = readFileSync(path, "utf8");
  const { POSTGRESQL_CA_BUNDLE_PATH: caPath } = require("node:util").parseEnv(env);
  const { SHARED_DATA_HOST: host, COMPANY_READER_PASSWORD: password } = process.env;
  if (!caPath || !host || !password || !process.env.SHARED_ADMIN_PASSWORD) throw Error("Missing configuration");
  const db = new Client({
    host,
    port: 5432,
    user: "sharedadmin",
    database: "shared_data",
    password: process.env.SHARED_ADMIN_PASSWORD,
    ssl: { ca: readFileSync(caPath, "utf8"), rejectUnauthorized: true },
    connectionTimeoutMillis: 15000,
    statement_timeout: 30000,
  });
  await db.connect();
  try {
    await bootstrap(db, rows, password);
  } finally {
    await db.end();
  }
  const other = env.replace(/^(SHARED_DATA_HOST|COMPANY_READER_PASSWORD)=.*\n?/gm, "").trimEnd();
  const temp = path + "." + process.pid + ".tmp";
  writeFileSync(temp, `${other}\nSHARED_DATA_HOST=${host}\nCOMPANY_READER_PASSWORD=${password}\n`, {
    mode: 0o600, flag: "wx",
  });
  renameSync(temp, path);
  console.log(`Imported ${rows.length} companies`);
}
main().catch((error) => {
  console.error("Companies import failed", error.code || error.name);
  process.exitCode = 1;
});
