import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import http from "node:http";
import { once } from "node:events";
import { getRuntimeHealth } from "../src/engines/runtime-env.mjs";
import { fileURLToPath } from "node:url";
import { acquirePackLock, executeFlowPack } from "../src/engines/workflows.mjs";
import { inspectIsoBmffStructure } from "../src/engines/media-verify.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER_CJS = path.join(ROOT, "dist", "server.cjs");

function createMcpClient(dataDir, nodeArgs = []) {
  const homeDir = path.dirname(dataDir);
  const proc = spawn(process.execPath, [...nodeArgs, SERVER_CJS], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH,
      HOME: homeDir,
      USERPROFILE: homeDir,
      NO_PROXY: "127.0.0.1,localhost",
      ...(process.env.CRAFT_FLOW_FFMPEG ? { CRAFT_FLOW_FFMPEG: process.env.CRAFT_FLOW_FFMPEG } : {}),
      ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      CRAFT_FLOW_DATA_DIR: dataDir,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  let nextId = 1;
  let buf = "";
  const pending = new Map();
  proc.stdout.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    let nl;
    while ((nl = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    }
  });

  proc.once("exit", () => {
    for (const { reject } of pending.values()) reject(new Error("MCP process exited"));
    pending.clear();
  });
  const rpc = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });

  const init = () =>
    rpc("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test", version: "1.0.0" },
    }).then(() => {
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    });

  const callTool = (name, args = {}) => rpc("tools/call", { name, arguments: args });
  const close = () =>
    new Promise((resolve) => {
      if (proc.exitCode !== null) return resolve(proc.exitCode);
      proc.once("exit", (code) => resolve(code));
      proc.kill("SIGTERM");
    });

  return { proc, init, callTool, close };
}

test("ingredients.json mutations acquire pack lock and reject concurrent writers with PACK_LOCKED", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cf-ing-lock-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const samplePng = path.join(tmpRoot, "sample.png");
  fs.writeFileSync(
    samplePng,
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64"
    )
  );
  const ingFile = path.join(dataDir, "ingredients.json");
  const seed = JSON.stringify([{ id: "ing_seed", name: "Seed", role: "character", path: samplePng, active: true }], null, 2);
  fs.writeFileSync(ingFile, seed);

  const fixedTime = path.join(tmpRoot, "fixed-time.cjs");
  fs.writeFileSync(fixedTime, "const t = Date.now(); Date.now = () => t;");
  const client = createMcpClient(dataDir, ["--require", fixedTime]);
  const dataUrl = "data:image/png;base64," + fs.readFileSync(samplePng).toString("base64");
  try {
    await client.init();

    // Hold the ingredients pack lock externally
    const release = acquirePackLock(dataDir, "ingredients");
    try {
      const blocked = await client.callTool("manage_ingredients", {
        action: "add",
        imagePath: samplePng,
        name: "BlockedWhileLocked",
      });
      assert.equal(blocked.isError, true, "add must fail while ingredients lock is held");
      assert.equal(blocked.structuredContent?.errorCode, "PACK_LOCKED");
      assert.equal(fs.readFileSync(ingFile, "utf8"), seed, "ingredients.json must remain byte-identical when locked");
    } finally {
      release();
    }

    // After release, concurrent manage_ingredients calls must succeed cleanly without corrupting JSON
    const [r1, r2] = await Promise.all([
      client.callTool("manage_ingredients", { action: "add", imagePath: samplePng, name: "IngA" }),
      client.callTool("manage_ingredients", { action: "add", imagePath: samplePng, name: "IngB" }),
    ]);
    const listRes = await client.callTool("manage_ingredients", { action: "list" });
    const names = listRes.structuredContent.ingredients.map((i) => i.name);
    assert.ok(names.includes("Seed"));
    // At least one (and both when serialized via retry/lock) must be cleanly persisted as valid JSON
    assert.ok(!r1.isError || r1.structuredContent?.errorCode === "PACK_LOCKED");
    assert.ok(!r2.isError || r2.structuredContent?.errorCode === "PACK_LOCKED");
    assert.ok(names.includes("IngA") || names.includes("IngB"));

    const add = () => client.callTool("manage_ingredients", { action: "add", dataUrl, name: "Same" });
    const a = (await add()).structuredContent.ingredients[0];
    const b = (await add()).structuredContent.ingredients[0];
    assert.notEqual(a.path, b.path, "same-name, same-millisecond uploads must never overwrite each other");
    const updated = await client.callTool("manage_ingredients", { action: "update", id: a.id, name: b.name, notes: "A" });
    assert.equal(updated.structuredContent.ingredients.find(i => i.id === a.id).notes, "A");
    assert.equal(updated.structuredContent.ingredients.find(i => i.id === b.id).notes, "");
    const dir = path.dirname(a.path);
    const owned = fs.readdirSync(dir).sort();
    const relock = acquirePackLock(dataDir, "ingredients");
    try {
      for (const action of ["add", "update", "toggle", "remove", "clear_active"]) {
        const blocked = await client.callTool("manage_ingredients", { action, id: a.id, name: "Same", dataUrl });
        assert.equal(blocked.structuredContent.errorCode, "PACK_LOCKED");
      }
    } finally {
      relock();
    }
    assert.deepEqual(fs.readdirSync(dir).sort(), owned, "rollback must only remove its own upload");
    assert.deepEqual(fs.readFileSync(a.path), fs.readFileSync(samplePng));
    fs.writeFileSync(ingFile, "[corrupt");
    assert.equal((await add()).isError, true);
    assert.equal(fs.readFileSync(ingFile, "utf8"), "[corrupt", "an unreadable store must not be silently replaced");
    assert.deepEqual(fs.readdirSync(dir).sort(), owned);
  } finally {
    const code = await client.close();
    if (process.platform !== "win32") {
      assert.equal(code, 0, "server must exit cleanly on SIGTERM");
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("external L1 packs block unauthorized sourceVideoPath and ingredients[i].path while allowing prior step outputs", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cf-l1-boundary-"));
  const dataDir = path.join(tmpRoot, "data");
  const projId = "proj_l1_test";
  const projDir = path.join(dataDir, "projects", projId);
  fs.mkdirSync(projDir, { recursive: true });
  const secretVideo = path.join(tmpRoot, "secret.mp4");
  const secretImg = path.join(tmpRoot, "secret.png");
  const priorStepVideo = path.join(projDir, "prior_clip.mp4");
  fs.writeFileSync(secretVideo, "secret");
  fs.writeFileSync(secretImg, "secret");
  fs.writeFileSync(priorStepVideo, "ok");

  const basePack = {
    id: "ext-l1-test",
    zhName: "External L1 Test",
    name: "External L1 Test",
    source: "user",
    runtime: "declarative",
    projectScope: "new",
    valid: true,
    dir: path.join(tmpRoot, "pack"),
    inputs: [],
  };

  try {
    // 1. Unauthorized sourceVideoPath MUST be rejected
    await assert.rejects(
      () =>
        executeFlowPack({
          pack: {
            ...basePack,
            steps: [{ id: "s1", action: "video.generate", args: { sourceVideoPath: secretVideo } }],
          },
          rawInputs: {},
          dataDir,
          project: { id: projId, title: "Test" },
          primitives: { "video.generate": async () => ({ path: "should-not-run" }) },
        }),
      /sourceVideoPath/
    );

    // 2. Unauthorized ingredients[0].path MUST be rejected
    await assert.rejects(
      () =>
        executeFlowPack({
          pack: {
            ...basePack,
            steps: [
              {
                id: "s1",
                action: "video.generate",
                args: { ingredients: [{ path: secretImg, name: "leak" }] },
              },
            ],
          },
          rawInputs: {},
          dataDir,
          project: { id: projId, title: "Test" },
          primitives: { "video.generate": async () => ({ path: "should-not-run" }) },
        }),
      /ingredients\[0\]\.path/
    );

    // 3. Non-object / non-string ingredients entry MUST be rejected
    await assert.rejects(
      () =>
        executeFlowPack({
          pack: {
            ...basePack,
            steps: [{ id: "s1", action: "video.generate", args: { ingredients: ["not-an-object"] } }],
          },
          rawInputs: {},
          dataDir,
          project: { id: projId, title: "Test" },
          primitives: { "video.generate": async () => ({ path: "should-not-run" }) },
        }),
      /ingredients\[0\]\.path/
    );

    for (const invalid of [{ useIngredients: true }, { ingredients: "all" }]) {
      await assert.rejects(() => executeFlowPack({
        pack: { ...basePack, steps: [{ id: "s1", action: "video.generate", args: invalid }] },
        rawInputs: {}, dataDir, project: { id: projId, title: "Test" },
        ingredients: [{ path: secretImg, active: true }],
        primitives: { "video.generate": async () => assert.fail("must not reach the provider") },
      }), /useIngredients|ingredients/);
    }

    // 4. Legitimate sourceVideoPath produced inside projectDir by a prior step MUST be allowed
    let seenSourceVideo = null;
    await executeFlowPack({
      pack: {
        ...basePack,
        steps: [
          { id: "s1", action: "video.generate", args: { prompt: "seed" } },
          { id: "s2", action: "video.generate", args: { sourceVideoPath: "{{steps.s1.videoPath}}" } },
        ],
      },
      rawInputs: {},
      dataDir,
      project: { id: projId, title: "Test" },
      primitives: {
        "video.generate": async ({ args }) => {
          if (args.sourceVideoPath) {
            seenSourceVideo = args.sourceVideoPath;
          }
          return { path: priorStepVideo, videoPath: priorStepVideo };
        },
      },
    });
    assert.equal(seenSourceVideo, priorStepVideo);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("video.generate fails closed on extend/edit without explicit provider:'omni'", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cf-vid-billing-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const packs = [
    { id: "vid-ext-default", operation: "extend" },
    { id: "vid-ext-kinetic", operation: "extend", provider: "kinetic" },
    { id: "vid-edit-default", operation: "edit" },
    { id: "vid-edit-kinetic", operation: "edit", provider: "kinetic" },
    { id: "vid-edit-auto", operation: "edit", provider: "auto" },
    { id: "vid-ext-veo", operation: "extend", provider: "veo" },
    { id: "vid-bad-op", operation: "edti", provider: "omni", expected: /operation.*generate/ },
    { id: "vid-bad-provider", operation: "generate", provider: "onmi", expected: /provider.*omni/ },
    { id: "vid-no-op", provider: "omni", extra: { previousInteractionId: "prior" }, expected: /operation.*extend/ },
    { id: "vid-bad-source", operation: "edit", provider: "omni", extra: { sourceVideoPath: [] }, expected: /sourceVideoPath/ },
  ];
  for (const p of packs) {
    const pDir = path.join(tmpRoot, ".craft-flow", "workflows", p.id);
    fs.mkdirSync(pDir, { recursive: true });
    fs.writeFileSync(
      path.join(pDir, "flow.json"),
      JSON.stringify({
        id: p.id,
        name: p.id,
        version: "1.0.0",
        runtime: "declarative",
        steps: [
          {
            id: "s1",
            action: "video.generate",
            args: {
              operation: p.operation,
              ...(p.provider ? { provider: p.provider } : {}),
              ...p.extra,
              prompt: "test billing guard",
            },
          },
        ],
      })
    );
  }

  const client = createMcpClient(dataDir);
  try {
    await client.init();
    for (const p of packs) {
      const res = await client.callTool("run_flow_pack", { workflowId: p.id, inputs: {} });
      assert.equal(res.isError, true, `${p.id} must fail closed`);
      const text = res.content?.map((c) => c.text).join("\n") || "";
      assert.match(text, p.expected || /requires explicit provider: "omni"/, `${p.id} must explain omni requirement`);
    }
  } finally {
    const code = await client.close();
    if (process.platform !== "win32") {
      assert.equal(code, 0, "server must exit cleanly on SIGTERM");
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("one-shot MCP clients receive local tool responses even after closing stdin", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cf-eof-"));
  try {
    const requests = [
      { id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "eof-test", version: "1" } } },
      { method: "notifications/initialized" },
      { id: 2, method: "tools/call", params: { name: "studio_google_flow", arguments: process.platform === "darwin"
        ? { action: "macSetBackend", backend: "edge" } : { action: "status" } } },
    ];
    const output = execFileSync(process.execPath, [SERVER_CJS], {
      cwd: ROOT, timeout: 10000, encoding: "utf8",
      env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH, CRAFT_FLOW_DATA_DIR: path.join(home, "data"),
        ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) },
      input: requests.map(r => JSON.stringify({ jsonrpc: "2.0", ...r }) + "\n").join(""),
    });
    const rows = output.trim().split("\n").map(line => JSON.parse(line));
    assert.ok(rows.find(r => r.id === 1)?.result?.serverInfo);
    const tool = rows.find(r => r.id === 2)?.result;
    assert.ok(tool?.structuredContent && !tool.isError, "MCP must return the pending local result before closing stdout");
    if (process.platform === "darwin") assert.equal(tool.structuredContent.backend, "edge");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("bundled video.generate chains Omni clips and drains an interrupted workflow on stdin EOF", { timeout: 30_000 }, async (t) => {
  const ffmpeg = getRuntimeHealth().ffmpegPath;
  if (!ffmpeg) return t.skip("FFmpeg required for the mock video fixture");
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cf-vid-chain-"));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
  const dataDir = path.join(tmpRoot, "data");
  const id = "chain-omni";
  const packDir = path.join(tmpRoot, ".craft-flow", "workflows", id);
  fs.mkdirSync(dataDir);
  fs.mkdirSync(packDir, { recursive: true });
  const reference = path.join(tmpRoot, "reference.png");
  fs.writeFileSync(reference, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
  const mp4 = path.join(tmpRoot, "sample.mp4");
  execFileSync(ffmpeg, ["-loglevel", "error", "-f", "lavfi", "-i", "color=s=64x64:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", mp4], { timeout: 10_000 });
  const data = fs.readFileSync(mp4, "base64");
  fs.writeFileSync(path.join(packDir, "flow.json"), JSON.stringify({
    id, name: id, version: "1.0.0", runtime: "declarative",
    inputs: [{ id: "ref", label: "Reference", type: "image", required: true }],
    steps: [
      { id: "clip1", action: "video.generate", args: {
        provider: "omni", prompt: "Opening shot", durationSec: 7, resolution: "1080p",
        ingredients: [{ path: "{{inputs.ref}}" }],
      } },
      { id: "clip2", action: "video.generate", args: {
        provider: "omni", operation: "extend", prompt: "Continue smoothly",
        previousInteractionId: "{{steps.clip1.interactionId}}", durationSeconds: 6,
      } },
    ],
  }));
  const posts = [];
  let markPending;
  const pending = new Promise(resolve => { markPending = resolve; });
  const mock = http.createServer((req, res) => {
    if (req.url !== "/v1beta/interactions" || req.method !== "POST") return res.writeHead(404).end();
    const chunks = [];
    req.on("data", chunk => chunks.push(chunk)).on("end", () => {
      posts.push(JSON.parse(Buffer.concat(chunks)));
      if (posts.length === 3) return markPending(); // Hold the second run until the client disconnects.
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        id: "int_" + posts.length, status: "completed",
        steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data }] }],
      }));
    });
  });
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({
    apiKey: "mock-key", baseUrl: "http://127.0.0.1:" + mock.address().port,
  }));
  const client = createMcpClient(dataDir);
  try {
    await client.init();
    const run = () => client.callTool("studio_run_flow_pack", { workflowId: id, inputs: { ref: reference } });
    const result = await run();
    assert.ok(!result.isError, result.content[0].text);
    assert.equal(posts.length, 2);
    assert.equal(posts[0].input[0].data, fs.readFileSync(reference, "base64"));
    assert.equal(posts[0].response_format.duration, "7s");
    assert.equal(posts[0].response_format.resolution, "1080p");
    assert.equal(posts[1].previous_interaction_id, "int_1");
    assert.equal(posts[1].response_format.duration, "6s");
    const clips = result.structuredContent.project.videoClips;
    assert.deepEqual(clips.map(c => [c.operation, c.interactionId, c.durationSec]), [["generate", "int_1", 7], ["extend", "int_2", 6]]);
    assert.equal(clips[1].previousInteractionId, "int_1");

    const interrupted = run().catch(err => err);
    assert.equal(await Promise.race([pending, interrupted]), undefined);
    const exit = once(client.proc, "exit", { signal: AbortSignal.timeout(6000) });
    client.proc.stdin.end();
    assert.equal((await exit)[0], 0);
    assert.equal(posts.length, 3, "the interrupted workflow must not submit a second step");
    const projects = path.join(dataDir, "projects");
    const ids = fs.readdirSync(projects).filter(name => fs.existsSync(path.join(projects, name, "project.json")));
    const runs = ids.flatMap(name => JSON.parse(fs.readFileSync(path.join(projects, name, "project.json"))).workflowRuns);
    assert.deepEqual(runs.map(r => r.status).sort(), ["cancelled_partial", "completed"]);
  } finally {
    mock.closeAllConnections();
    mock.close();
    await client.close();
  }
});

test("workflows.mjs reuses media-verify inspectIsoBmffStructure and rejects malformed MP4 stubs", () => {
  const wfSrc = fs.readFileSync(path.join(ROOT, "src", "engines", "workflows.mjs"), "utf8");
  assert.match(wfSrc, /import\s*\{\s*inspectIsoBmffStructure\s*\}\s*from\s*"\.\/media-verify\.mjs"/);
  assert.match(wfSrc, /inspectIsoBmffStructure\(filePath\)\.ok/);
  assert.doesNotMatch(wfSrc, /inspectMoovForVideo/, "duplicated inline ISO BMFF parser must be removed");

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-mp4-dedup-"));
  try {
    const stub = path.join(tmp, "stub.mp4");
    fs.writeFileSync(stub, Buffer.from("000000186674797069736f6d0000020069736f6d6d703431", "hex"));
    const res = inspectIsoBmffStructure(stub);
    assert.equal(res.ok, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
