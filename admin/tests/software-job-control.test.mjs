import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { test } from "node:test";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Execute the actual route against in-memory AWS clients. No credentials,
// network requests, instances, or deployed jobs are used by these tests.
function harness(status = "running", type = "software_builder", completeDuringEnd = false) {
  let item = {
    pk: "JOB#job_abc1_1234abcd", job_id: "job_abc1_1234abcd",
    original_task: "Build a dashboard", type_of_job: type, status,
    created_at: "2026-01-01T00:00:00Z", orchestrator_instance_id: "i-test",
  };
  const calls = [];
  const commands = {};
  for (const name of ["GetCommand", "ScanCommand", "TransactWriteCommand", "UpdateCommand",
    "RunInstancesCommand", "TerminateInstancesCommand", "ListObjectsV2Command", "PutObjectCommand"]) {
    commands[name] = class { constructor(input) { this.input = input; this.name = name; } };
  }
  class Client {
    destroy() {}
    async send(command) {
      calls.push(command);
      const input = command.input;
      switch (command.name) {
        case "ScanCommand": return { Items: [item, { ...item, type_of_job: "data_mining" }, { ...item, type_of_job: undefined }] };
        case "GetCommand": return { Item: { ...item } };
        case "TransactWriteCommand": {
          const job = input.TransactItems.find((entry) => entry.Put?.Item.original_task)?.Put.Item;
          if (job) item = { ...job };
          const terminal = input.TransactItems.find((entry) => entry.Update)?.Update;
          if (terminal) item.status = terminal.ExpressionAttributeValues[":status"];
          return {};
        }
        case "UpdateCommand": {
          assert.match(input.ConditionExpression, /status|attribute_exists/);
          if (input.UpdateExpression.includes("end_requested_at")) {
            assert.match(input.ConditionExpression, /type_of_job = :software/);
            if (completeDuringEnd) {
              item.status = "completed";
              throw Object.assign(new Error("Job completed concurrently"), { name: "ConditionalCheckFailedException" });
            }
            item.end_requested_at ??= input.ExpressionAttributeValues[":now"];
          } else {
            item.status = "running";
            item.orchestrator_instance_id = "i-test";
          }
          return { Attributes: { ...item } };
        }
        case "RunInstancesCommand": return { Instances: [{ InstanceId: "i-test" }] };
        case "TerminateInstancesCommand": return {};
        case "ListObjectsV2Command": return { Contents: [{ Key: "research/" }] };
        default: throw new Error(`Unexpected ${command.name}`);
      }
    }
  }
  const stubs = {
    "@aws-sdk/client-dynamodb": { DynamoDBClient: Client, TransactionCanceledException: class extends Error {} },
    "@aws-sdk/client-ec2": { EC2Client: Client, ...commands },
    "@aws-sdk/client-s3": { S3Client: Client, ...commands },
    "@aws-sdk/lib-dynamodb": { DynamoDBDocumentClient: { from: () => new Client() }, ...commands },
    "next/server": { NextResponse: { json: (data, init) => new Response(JSON.stringify(data), init) } },
    "@/lib/aws": { awsClientOptions: () => ({}) },
    "@/lib/github-repositories": {
      getOrganizationRepository: async (id) => ({ id, fullName: "org/repo" }),
      GitHubApiError: class extends Error {}, GitHubConfigurationError: class extends Error {},
    },
    "@/lib/project-uploads": { projectNameError: () => null }, "@/lib/databases": {},
  };
  function load(relative) {
    const source = ts.transpileModule(readFileSync(path.join(__dirname, "..", relative), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const exports = {};
    vm.runInNewContext(source, {
      exports, require: (name) => {
        if (!(name in stubs)) throw new Error(`Missing stub ${name}`);
        return stubs[name];
      },
      Request, Response, URL, Buffer, TextDecoder, console, Error,
      process: { env: Object.fromEntries([
        "JOBS_TABLE_NAME", "SOFTWARE_BUILDER_ORCHESTRATOR_LAUNCH_TEMPLATE_ID",
        "GITHUB_REPOSITORY_ASSIGNMENTS_TABLE_NAME", "GLOBAL_MEMORY_BUCKET_NAME", "AGENT_WORKSPACE_BUCKET_NAME",
      ].map((key) => [key, key])) },
    });
    return exports;
  }
  stubs["./software-prompt-defaults.json"] = JSON.parse(readFileSync(path.join(__dirname, "../lib/software-prompt-defaults.json"), "utf8"));
  stubs["@/lib/software-prompts"] = load("lib/software-prompts.ts");
  stubs["@/lib/jobs"] = load("lib/jobs.ts");
  return { route: load("app/api/jobs/route.ts"), calls, item: () => item };
}

function endRequest() { return new Request("http://localhost/api/jobs?jobId=job_abc1_1234abcd", { method: "DELETE" }); }
function launchRequest(reprompt, typeOfJob = "software_builder") {
  return new Request("http://localhost/api/jobs", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jobId: "job_abc1_1234abcd", originalTask: "Build a dashboard", typeOfJob,
      projectName: typeOfJob === "software_builder" ? "research" : undefined,
      systemPrompts: typeOfJob === "software_builder" ? { orchestrator: "Orchestrator instructions", subagent: "Worker instructions" } : undefined,
      githubRepositoryId: typeOfJob === "software_builder" ? 123 : undefined, reprompt }) });
}

test("software End Job preserves the instance and lock until worker completion", async () => {
  const { route, calls, item } = harness();
  const response = await route.DELETE(endRequest());
  assert.equal(response.status, 202);
  const job = await response.json();
  assert.equal(job.status, "running");
  assert.ok(job.endRequestedAt);
  assert.equal(job.finishedAt, null);
  assert.equal(item().status, "running");
  assert.deepEqual(calls.map((call) => call.name), ["GetCommand", "UpdateCommand"]);
  const repeated = await route.DELETE(endRequest());
  assert.equal((await repeated.json()).endRequestedAt, job.endRequestedAt);
  assert.equal(calls.filter((call) => call.name === "UpdateCommand").length, 1);
});

test("software End Job can be requested during initialization", async () => {
  const { route, item } = harness("initializing");
  assert.equal((await route.DELETE(endRequest())).status, 202);
  assert.equal(item().status, "initializing");
  assert.ok(item().end_requested_at);
});

test("ending completed software jobs is read-only", async () => {
  const { route, calls } = harness("completed");
  assert.equal((await route.DELETE(endRequest())).status, 200);
  assert.deepEqual(calls.map((call) => call.name), ["GetCommand"]);
});

test("completion racing End Job returns terminal status without terminating anything", async () => {
  const { route, calls } = harness("running", "software_builder", true);
  const response = await route.DELETE(endRequest());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "completed");
  assert.deepEqual(calls.map((call) => call.name), ["GetCommand", "UpdateCommand", "GetCommand"]);
});

test("history excludes unsupported and untyped records", async () => {
  const { route } = harness();
  const result = await route.GET();
  assert.equal(result.status, 200);
  assert.deepEqual((await result.json()).jobs.map(job => job.typeOfJob), ["software_builder"]);
});

test("unsupported and missing types cannot launch even with valid software inputs", async () => {
  const { route, calls } = harness();
  const input = await launchRequest("").json();
  for (const typeOfJob of ["data_mining", undefined]) {
    const response = await route.POST(new Request("http://localhost/api/jobs", {
      method: "POST", body: JSON.stringify({ ...input, typeOfJob }),
    }));
    assert.equal(response.status, 400);
  }
  assert.equal(calls.length, 0);
});

test("End Job rejects unsupported jobs without mutating AWS", async () => {
  const { route, calls } = harness("running", "data_mining");
  assert.equal((await route.DELETE(endRequest())).status, 404);
  assert.deepEqual(calls.map((call) => call.name), ["GetCommand"]);
});

test("software launch persists the trimmed REPROMPT with the task", async () => {
  const { route, item, calls } = harness();
  const response = await route.POST(launchRequest("  Be ambitious.  "));
  assert.equal(response.status, 201);
  assert.equal(item().reprompt, "Be ambitious.");
  assert.equal(item().original_task, "Build a dashboard");
  assert.ok(calls.some((call) => call.name === "RunInstancesCommand"));
});

test("invalid REPROMPT is rejected before any AWS mutation", async () => {
  for (const [reprompt, type] of [[{}, "software_builder"], ["x".repeat(4001), "software_builder"], ["encouragement", "data_mining"]]) {
    const { route, calls } = harness();
    assert.equal((await route.POST(launchRequest(reprompt, type))).status, 400);
    assert.equal(calls.length, 0);
  }
});

test("missing, null, empty, and whitespace REPROMPT are stored as null for single-turn jobs", async () => {
  for (const reprompt of [undefined, null, "", " \n\t "]) {
    const { route, item } = harness();
    assert.equal((await route.POST(launchRequest(reprompt))).status, 201);
    assert.equal(item().reprompt, null);
  }
});

 test("software launch requires an S3 project before taking a lock or launching a VM", async () => {
  const { route, calls } = harness();
  const request = launchRequest(null);
  const body = await request.json();
  delete body.projectName;
  const response = await route.POST(new Request(request.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  assert.equal(response.status, 400);
  assert.ok(!calls.some((call) => ["TransactWriteCommand", "RunInstancesCommand"].includes(call.name)));
});


test("job snapshots system prompts separately from task and REPROMPT", async () => {
  const { route, item } = harness();
  assert.equal((await route.POST(launchRequest("Continue researching"))).status, 201);
  assert.equal(item().original_task, "Build a dashboard");
  assert.equal(item().reprompt, "Continue researching");
  assert.equal(item().orchestrator_system_prompt, "Orchestrator instructions");
  assert.equal(item().subagent_system_prompt, "Worker instructions");
});

test("invalid system prompts cannot launch instances", async () => {
  for (const systemPrompts of [null, {}, { orchestrator: " ", subagent: "ok" }, { orchestrator: "ok", subagent: "x".repeat(30001) }]) {
    const { route, calls } = harness();
    const request = launchRequest("");
    const body = { ...await request.json(), systemPrompts };
    const response = await route.POST(new Request(request.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    assert.equal(response.status, 400);
    assert.equal(calls.length, 0);
  }
});
