import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { getRuntimeHealth, buildMinimalScriptEnv } from "../src/engines/runtime-env.mjs";

const health = getRuntimeHealth();
const workflowId = "gear-foundry";
const src = fileURLToPath(new URL("../src/", import.meta.url));

test("MCP cancellation saves verified sheets for manual recovery after reconnect", {
  timeout: 60000, skip: !health.pillowSupported,
}, async t => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cf-cancel-")));
  const data = path.join(home, "data");
  const env = { ...buildMinimalScriptEnv(), HOME: home, USERPROFILE: home, TMPDIR: home };
  fs.cpSync(path.join(src, "workflows", workflowId), path.join(home, "workflows", workflowId), { recursive: true });
  const controller = new AbortController();
  const requests = [];
  let client;
  const mock = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body).contents[0].parts[0].text);
    if (requests.length === 2) return controller.abort();
    if (requests.length > 2) {
      res.writeHead(503);
      return res.end("end of fixture");
    }
    const data = fs.readFileSync(path.join(home, "icons.png")).toString("base64");
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ candidates: [{ finishReason: "STOP", content: {
      parts: [{ inlineData: { mimeType: "image/png", data } }],
    } }] }));
  });
  t.after(async () => {
    await client?.close();
    mock.closeAllConnections();
    mock.close();
    fs.rmSync(home, { force: true, recursive: true, maxRetries: 5 });
  });
  execFileSync(health.pythonPath, ["-B", "-c", `
from PIL import Image, ImageDraw
page = Image.new("RGBA", (600, 240))
for k in range(10):
    x,y=120*(k%5),120*(k//5)
    ImageDraw.Draw(page).ellipse((x+20,y+20,x+96,y+96), fill=(25,50,50+k*15,255))
page.save("icons.png")
`], { env, cwd: home });
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  async function connect() {
    client = new Client({ name: "cancel-test", version: "1" });
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [path.join(src, "server.mjs"), "--data-dir=" + data], cwd: home,
      env: { ...env, GEMINI_BASE_URL: "http://127.0.0.1:" + mock.address().port,
        GEMINI_API_KEY: "fixture-only", CRAFT_FLOW_AUTH_MODE: "api_key", NO_PROXY: "127.0.0.1" },
    }));
  }
  const call = (name, args, options) => client.callTool({ name, arguments: args }, undefined, options);
  const find = async (id = workflowId) =>
    (await call("studio_refresh_workflows", { recoveryFor: id })).structuredContent.interrupted;
  const inputs = { mode: "ai", theme: "ocean", confirmApi: true };
  const run = (extra, signal) => call("studio_run_flow_pack", { workflowId, inputs: { ...inputs, ...extra } }, { signal });
  await connect();
  const active = (await call("studio_create_project", { title: "Keep open" })).structuredContent.project.id;
  await assert.rejects(run({}, controller.signal), /abort|cancel/i);
  assert.equal(requests.length, 2);
  // The client rejects immediately. The cancellation handler commits asynchronously.
  for (let attempt = 0; attempt < 50 && !(await find()).length; attempt++) await wait(50);
  await client.close();
  await connect();
  const [row] = await find();
  assert.equal(row?.status, "cancelled_partial");
  assert.equal(row.reusableCount, 1);
  assert.notEqual(row.projectId, active);
  assert.deepEqual(Object.keys(row).sort(), ["createdAt", "projectId", "reusableCount", "runId", "status", "workflowId"]);
  assert.deepEqual(await find("sticker-factory"), []);
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, "index.json"))).activeProjectId, active);
  const resume = { projectId: row.projectId, runId: row.runId, count: 1 };
  assert.ok((await run({ theme: "changed", resume })).isError);
  assert.equal(requests.length, 2);
  const response = await run({ resume });
  assert.equal(response.structuredContent.run.reusableCount, 1);
  assert.equal(requests.length, 3);
  assert.equal(requests[2], requests[1]);
  assert.notEqual(requests[2], requests[0]);
});
