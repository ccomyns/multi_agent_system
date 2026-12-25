import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function load(file, imports = {}) {
  const code = ts.transpileModule(
    readFileSync(new URL(file, import.meta.url), "utf8"),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
      },
    },
  ).outputText;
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

import * as ec2 from "@aws-sdk/client-ec2";
import * as dynamo from "@aws-sdk/client-dynamodb";
import * as doc from "@aws-sdk/lib-dynamodb";

const prompt = {
  brief: "Explain light",
  template: "lecture",
  seconds: 30,
  narration: true,
};
function launcher(fail) {
  const calls = [];
  async function send(command) {
    calls.push(command);
    if (fail === "lock" && command instanceof doc.TransactWriteCommand)
      throw new dynamo.TransactionCanceledException({
        $metadata: {},
        CancellationReasons: [{ Code: "ConditionalCheckFailed" }],
      });
    if (fail === "bind" && command instanceof doc.UpdateCommand) throw Error();
    return { Instances: [{ InstanceId: "i-test" }] };
  }
  const api = load("../app/api/videos/jobs/route.ts", {
    "@aws-sdk/client-ec2": ec2,
    "@aws-sdk/client-dynamodb": dynamo,
    "@aws-sdk/lib-dynamodb": doc,
    "@/app/videos/catalog": load("../app/videos/catalog.ts"),
    "@/lib/video-launch": load("../lib/video-launch.ts"),
    "@/lib/video-store": {
      configured: true,
      jobs: "jobs",
      launchTemplate: "lt-test",
      db: { send },
      ec2: { send },
      failure: (error, status) => Response.json({ error }, { status }),
      failJob: async (id) => calls.push({ failed: id }),
    },
  });
  return {
    calls,
    submit: (body = prompt, site = "same-origin") =>
      api.POST(
        new Request("http://localhost/api/videos/jobs", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "sec-fetch-site": site,
          },
          body: JSON.stringify(body),
        }),
      ),
  };
}

test("reject invalid video requests before taking the job slot", async () => {
  const { calls, submit } = launcher();
  for (const change of [
    { brief: " " },
    { template: "bad" },
    { seconds: 999 },
    { narration: "false" },
    { brief: "a".repeat(16001) },
  ])
    assert.equal((await submit({ ...prompt, ...change })).status, 400);
  assert.equal((await submit(prompt, "cross-site")).status, 400);
  assert.equal(calls.length, 0);
});
test("busy job slot blocks EC2", async () => {
  const { calls, submit } = launcher("lock");
  assert.equal((await submit()).status, 409);
  assert.equal(calls.length, 1);
});
test("one worker using the template default and a matching job tag", async () => {
  const { calls, submit } = launcher();
  const response = await submit();
  assert.equal(response.status, 202);
  const { id } = await response.json();
  const [lock, job] = calls[0].input.TransactItems;
  assert.equal(lock.Put.Item.active_job_id, "JOB#" + id);
  assert.equal(job.Put.Item.original_task, prompt.brief);
  assert.equal(job.Put.Item.narration, true);
  const run = calls[1].input;
  assert.equal(run.MaxCount, 1);
  assert.equal(run.LaunchTemplate.Version, "$Default");
  assert.equal(
    run.TagSpecifications[0].Tags.find((t) => t.Key === "JobId").Value,
    id,
  );
  assert.equal(calls[2].input.Key.pk, "JOB#" + id);
});
test("binding failure terminates the worker and fails the same job", async () => {
  const { calls, submit } = launcher("bind");
  assert.equal((await submit()).status, 502);
  assert.equal(calls[3].input.InstanceIds[0], "i-test");
  assert.equal(calls[4].failed, calls[1].input.ClientToken);
});
