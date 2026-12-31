// Start the local pilot independently of Next.js hot reloads.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
process.umask(0o077);
const envFile = "admin/.env.local";
const python = ".venv/bin/python";
const external = process.argv.includes("--openrouter");
const url = "http://127.0.0.1:8675";
if (!existsSync(python) || !existsSync("tmp/sec-ingest/processing-report.json")) {
  throw Error("Install cleaner/requirements-local.txt in .venv and prepare the 100-filing sample first.");
}
const env = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
if ((env.CLEANER_URL || env.CLEANER_TOKEN) && env.CLEANER_URL !== url) {
  throw Error("A different cleaner is configured. Keep its URL and token together.");
}
const token = env.CLEANER_TOKEN || randomBytes(32).toString("hex");
const headers = { authorization: "Bearer " + token, "content-type": "application/json" };
async function ready() {
  const response = await fetch(url + "/tools/sources", {
    method: "POST", redirect: "error", headers, body: "{}", signal: AbortSignal.timeout(1500),
  }).catch(() => null);
  if (!response) return false;
  if (!response.ok) throw Error("Local cleaner rejected the configured credentials.");
  const catalog = await response.json();
  if (Boolean(catalog.external_inference) !== external) {
    throw Error("The SEC broker is already running in another mode. Stop it when idle before switching.");
  }
  if (!catalog.enabled || !catalog.local ||
      !catalog.sources.some(item => item.name === "raw/sec-pilot" && item.documents === 100)) {
    throw Error("Expected the local SEC pilot on port 8675.");
  }
  return true;
}

if (!await ready()) {
  const log = openSync("tmp/sec-test.log", "a");
  const child = spawn(python, ["-m", "cleaner.sec_test"], {
    detached: true, stdio: ["ignore", log, log],
    env: { CLEANER_OPENROUTER: external ? "1" : "0", CLEANER_TOKEN: token, HOME: process.env.HOME, PATH: process.env.PATH, LANG: process.env.LANG },
  });
  child.unref();
  writeFileSync("tmp/sec-test.pid", String(child.pid));
  for (let i = 0; i < 60 && child.exitCode === null; i++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    if (await ready()) break;
  }
  if (!await ready()) throw Error("SEC Test failed to start. See tmp/sec-test.log.");
}
if (!env.CLEANER_TOKEN) {
  appendFileSync(envFile, `\nCLEANER_URL=${url}\nCLEANER_TOKEN=${token}\n`);
}
console.log(external ? "SEC Test ready with paid Mistral Nemo Flex." : "SEC Test ready with local rules.");
