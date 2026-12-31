import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLAZA_MOD = path.join(ROOT, "src", "engines", "plaza.mjs");
const WORKFLOWS_MOD = path.join(ROOT, "src", "engines", "workflows.mjs");

function runInIsolatedHome(scriptBody, extraEnv = {}) {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "cf-plaza-home-"));
  const dataDir = path.join(tmpHome, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const env = {
    PATH: process.env.PATH,
    HOME: tmpHome,
    USERPROFILE: tmpHome,
    TMPDIR: tmpHome,
    ...extraEnv,
  };
  const code = `
    import fs from "node:fs";
    import path from "node:path";
    import assert from "node:assert/strict";
    import * as plaza from ${JSON.stringify(pathToFileURL(PLAZA_MOD).href)};
    import * as workflows from ${JSON.stringify(pathToFileURL(WORKFLOWS_MOD).href)};
    const DATA_DIR = ${JSON.stringify(dataDir)};
    const HOME_DIR = ${JSON.stringify(tmpHome)};
    ${scriptBody}
  `;
  try {
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      cwd: ROOT,
      env,
      encoding: "utf8",
      timeout: 30_000,
    });
    return { out: out.trim(), tmpHome, dataDir };
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
}

test("plaza: loadPlazaCatalog loads bundled registry and blocks non-HTTPS remote URLs", () => {
  runInIsolatedHome(`
    const cat = await plaza.loadPlazaCatalog(DATA_DIR);
    assert.ok(Array.isArray(cat.packs) && cat.packs.length > 0, "bundled registry must expose official packs");
    assert.ok(cat.packs.every((p) => p.origin === "official"), "all bundled packs must be marked official");
    assert.equal(cat.remoteError, null);
    assert.ok(cat.userWorkflowsDir.startsWith(HOME_DIR), "USER_WORKFLOWS_DIR must stay inside isolated HOME");

    // Non-HTTPS remote registry URL must fail closed without making network calls
    const badRemote = await plaza.loadPlazaCatalog(DATA_DIR, { remoteUrl: "http://example.com/registry.json" });
    assert.match(String(badRemote.remoteError || ""), /HTTPS/i);
    assert.equal(badRemote.packs.length, cat.packs.length);
  `);
});

test("plaza: installFlowPack, overwrite protection, expectedPrevSha guard, pin, and uninstallFlowPack", () => {
  runInIsolatedHome(`
    const srcDir = path.join(HOME_DIR, "src-pack");
    fs.mkdirSync(srcDir, { recursive: true });
    fs.writeFileSync(
      path.join(srcDir, "flow.json"),
      JSON.stringify({
        id: "demo-pack",
        name: "Demo Pack",
        version: "1.0.0",
        runtime: "declarative",
        steps: [{ id: "s1", action: "nb3.extract", args: {} }],
      }, null, 2)
    );

    const installed = await plaza.installFlowPack(DATA_DIR, { localDir: srcDir, pin: true });
    assert.equal(installed.id, "demo-pack");
    assert.equal(installed.runtime, "declarative");
    assert.equal(installed.requiresUserTrust, false);
    assert.ok(fs.existsSync(path.join(installed.dir, "flow.json")));

    const wfStateAfterInstall = workflows.loadWorkflowState(DATA_DIR);
    assert.ok(wfStateAfterInstall.pinnedIds.includes("demo-pack"), "pin:true must persist pinned state");

    // Installing again without overwrite MUST fail with PACK_EXISTS
    let dupErr = null;
    try {
      await plaza.installFlowPack(DATA_DIR, { localDir: srcDir });
    } catch (e) {
      dupErr = e;
    }
    assert.ok(dupErr, "overwrite without flag must throw");
    assert.equal(dupErr.code, "PACK_EXISTS");
    assert.ok(typeof dupErr.existingSha === "string" && dupErr.existingSha.length > 0);

    // Overwrite with requirePrevSha:true and missing expectedPrevSha MUST fail
    await assert.rejects(
      () => plaza.installFlowPack(DATA_DIR, { localDir: srcDir, overwrite: true, requirePrevSha: true }),
      /expectedPrevSha/
    );

    // Overwrite with wrong expectedPrevSha MUST fail
    await assert.rejects(
      () => plaza.installFlowPack(DATA_DIR, { localDir: srcDir, overwrite: true, expectedPrevSha: "0".repeat(64) }),
      /改动|预期/
    );

    // Overwrite with matching expectedPrevSha succeeds
    const updated = await plaza.installFlowPack(DATA_DIR, {
      localDir: srcDir,
      overwrite: true,
      expectedPrevSha: dupErr.existingSha,
      requirePrevSha: true,
    });
    assert.equal(updated.id, "demo-pack");

    // Uninstall removes directory and clears pinnedIds
    const removed = plaza.uninstallFlowPack(DATA_DIR, "demo-pack");
    assert.equal(removed.id, "demo-pack");
    assert.equal(fs.existsSync(installed.dir), false);
    const wfStateAfterUninstall = workflows.loadWorkflowState(DATA_DIR);
    assert.equal(wfStateAfterUninstall.pinnedIds.includes("demo-pack"), false);

    // Uninstalling missing / builtin pack fails cleanly
    assert.throws(() => plaza.uninstallFlowPack(DATA_DIR, "demo-pack"), /未安装|内置/);
    const builtinId = [...workflows.getBuiltinWorkflowIds()][0];
    if (builtinId) {
      assert.throws(() => plaza.uninstallFlowPack(DATA_DIR, builtinId), /未安装|内置/);
    }
  `);
});

test("plaza: blocks overwriting official builtin workflow IDs and invalid manifest paths", () => {
  runInIsolatedHome(`
    const builtinId = [...workflows.getBuiltinWorkflowIds()][0];
    assert.ok(builtinId, "expected at least one builtin workflow ID");

    const spoofDir = path.join(HOME_DIR, "spoof-builtin");
    fs.mkdirSync(spoofDir, { recursive: true });
    fs.writeFileSync(
      path.join(spoofDir, "flow.json"),
      JSON.stringify({
        id: builtinId,
        name: "Spoof",
        runtime: "declarative",
        steps: [{ id: "s1", action: "nb3.extract", args: {} }],
      })
    );
    await assert.rejects(
      () => plaza.installFlowPack(DATA_DIR, { localDir: spoofDir }),
      /禁止覆盖官方内置工作流/
    );

    const traversalDir = path.join(HOME_DIR, "traversal-pack");
    fs.mkdirSync(traversalDir, { recursive: true });
    fs.writeFileSync(
      path.join(traversalDir, "flow.json"),
      JSON.stringify({
        id: "traversal-pack",
        name: "Traversal",
        runtime: "script",
        entry: "../evil.py",
      })
    );
    await assert.rejects(
      () => plaza.installFlowPack(DATA_DIR, { localDir: traversalDir }),
      /非法相对路径/
    );
  `);
});

test("plaza: inspectFlowPackSource verifies SHA-256 and blocks binary/truncated packs from trust", () => {
  runInIsolatedHome(`
    // 1. Binary file inside script pack => hasBinaryFiles:true, canTrust:false
    const binPack = path.join(HOME_DIR, "bin-pack");
    fs.mkdirSync(binPack, { recursive: true });
    fs.writeFileSync(
      path.join(binPack, "flow.json"),
      JSON.stringify({
        id: "bin-pack",
        name: "Binary Pack",
        runtime: "script",
        entry: "run.py",
      })
    );
    fs.writeFileSync(path.join(binPack, "run.py"), "print('ok')\\n");
    fs.writeFileSync(path.join(binPack, "payload.bin"), Buffer.from([0x00, 0x01, 0xff, 0x00]));
    await plaza.installFlowPack(DATA_DIR, { localDir: binPack });

    const binInfo = plaza.inspectFlowPackSource(DATA_DIR, "bin-pack", HOME_DIR);
    assert.equal(binInfo.hasBinaryFiles, true);
    assert.equal(binInfo.canTrust, false);
    assert.equal(binInfo.trusted, false);
    assert.match(binInfo.packSha256, /^[0-9a-f]{64}$/);
    const binEntry = binInfo.files.find((f) => f.relPath === "payload.bin");
    assert.equal(binEntry.isBinary, true);
    assert.equal(binEntry.reviewable, false);

    // 2. Oversized script file => truncated:true, canTrust:false until fullText:true
    const bigPack = path.join(HOME_DIR, "big-pack");
    fs.mkdirSync(bigPack, { recursive: true });
    fs.writeFileSync(
      path.join(bigPack, "flow.json"),
      JSON.stringify({
        id: "big-pack",
        name: "Big Pack",
        runtime: "script",
        entry: "run.py",
      })
    );
    const bigScript = "# " + "x".repeat(workflows.MAX_AUDIT_PREVIEW_BYTES + 1024) + "\\nprint('done')\\n";
    fs.writeFileSync(path.join(bigPack, "run.py"), bigScript, "utf8");
    await plaza.installFlowPack(DATA_DIR, { localDir: bigPack });

    const truncInfo = plaza.inspectFlowPackSource(DATA_DIR, "big-pack", HOME_DIR);
    assert.equal(truncInfo.hasTruncatedFiles, true);
    assert.equal(truncInfo.canTrust, false);
    assert.equal(truncInfo.fullTextLoaded, false);
    const runFileTrunc = truncInfo.files.find((f) => f.relPath === "run.py");
    assert.equal(runFileTrunc.truncated, true);

    const fullInfo = plaza.inspectFlowPackSource(DATA_DIR, "big-pack", HOME_DIR, { fullText: true });
    assert.equal(fullInfo.hasTruncatedFiles, false);
    assert.equal(fullInfo.canTrust, true);
    assert.equal(fullInfo.fullTextLoaded, true);
    const runFileFull = fullInfo.files.find((f) => f.relPath === "run.py");
    assert.equal(runFileFull.truncated, false);
    assert.equal(runFileFull.content, bigScript);
    assert.equal(fullInfo.packSha256, truncInfo.packSha256, "SHA-256 digest must match with or without fullText");
  `);
});

test("plaza: upgrades keep both user and workspace files when new builtins share their IDs", () => {
  runInIsolatedHome(`
    const cwd = path.join(HOME_DIR, "project");
    const roots = [workflows.USER_WORKFLOWS_DIR, workflows.getWorkspaceWorkflowsDir(cwd)];
    const ids = ["wechat-sticker-pack", "flow-storyboard-reel", "gear-foundry", "sticker-factory", "commerce-director"];
    const saved = new Map();
    for (const root of roots) {
      assert.ok(root.startsWith(HOME_DIR + path.sep));
      for (const id of ids) {
        const dir = path.join(root, id);
        fs.mkdirSync(dir, { recursive: true });
        const manifest = JSON.parse(fs.readFileSync("src/workflows/sticker-to-reel/flow.json", "utf8"));
        manifest.id = id;
        fs.writeFileSync(path.join(dir, "flow.json"), JSON.stringify(manifest));
        fs.writeFileSync(path.join(dir, "notes.txt"), "existing local edits " + dir);
        saved.set(dir, workflows.computePackTreeDigest(dir).digest);
      }
    }
    const result = workflows.discoverFlowPacks(DATA_DIR, cwd);
    for (const id of ids) {
      assert.equal(result.workflows.find(w => w.id === id)?.source, "builtin");
      assert.deepEqual(result.conflicts.filter(c => c.id === id && c.keptSource === "builtin")
        .map(c => c.ignoredSource).sort(), ["user", "workspace"]);
    }
    for (const [dir, digest] of saved) {
      assert.match(digest, /^[0-9a-f]{64}$/);
      assert.equal(workflows.computePackTreeDigest(dir).digest, digest);
    }
  `);
});
