import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function load(file, imports = {}) {
  const source = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, {
    exports, require: name => imports[name], Response, URL, console,
    process: { env: { JOBS_TABLE_NAME: "jobs" } },
  });
  return exports;
}

const jobs = load("../lib/jobs.ts");
const library = load("../lib/website-library.ts", { "./jobs": jobs });
const example = {
  job_id: "job_1234_1234abcd", status: "completed", type_of_job: "software_builder",
  published_website: {
    provider: "vercel", url: "https://sample.vercel.app", project_id: "prj_one",
    project_name: "sample-site-12abcdef", deployment_id: "deployment", commit_sha: "abc",
    branch: "main", published_at: "2026-09-22T22:40:22Z",
  },
};

test("the library handles all pages and keeps the newest deployment of each project", async () => {
  const latest = { ...example, job_id: "job_1234_11111111", published_website: {
    ...example.published_website, url: "https://new.vercel.app", published_at: "2026-10-10T01:02:03Z",
  } };
  const other = { ...example, job_id: "job_1234_22222222", published_website: {
    ...example.published_website, project_id: "prj_two",
  } };
  const route = load("../app/api/library/route.ts", {
    "@aws-sdk/client-dynamodb": { DynamoDBClient: class {} },
    "@aws-sdk/lib-dynamodb": {
      DynamoDBDocumentClient: { from: () => ({ destroy() {} }) },
      async *paginateScan() {
        yield { Items: [latest] };
        yield { Items: [] };
        yield { Items: [example, other] };
      },
    },
    "@/lib/aws": { awsClientOptions: () => ({}) },
    "@/lib/website-library": library,
  });
  const { websites } = await (await route.GET()).json();
  assert.deepEqual(websites.map(site => site.jobId), [latest.job_id, other.job_id]);
  assert.equal(websites[0].title, "Sample Site");
  assert.equal(websites[0].url, latest.published_website.url);
});

test("only valid, published, completed software projects appear", () => {
  const sites = new Map();
  for (const override of [
    { status: "failed" }, { status: "running" }, { type_of_job: "other" }, { job_id: "../" },
    { published_website: null },
    { published_website: { ...example.published_website, url: "javascript:alert(1)" } },
    { published_website: { ...example.published_website, published_at: "invalid" } },
  ]) library.addPublication(sites, { ...example, ...override });
  assert.equal(sites.size, 0);
  library.addPublication(sites, example);
  assert.equal(sites.size, 1);
});
