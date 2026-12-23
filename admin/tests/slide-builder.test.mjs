import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function load(file, imports = {}) {
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    require: (key) => imports[key],
    exports,
    crypto,
    Response,
    URL,
    process: { env: {} },
  });
  return exports;
}

const schema = load("../app/slides/schema.ts");
test("presentation accepts native layouts and only simple PNG asset names", () => {
  const slides = schema.layouts(schema.orbit);
  const deck = { title: "Demo", slides };
  slides[2].asset = "architecture.png";
  assert.ok(schema.validPresentation(deck));
  for (const bad of [
    "../other.png",
    "x.svg",
    "thumbnail.png",
    "https://example.com/image.png",
    "a/b.png",
  ]) {
    slides[2].asset = bad;
    assert.equal(schema.validPresentation(deck), false);
  }
  assert.equal(schema.validPresentation({ ...deck, slides: [] }), false);
  assert.equal(schema.validPresentation({ ...deck, slides: [slides[1]] }), false);
});

function harness(fail = false, job, deck) {
  const calls = [];
  class Command {
    constructor(input) {
      this.input = input;
    }
  }
  class Client {
    async send({ input }) {
      calls.push(input);
      if (input.LaunchTemplate) return { Instances: [{ InstanceId: "i-slide" }] };
      if (fail && input.UpdateExpression) throw Error("lost job");
      return {};
    }
  }
  const route = load("../app/api/slides/jobs/route.ts", {
    "@aws-sdk/client-ec2": {
      EC2Client: Client,
      RunInstancesCommand: Command,
      TerminateInstancesCommand: Command,
    },
    "@aws-sdk/lib-dynamodb": { TransactWriteCommand: Command, UpdateCommand: Command },
    "@aws-sdk/client-dynamodb": { TransactionCanceledException: class extends Error {} },
    "@/lib/aws": { awsClientOptions: () => ({}) },
    "@/lib/slide-store": {
      configured: true,
      validId: () => true,
      slideJob: async () => job,
      metadata: async () => deck,
      db: new Client(),
      jobs: "jobs",
      launchTemplate: "lt-slide",
      failure: (error, status) => Response.json({ error }, { status }),
      failJob: (id) => calls.push({ failed: id }),
    },
    "@/app/slides/schema": schema,
  });
  function post(mode) {
    return route.POST(
      new Request("http://localhost/api/slides/jobs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ brief: "Architecture", mode, design: schema.orbit }),
      }),
    );
  }
  return { post, calls, status: () => route.GET(new Request("http://localhost/api/slides/jobs?id=test")) };
}
test("engineering mode snapshots the theme and reserves the shared lock before launching", async () => {
  const { post, calls } = harness();
  assert.equal((await post("invalid")).status, 400);
  assert.equal(calls.length, 0);
  const response = await post("Engineering");
  assert.equal(response.status, 202);
  const { id } = await response.json();
  const [lock, job] = calls[0].TransactItems;
  assert.equal(lock.Put.Item.active_job_id, "JOB#" + id);
  assert.equal(job.Put.Item.design.name, "Orbit");
  assert.equal(job.Put.Item.type_of_job, "slide_builder");
  assert.equal(job.Put.Item.mode, "Engineering");
  assert.equal(calls[1].LaunchTemplate.LaunchTemplateId, "lt-slide");
  assert.equal(calls[1].ClientToken, id);
});
test("failed instance binding terminates the VM and releases the job", async () => {
  const { post, calls } = harness(true);
  assert.equal((await post()).status, 502);
  assert.equal(calls[3].InstanceIds[0], "i-slide");
  assert.equal(calls[4].failed, calls[1].ClientToken);
});

test("progress exposes recorded checkpoints and links only published slides", async () => {
  const events = ["Creating presentation…", "Saved a draft with 3 slides."];
  const job = { status: "running", launched_at: new Date().toISOString(), slide_events: events };
  const deck = { title: "Architecture", count: 3, deckKey: "internal" };
  const { status } = harness(false, job, deck);
  assert.deepEqual(await (await status()).json(), { status: "running", events });
  job.status = "completed";
  assert.deepEqual(await (await status()).json(), {
    status: "completed", events, deck: { title: "Architecture", count: 3 },
  });
  assert.equal((await harness(false, job).status()).status, 503);
});
