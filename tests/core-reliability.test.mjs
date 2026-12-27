import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { acquirePackLock } from "../src/engines/workflows.mjs";
import { inspectIsoBmffStructure } from "../src/engines/media-verify.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER_CJS = path.join(ROOT, "dist", "server.cjs");

function createMcpClient(dataDir) {
  const proc = spawn(process.execPath, [SERVER_CJS], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH,
      HOME: path.dirname(dataDir),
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
    assert.equal(code, 0, "server must exit cleanly on SIGTERM");
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("video.generate Flow Pack L1 primitive forwards full Omni 1.2 Flash params while preserving kinetic default", () => {
  const src = fs.readFileSync(path.join(ROOT, "src", "server.mjs"), "utf8");
  const start = src.indexOf('"video.generate": async');
  assert.ok(start > 0, "video.generate primitive must exist in src/server.mjs");
  const block = src.slice(start, start + 2200);
  assert.match(block, /args\.provider\s*\|\|\s*"kinetic"/, "default provider must remain kinetic");
  for (const field of [
    "operation:",
    "resolution:",
    "previousInteractionId:",
    "sourceVideoPath:",
    "ingredients:",
  ]) {
    assert.ok(block.includes(field), `video.generate must forward ${field}`);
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
