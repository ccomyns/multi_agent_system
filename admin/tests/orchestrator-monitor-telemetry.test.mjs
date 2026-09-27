import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function load(file, stubs = {}) {
  const source = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, {
    exports, require: (name) => { assert.ok(name in stubs, name); return stubs[name]; },
    Response, console, process: { env: {
      JOBS_TABLE_NAME: "jobs", STATE_TABLE_NAME: "state", AGENT_WORKSPACE_BUCKET_NAME: "workspace",
    } },
  });
  return exports;
}

const telemetry = load("../lib/agent-telemetry.ts");
const snapshot = {
  schema_version: 1,
  codex_started_at: "2026-09-22T22:40:22Z",
  codex_finished_at: "2026-09-23T15:20:43Z",
  usage: { total_tokens: 524907381 },
};

async function overview(status, latest = snapshot) {
  const commands = {};
  for (const name of ["GetCommand", "QueryCommand", "GetObjectCommand", "DescribeInstancesCommand"]) {
    commands[name] = class { constructor(input) { this.input = input; this.name = name; } };
  }
  class Client {
    destroy() {}
    async send(command) {
      if (command.name === "GetCommand") return { Item: {
        job_id: "job_abc1_1234abcd", original_task: "Build a website",
        type_of_job: "software_builder", status, created_at: snapshot.codex_started_at,
        orchestrator_instance_id: "i-parent",
      } };
      if (command.name === "QueryCommand") return { Items: [] };
      if (command.name === "GetObjectCommand") {
        assert.equal(command.input.Bucket, "workspace");
        if (command.input.Key.endsWith("/status/failed.json")) {
          return { Body: { transformToString: async () => JSON.stringify({ error: "Subagent collection failed" }) } };
        }
        assert.equal(command.input.Key, "jobs/job_abc1_1234abcd/orchestrator/telemetry/latest.json");
        if (!latest) throw Object.assign(new Error("Missing"), { name: "NoSuchKey" });
        return { Body: { transformToString: async () => JSON.stringify(latest) } };
      }
      throw new Error(`Unexpected call: ${command.name}`);
    }
  }
  const route = load("../app/api/jobs/[jobId]/monitor/route.ts", {
    "@aws-sdk/client-dynamodb": { DynamoDBClient: Client },
    "@aws-sdk/client-ec2": { EC2Client: Client, ...commands },
    "@aws-sdk/client-s3": { S3Client: Client, ...commands },
    "@aws-sdk/lib-dynamodb": { DynamoDBDocumentClient: { from: () => new Client() }, ...commands },
    "next/server": { NextResponse: { json: (data, init) => new Response(JSON.stringify(data), init) } },
    "@/lib/aws": { awsClientOptions: () => ({}) },
    "@/lib/jobs": load("../lib/jobs.ts"),
    "@/lib/agent-telemetry": telemetry,
  });
  const result = await route.GET(new Request("http://localhost/monitor"), {
    params: Promise.resolve({ jobId: "job_abc1_1234abcd" }),
  });
  assert.equal(result.status, 200);
  return result.json();
}

for (const status of ["completed", "failed"]) {
  test(`${status} software overview reads S3 totals without DynamoDB summary fields`, async () => {
    const result = await overview(status);
    assert.equal(result.orchestratorRuntimeSeconds, 60021);
    assert.equal(result.orchestratorTotalTokens, 524907381);
  });
}

test("missing telemetry remains unavailable", async () => {
  const result = await overview("completed", null);
  assert.equal(result.orchestratorRuntimeSeconds, null);
  assert.equal(result.orchestratorTotalTokens, null);
});

test("runtime advances only for active runs with no recorded finish", () => {
  const summary = telemetry.parseTelemetrySummary({ ...snapshot, codex_finished_at: null });
  assert.equal(telemetry.telemetryRuntimeSeconds(summary, false, Date.parse(snapshot.codex_started_at) + 120000), 120);
  assert.equal(telemetry.telemetryRuntimeSeconds(summary, true), null);
});
