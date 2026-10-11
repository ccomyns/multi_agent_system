import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

const defaults = JSON.parse(readFileSync(new URL("../lib/software-prompt-defaults.json", import.meta.url), "utf8"));
function harness() {
  let item;
  let fail = false;
  const writes = [];
  class GetCommand { constructor(input) { this.input = input; } }
  class UpdateCommand { constructor(input) { this.input = input; } }
  class Client {
    destroy() {}
    async send(command) {
      if (fail) throw new Error("Database unavailable");
      if (command instanceof GetCommand) return { Item: item };
      const { ExpressionAttributeNames: names, ExpressionAttributeValues: values } = command.input;
      writes.push(command.input);
      item = { ...item, [names["#role"]]: values[":prompt"] };
      return {};
    }
  }
  const stubs = {
    "./software-prompt-defaults.json": defaults,
    "@aws-sdk/client-dynamodb": { DynamoDBClient: Client },
    "@aws-sdk/lib-dynamodb": { DynamoDBDocumentClient: { from: () => new Client() }, GetCommand, UpdateCommand },
    "@/lib/aws": { awsClientOptions: () => ({}) },
    "next/server": { NextResponse: { json: (body, init) => new Response(JSON.stringify(body), init) } },
  };
  function load(file) {
    const exports = {};
    const source = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    vm.runInNewContext(source, { exports, require: (name) => {
      if (!(name in stubs)) throw new Error(`Missing stub ${name}`);
      return stubs[name];
    }, process: { env: { JOBS_TABLE_NAME: "jobs" } }, Response, console: { error() {} } });
    return exports;
  }
  stubs["@/lib/software-prompts"] = load("../lib/software-prompts.ts");
  return { route: load("../app/api/software-prompts/route.ts"), writes, fail: () => { fail = true; } };
}
const request = (body) => new Request("http://localhost/api/software-prompts", {
  method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

test("viewing defaults never writes settings; explicit saves persist each role independently", async () => {
  const { route, writes } = harness();
  const response = await route.GET();
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), defaults);
  assert.equal(writes.length, 0);
  const custom = 'Custom "instructions"\nwith {{project_prefix}} and Unicode: café';
  assert.equal((await route.PATCH(request({ role: "orchestrator", prompt: custom }))).status, 200);
  assert.deepEqual(await (await route.GET()).json(), { ...defaults, orchestrator: custom });
  assert.equal((await route.PATCH(request({ role: "subagent", prompt: "Saved worker prompt" }))).status, 200);
  assert.deepEqual(await (await route.GET()).json(), { orchestrator: custom, subagent: "Saved worker prompt" });
  assert.equal(writes.length, 2);
});

test("invalid prompts and roles never mutate settings", async () => {
  const { route, writes } = harness();
  for (const body of [null, {}, { role: "other", prompt: "rules" }, { role: "subagent", prompt: " " },
    { role: "orchestrator", prompt: "x".repeat(30001) }, { role: "subagent", prompt: 4 }]) {
    assert.equal((await route.PATCH(request(body))).status, 400);
  }
  assert.equal(writes.length, 0);
});

test("storage errors do not report saved or silently return defaults", async () => {
  const { route, writes, fail } = harness();
  fail();
  assert.equal((await route.GET()).status, 502);
  assert.equal((await route.PATCH(request({ role: "subagent", prompt: "rules" }))).status, 502);
  assert.equal(writes.length, 0);
});
