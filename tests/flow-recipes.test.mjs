import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

// Each test file runs in its own Node process. Redirect both before importing
// workflows.mjs, which binds the personal install directory on module load.
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cf-share-")));
process.env.HOME = process.env.USERPROFILE = home;
after(() => fs.rmSync(home, { recursive: true, force: true }));
const dataDir = path.join(home, "data");
fs.mkdirSync(dataDir);
const { discoverFlowPacks, USER_WORKFLOWS_DIR, preflightFlowPack } = await import("../src/engines/workflows.mjs");
const { installFlowPack } = await import("../src/engines/plaza.mjs");
const { previewRecipe, saveRecipe, portableSettings } = await import("../src/engines/flow-recipes.mjs");
assert.equal(USER_WORKFLOWS_DIR, path.join(home, ".craft-flow", "workflows"));
const context = project => ({ dataDir, project, packs: discoverFlowPacks(dataDir, home).workflows });
const preview = (args, project) => previewRecipe(args, context(project));
const read = source => preview({ from: "import", text: JSON.stringify(source) });
const save = recipe => saveRecipe(recipe, context());
const project = { id: "private-project-id", title: "private-camera", mode: "timeline",
  timeline: { renderSize: { width: 720, height: 1280 }, clips: [
    { label: "private-shot", path: "C:\\private\\frame.png", durationSec: 2.5, motion: "pan-left" },
    { label: "other", path: "/Users/private/shot2.png", durationSec: 3.5, motion: "zoom-in" },
  ], transitionSec: 0.2, bgmPath: "/tmp/private-voice.wav" } };
const capture = () => preview({ from: "project", name: "竖版镜头", author: "Studio QA" }, project);

test("portrait project -> portable text -> new local copy preserves dimensions and public credits only", () => {
  const recipe = capture();
  assert.equal(recipe.paid, false);
  assert.doesNotMatch(recipe.text, /private|Users|\.png|\.wav/);
  const manifest = JSON.parse(recipe.text);
  assert.equal(manifest.steps[0].args.height, 1280);
  assert.equal(manifest.steps[0].args.width, 720);
  assert.equal(manifest.steps[0].args.clips[1].path, "{{inputs.shot2}}");
  assert.equal(read(manifest).text, recipe.text);
  assert.equal(recipe.enInputs.length, 2);
  assert.deepEqual(recipe.enSteps, ["timeline.render"]);
  const first = save(recipe);
  const original = fs.readFileSync(first.manifestPath);
  const second = save({ ...recipe, overwrite: true, id: first.id, scope: "workspace", pin: true });
  assert.notEqual(first.id, second.id);
  assert.deepEqual(fs.readFileSync(first.manifestPath), original);
  assert.equal(first.manifest.author, "Studio QA");
  assert.ok(first.manifest.enDescription);
  const exported = preview({ from: "pack", workflowId: first.id });
  assert.equal(exported.author, "Studio QA");
  assert.equal(JSON.parse(exported.text).category, "film");
  assert.equal(context().packs.find(p => p.id === second.id).pinned, false);
  assert.deepEqual(fs.readdirSync(first.dir), ["flow.json"]);
});

test("inspection never mutates the store and noncanonical, tampered or oversized content cannot be saved", () => {
  const snapshot = () => fs.readdirSync(USER_WORKFLOWS_DIR, { recursive: true }).sort();
  const before = snapshot();
  const recipe = capture();
  assert.throws(() => save({ ...recipe, sha256: "0".repeat(64) }), /预览/);
  assert.throws(() => save({ ...recipe, text: recipe.text + " " }), /预览/);
  assert.throws(() => preview({ from: "import", text: "🍎".repeat(32769) }), /128 KiB/);
  assert.throws(() => preview({ from: "import", text: '{"schemaVersion":1,"__proto__":{}}' }));
  assert.deepEqual(snapshot(), before);
});

test("import rejects unbound local paths, bad dependencies, hidden scripts and account data", () => {
  for (const patch of [
    f => { f.preSteps = { action: "audio.tts" }; }, f => { f.description = "a".repeat(80_000); },
    f => { f.runtime = "script"; }, f => { f.steps = []; }, f => { f.scriptCode = "pass"; },
    f => { f.preSteps = [{ action: "audio.music" }]; },
    f => { f.author = "creator@example.test"; }, f => { f.description = "Bearer private"; },
    f => { f.inputs[0].default = "C:\\private\\x.png"; },
    f => { f.inputs[0].id = "constructor"; },
    f => { f.steps[0].args.clips[0].path = "private.png"; },
    f => { f.steps[0].args.clips[0].path = "{{steps.future.path}}"; },
    f => { f.steps[0].args.clips[0].path = "{{inputs.unknown}}"; },
    f => { f.steps[0].args.title = "{{project.title}}"; },
    f => { f.steps[0].args.title = "{{inputs.shot1.constructor}}"; },
    f => { f.steps[0].args.key = "https://example.test"; },
    f => { f.steps[0].action = "unlisted"; },
  ]) {
    const f = JSON.parse(capture().text);
    patch(f);
    assert.throws(() => read(f), undefined, String(patch));
  }
});

test("fee labels are derived from actions even when the supplied document claims to be free", () => {
  const f = JSON.parse(capture().text);
  f.steps.push({ id: "song", action: "audio.music", when: false, args: {} });
  const review = read(f);
  assert.equal(review.paid, true);
  assert.equal(JSON.parse(review.text).noApiKey, false);
  assert.equal(JSON.parse(review.text).community, undefined);
  assert.equal(save(review).manifest.noApiKey, undefined);
});

test("portable bundled packs round-trip, flagship execution stays bound to its built-in runner", async () => {
  for (const workflowId of fs.readdirSync("src/plaza/packs")) await installFlowPack(dataDir, { workflowId, cwd: home });
  const packs = context().packs.filter(p => !p.id.startsWith("recipe-"));
  const builtInOnly = new Set(["gear-foundry", "sticker-factory", "commerce-director"]);
  assert.ok(packs.length >= 10 + builtInOnly.size);
  for (const pack of packs) {
    if (builtInOnly.delete(pack.id)) {
      assert.equal(pack.source, "builtin");
      assert.equal(pack.valid, true);
      assert.throws(() => preview({ from: "pack", workflowId: pack.id }), /内置脚本预设/);
      continue;
    }
    const recipe = preview({ from: "pack", workflowId: pack.id, inputs: { theme: "private-theme", sheetPath: "/tmp/private.png" } });
    assert.doesNotMatch(recipe.text, /private-theme|private\.png|scriptCode|run\.py/);
    assert.equal(read(JSON.parse(recipe.text)).sha256, recipe.sha256, pack.id);
    const copy = save(recipe);
    const result = context().packs.find(w => w.id === copy.id);
    assert.ok(result.valid, pack.id);
    assert.equal(result.inputs.length, pack.inputs.length);
    assert.equal(result.usesCloudSteps, pack.usesCloudSteps);
    if (recipe.script) {
      assert.equal(result.builtinPreset, pack.id);
      assert.equal(result.trusted, false);
      assert.equal(result.entrySha256, pack.entrySha256);
      assert.throws(() => preflightFlowPack({ pack: result, dataDir }), { code: "NEEDS_USER_TRUST" });
      assert.ok(preview({ from: "pack", workflowId: copy.id }).script);
    }
  }
  assert.equal(builtInOnly.size, 0);
});

test("a builtin preset is pinned to the reviewed bundled version and cannot inject arbitrary defaults", () => {
  const r = preview({ from: "pack", workflowId: "wechat-sticker-pack" });
  const f = JSON.parse(r.text);
  assert.throws(() => read({ ...f, baseDigest: "f".repeat(64) }));
  assert.throws(() => read({ ...f, builtinPreset: "arbitrary-pack" }));
  assert.throws(() => read({ ...f, settings: { sheetPath: "private.png" } }));
  assert.throws(() => read({ ...f, settings: { outlinePx: -1000 } }));
  const copy = save(r);
  fs.appendFileSync(path.join(copy.dir, "run.py"), "\n# local change\n");
  assert.throws(() => preview({ from: "pack", workflowId: copy.id }), /内置脚本/);
});

test("completed-run settings never copy free text and stop on changed or unversioned sources", () => {
  const pack = context().packs.find(w => w.id === "sticker-to-reel");
  const recipeInputs = portableSettings(pack, { theme: "private-theme", musicPrompt: "private-song", addMusic: false,
    arbitrary: true, style: "not-in-list", musicModel: "lyria-4" });
  assert.deepEqual(recipeInputs, { addMusic: false, musicModel: "lyria-4" });
  const run = { status: "completed", workflowId: pack.id, runId: "r", packSha256: pack.packSha256, recipeInputs };
  const runPreview = () => preview({ from: "run", runId: "r" }, { workflowRuns: [run] });
  const f = JSON.parse(runPreview().text);
  assert.equal(f.inputs.find(i => i.id === "addMusic").default, false);
  assert.equal(f.inputs.find(i => i.id === "musicModel").default, "lyria-4");
  assert.equal(f.inputs.find(i => i.id === "theme").default, undefined);
  run.packSha256 = "old";
  assert.throws(runPreview, /旧记录/);
  delete run.packSha256;
  assert.throws(runPreview, /旧记录/);
  run.status = "cancelled";
  assert.throws(runPreview, /成功运行/);
});

test("an input-free parallax preset stays input-free after saving", () => {
  const recipe = preview({ from: "project", kind: "parallax" }, { parallaxVideos: [{ path: "private.mp4" }] });
  assert.deepEqual(save(recipe).manifest.inputs, []);
});

test("community eligibility is stricter than private recipe sharing", () => {
  const local = capture();
  assert.equal(local.canSubmit, true);
  assert.equal(read(JSON.parse(local.text)).canSubmit, true);
  for (const mutate of [
    f => { f.category = "custom"; },
    f => { delete f.enDescription; },
    f => { f.inputs.push({ ...f.inputs[0], id: "unused" }); },
    f => { f.steps[0].args.clips[0].durationSec = 15; },
    f => { f.steps[0].args.width = 2048; },
    f => { f.steps.push({ ...f.steps[0], id: "more" }); },
  ]) {
    const draft = JSON.parse(local.text);
    mutate(draft);
    assert.equal(read(draft).canSubmit, false, mutate.toString());
  }
  const preset = preview({from:"pack", workflowId:"wechat-sticker-pack", inputs:{}});
  assert.equal(preset.canSubmit, false);
});
