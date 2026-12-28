import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { acquirePackLock, executeFlowPack, preflightFlowPack } from "../src/engines/workflows.mjs";
import { inspectIsoBmffStructure } from "../src/engines/media-verify.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER_CJS = path.join(ROOT, "dist", "server.cjs");

function createMcpClient(dataDir) {
  const homeDir = path.dirname(dataDir);
  const proc = spawn(process.execPath, [SERVER_CJS], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH,
      HOME: homeDir,
      USERPROFILE: homeDir,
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

  const client = createMcpClient(dataDir);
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
  } finally {
    const code = await client.close();
    if (process.platform !== "win32") {
      assert.equal(code, 0, "server must exit cleanly on SIGTERM");
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("external L1 packs block unauthorized sourceVideoPath and ingredients[i].path while allowing explicit video inputs", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cf-l1-boundary-"));
  const dataDir = path.join(tmpRoot, "data");
  const projId = "proj_l1_test";
  fs.mkdirSync(path.join(dataDir, "projects", projId), { recursive: true });
  const secretVideo = path.join(tmpRoot, "secret.mp4");
  const secretImg = path.join(tmpRoot, "secret.png");
  const userVideo = path.join(tmpRoot, "user_input.mp4");
  fs.writeFileSync(secretVideo, "secret");
  fs.writeFileSync(secretImg, "secret");
  fs.writeFileSync(userVideo, "user");

  const basePack = {
    id: "ext-l1-test",
    zhName: "External L1 Test",
    name: "External L1 Test",
    source: "user",
    runtime: "declarative",
    projectScope: "new",
    valid: true,
    dir: path.join(tmpRoot, "pack"),
    inputs: [{ id: "srcVid", label: "Source Video", type: "video", required: false }],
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

    // 4. External manifest default for type:"video" MUST NOT smuggle path into allowedInputPaths
    const smuggledPrep = preflightFlowPack({
      pack: {
        ...basePack,
        inputs: [{ id: "srcVid", label: "Source Video", type: "video", default: secretVideo }],
      },
      rawInputs: {},
      dataDir,
    });
    assert.equal(smuggledPrep.allowedInputPaths.size, 0, "external video input default must not be allowlisted");

    // 5. Explicit user-supplied type:"video" input MUST be allowlisted and succeed
    let seenSourceVideo = null;
    await executeFlowPack({
      pack: {
        ...basePack,
        steps: [
          {
            id: "s1",
            action: "video.generate",
            args: { sourceVideoPath: "{{inputs.srcVid}}" },
          },
        ],
      },
      rawInputs: { srcVid: userVideo },
      dataDir,
      project: { id: projId, title: "Test" },
      primitives: {
        "video.generate": async ({ args }) => {
          seenSourceVideo = args.sourceVideoPath;
          return { path: path.join(dataDir, "projects", projId, "out.mp4") };
        },
      },
    });
    assert.equal(seenSourceVideo, userVideo);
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
      assert.match(text, /requires explicit provider: "omni"/, `${p.id} must explain omni requirement`);
    }
  } finally {
    const code = await client.close();
    if (process.platform !== "win32") {
      assert.equal(code, 0, "server must exit cleanly on SIGTERM");
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("video.generate preserves args.durationSec and exposes interactionId for downstream chaining", async () => {
  const src = fs.readFileSync(path.join(ROOT, "src", "server.mjs"), "utf8");
  const startMarker = '"video.generate": async ({ args, project, signal }) => {';
  const endMarker = '\n    "timeline.render": async';
  const start = src.indexOf(startMarker);
  const end = src.indexOf(endMarker, start);
  assert.ok(start > 0 && end > start, "video.generate primitive block must be located cleanly");
  const handlerSource = src.slice(start, end).replace(/^"video\.generate":\s*/, "").replace(/,\s*$/, "");

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cf-vid-chain-"));
  const dataDir = path.join(tmpRoot, "data");
  const projId = "proj_vid_chain";
  fs.mkdirSync(path.join(dataDir, "projects", projId), { recursive: true });

  const calls = [];
  const makeHandler = new Function(
    "deps",
    `const { projectDir, ensureDir, CONFIG_FILE, expandHome, path, getActiveIngredients, generateStudioVideo, commitProject } = deps; return (${handlerSource});`
  );
  const videoHandler = makeHandler({
    projectDir: (id) => path.join(dataDir, "projects", id),
    ensureDir: (d) => fs.mkdirSync(d, { recursive: true }),
    CONFIG_FILE: path.join(dataDir, "config.json"),
    expandHome: (p) => p,
    path,
    getActiveIngredients: () => [],
    generateStudioVideo: async (_cfg, opts) => {
      calls.push(opts);
      const interactionId = opts.previousInteractionId ? "int_step2" : "int_step1";
      return {
        outPath: opts.outPath,
        provider: opts.provider,
        operation: opts.operation,
        model: "gemini-omni-1.2-flash",
        interactionId,
        previousInteractionId: opts.previousInteractionId || undefined,
        durationSec: opts.durationSeconds,
        resolution: opts.resolution || "1080p",
      };
    },
    commitProject: (_id, mutator) => {
      const latest = { id: projId, title: "Chain", videoClips: [] };
      mutator(latest);
      return latest;
    },
  });

  try {
    const result = await executeFlowPack({
      pack: {
        id: "chain-omni",
        zhName: "Chain Omni",
        name: "Chain Omni",
        source: "builtin",
        runtime: "declarative",
        valid: true,
        inputs: [],
        steps: [
          {
            id: "clip1",
            action: "video.generate",
            args: { provider: "omni", prompt: "Opening shot", durationSec: 7, resolution: "1080p" },
          },
          {
            id: "clip2",
            action: "video.generate",
            args: {
              provider: "omni",
              operation: "extend",
              prompt: "Continue smoothly",
              previousInteractionId: "{{steps.clip1.interactionId}}",
              durationSec: 6,
            },
          },
        ],
      },
      rawInputs: {},
      dataDir,
      project: { id: projId, title: "Chain" },
      primitives: { "video.generate": videoHandler },
    });

    assert.equal(calls.length, 2);
    assert.equal(calls[0].durationSeconds, 7, "args.durationSec must be forwarded as durationSeconds");
    assert.equal(calls[1].previousInteractionId, "int_step1", "interactionId must chain into next step");
    assert.equal(calls[1].durationSeconds, 6);
    assert.equal(result.durationSec, 6, "executeFlowPack must receive final step durationSec");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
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
