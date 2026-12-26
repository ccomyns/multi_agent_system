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
    if (
      ["lock", "race"].includes(fail) &&
      command instanceof doc.TransactWriteCommand
    )
      throw new dynamo.TransactionCanceledException({
        $metadata: {},
        CancellationReasons: [
          ...(fail === "race" ? [{}, {}] : []),
          { Code: "ConditionalCheckFailed" },
        ],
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
      validId: (id) => id === sourceId,
      videoJob: async () => ({
        ...prompt,
        ...(fail === "stale" ? { next_id: "newer" } : {}),
        ...(fail === "revision"
          ? { parent_id: "root", original_title: "Artico", revision: 1 }
          : {}),
        status: fail === "running" ? "running" : "completed",
      }),
      video: async () =>
        fail === "missing"
          ? undefined
          : {
              id: sourceId,
              title: fail === "revision" ? "Artico_1" : "Artico",
              seconds: 31,
            },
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

const sourceId = "6332133f-5372-4353-9c7d-3997cf5f84d8";
test("edit links to the selected version and inherits trusted settings", async () => {
  const { calls, submit } = launcher();
  const response = await submit({
    parentId: sourceId,
    brief: "  Fix the logo  ",
    seconds: 120,
    template: "motion",
    narration: false,
  });
  assert.equal(response.status, 202);
  const item = calls[0].input.TransactItems[1].Put.Item;
  assert.notEqual(item.job_id, sourceId);
  assert.equal(item.parent_id, sourceId);
  assert.equal(item.original_title, "Artico");
  assert.equal(item.revision, 1);
  assert.equal(
    calls[0].input.TransactItems[2].ConditionCheck.Key.pk,
    "JOB#" + sourceId,
  );
  assert.equal(item.original_task, "Fix the logo");
  assert.equal(item.seconds, prompt.seconds);
  assert.equal(item.narration, prompt.narration);
  assert.equal(item.template, prompt.template);
});

test("reject edits without a published source before reserving EC2", async () => {
  for (const state of ["missing", "running"]) {
    const { calls, submit } = launcher(state);
    assert.equal(
      (await submit({ brief: "Edit", parentId: sourceId })).status,
      404,
    );
    assert.equal((await submit({ ...prompt, parentId: "bad" })).status, 400);
    assert.equal(calls.length, 0);
  }
});

test("edits reject a busy slot, stale parent and publication race without launching", async () => {
  for (const state of ["lock", "stale", "race"]) {
    const { calls, submit } = launcher(state);
    assert.equal(
      (await submit({ brief: "Edit", parentId: sourceId })).status,
      409,
    );
    assert.equal(
      calls.some((call) => call instanceof ec2.RunInstancesCommand),
      false,
    );
  }
});

test("a second revision inherits the original title and uses a fresh instance", async () => {
  const { calls, submit } = launcher("revision");
  const response = await submit({
    brief: "Change color",
    parentId: sourceId,
    revision: 99,
  });
  assert.equal(response.status, 202);
  const item = calls[0].input.TransactItems[1].Put.Item;
  assert.equal(item.revision, 2);
  assert.equal(item.original_title, "Artico");
  assert.equal(calls[1].input.LaunchTemplate.Version, "$Default");
  const { filmName } = load("../app/videos/catalog.ts");
  assert.equal(filmName(), "film.mp4");
  assert.equal(filmName(item.revision), "film_2.mp4");
});

test("library keeps the latest published cut across pages and separate same-title videos", async () => {
  const original = { id: "original", title: "Artico", updatedAt: "2026-12-20" };
  const parents = { "JOB#first": "original", "JOB#second": "first" };
  const api = load("../app/api/videos/route.ts", {
    "@aws-sdk/lib-dynamodb": {
      GetCommand: doc.GetCommand,
      async *paginateScan() {
        yield {
          Items: [
            {
              ...original,
              id: "second",
              revision: 2,
              title: "Artico_2",
              seconds: 54,
              updatedAt: "2026-12-24",
            },
            original,
          ],
        };
        yield {
          Items: [
            { ...original, id: "independent" },
            { ...original, id: "first", revision: 1, title: "Artico_1" },
          ],
        };
      },
    },
    "@/lib/video-store": {
      configured: true,
      activeVideoJob: async () => ({ job_id: "unfinished" }),
      db: {
        send: async ({ input }) => ({
          Item: { parent_id: parents[input.Key.pk], original_title: "Artico" },
        }),
      },
    },
  });
  const { videos, activeId } = await (await api.GET()).json();
  assert.equal(activeId, "unfinished");
  assert.deepEqual(
    videos.map((video) => video.id),
    ["second", "independent"],
  );
  assert.equal(videos[0].title, "Artico");
  assert.equal(videos[0].seconds, 54);
});
