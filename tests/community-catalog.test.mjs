import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cf-catalog-test-")));
process.env.HOME = process.env.USERPROFILE = home;
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const { COMMUNITY_REGISTRY_URL } = await import("../src/engines/community-catalog.mjs");
const { loadPlazaCatalog, inspectCommunityFlowPack, inspectFlowPackSource, installFlowPack, uninstallFlowPack } =
  await import("../src/engines/plaza.mjs");
const { USER_WORKFLOWS_DIR, computeRawDirFingerprint, loadWorkflowState, mutateWorkflowState } =
  await import("../src/engines/workflows.mjs");
assert.equal(USER_WORKFLOWS_DIR, path.join(home, ".craft-flow", "workflows"));

const encode = obj => Buffer.from(JSON.stringify(obj, null, 2) + "\n");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const data = path.join(home, "data");
const opts = { cwd: home };
const id = "community-test";
const target = path.join(USER_WORKFLOWS_DIR, id);
const dest = path.join(target, "flow.json");
const cache = path.join(data, "community-registry-v1.json");
const stateFile = path.join(data, "workflows-state.json");
const sourceUrl = new URL("packs/" + id + "/flow.json", COMMUNITY_REGISTRY_URL).href;
const card = catalog => catalog.packs.find(p => p.id === id);
const read = options => loadPlazaCatalog(data, { ...opts, ...options });
test.beforeEach(() => {
  fs.rmSync(data, { recursive: true, force: true });
  fs.rmSync(USER_WORKFLOWS_DIR, { recursive: true, force: true });
});

function fixture(version = "1.0.0", edit = () => {}) {
  const meta = {
    id, version, name: "Demo", zhName: "演示", author: "Example", category: "film",
    runtime: "declarative", community: true, noApiKey: true, description: "本地渲染",
    enDescription: "Local render", badge: "Film", authorUrl: "https://github.com/Example",
  };
  const flow = {
    ...meta, schemaVersion: 1, projectScope: "new", nextModule: "timeline",
    inputs: [{ id: "photo", type: "image", label: "照片", enLabel: "Photo", required: true }],
    steps: [{ id: "render", action: "timeline.render", args: {
      width: 720, height: 1280, transitionSec: 0.1, clips: [
        { id: "photo", label: "Photo", path: "{{inputs.photo}}", motion: "zoom-in", durationSec: 2.5 },
      ],
    } }],
  };
  edit(flow);
  const bytes = encode(flow);
  const item = { ...meta, sourceUrl, sha256: sha(bytes) };
  const registry = { schemaVersion: 1, packs: [item] };
  const calls = [];
  async function request(url, opt) {
    calls.push(url);
    assert([COMMUNITY_REGISTRY_URL, sourceUrl].includes(url));
    assert.equal(opt.followRedirects, false);
    assert.equal(opt.httpsOnly, true);
    assert(opt.allowedHostPattern.test("raw.githubusercontent.com"));
    assert(!opt.allowedHostPattern.test("raw.githubusercontent.com.invalid"));
    assert(!opt.headers);
    return { status: 200, buffer: url === sourceUrl ? bytes : encode(registry) };
  }
  const params = { ...opts, workflowId: id, communitySha256: item.sha256, communityRequest: request };
  return {
    calls, item, registry, bytes, request,
    refresh: (communityRequest = request) => read({ community: "refresh", communityRequest }),
    preview: (options = {}) => inspectCommunityFlowPack(data, id, { ...params, ...options }),
    install: (options = {}) => installFlowPack(data, { ...params, ...options }),
  };
}

test("community: only explicit refresh contacts the fixed public endpoint, cached and off stay offline", async () => {
  const f = fixture();
  assert.equal((await read({ communityRequest: f.request })).communityStatus.state, "empty");
  assert(!fs.existsSync(data));
  const online = await f.refresh();
  assert.equal(online.communityStatus.state, "fresh");
  assert.equal(card(online).origin, "community");
  assert.equal(card(online).sha256, f.item.sha256);
  assert(!card(online).localConflict && !card(online).installed);
  const offline = await read({ communityRequest: f.request });
  assert.equal(offline.communityStatus.state, "cached");
  assert.equal(offline.communityStatus.updatedAt, online.communityStatus.updatedAt);
  assert.deepEqual(offline.packs, online.packs);
  assert(!card(await read({ community: "off", communityRequest: f.request })));
  assert.deepEqual(f.calls, [COMMUNITY_REGISTRY_URL]);
});

test("community: unsafe, duplicate, altered or stale snapshots preserve the last good cache", async () => {
  const good = fixture();
  await good.refresh();
  const original = fs.readFileSync(cache);
  const badRows = [
    { id: "demo" }, { sourceUrl: sourceUrl + "?ref=custom" }, { sourceUrl: "https://example.org/flow.json" },
    { version: "1.0" }, { version: "0.9.0" }, { runtime: "script" }, { noApiKey: false },
    { badge: false }, { sha256: "a".repeat(64) }, { sha256: "ABC" }, { name: "same hash, changed" },
    { authorUrl: "javascript:example()" },
  ];
  const bad = async communityRequest => {
    const result = await good.refresh(communityRequest);
    assert.equal(result.communityStatus.state, "error");
    assert(result.communityStatus.updatedAt && result.communityStatus.error);
    assert.equal(card(result).sha256, good.item.sha256);
    assert.deepEqual(fs.readFileSync(cache), original);
  };
  for (const row of badRows) {
    const f = fixture();
    Object.assign(f.item, row);
    await bad(f.request);
  }
  const duplicate = fixture();
  duplicate.registry.packs.push(duplicate.item);
  await bad(duplicate.request);
  await bad(async () => { throw new Error("offline"); });
  await bad(async () => ({ status: 302, buffer: original }));
  await bad(async () => ({ status: 200, buffer: Buffer.alloc(1024 * 1024 + 1) }));
  await bad(async () => ({ status: 200, buffer: Buffer.from("{") }));
  fs.writeFileSync(cache, "{}");
  assert.equal((await read()).communityStatus.state, "error");
  assert.equal((await good.refresh()).communityStatus.state, "fresh");
});

test("community: explicit preview/install verifies exact bytes, keeps pin and origin, uninstall clears receipt", async () => {
  const f = fixture();
  await f.refresh();
  const preview = await f.preview();
  assert.equal(preview.manifestText, f.bytes.toString());
  assert.equal(preview.files.length, 1);
  assert(!preview.canTrust && !preview.trusted && !fs.existsSync(target));
  await assert.rejects(f.install({ localDir: home }), /其他来源/);
  await assert.rejects(f.install({ sourceUrl }), /其他来源/);
  await assert.rejects(f.install({ remoteRegistryUrl: COMMUNITY_REGISTRY_URL }), /其他来源/);
  await assert.rejects(f.install({ communitySha256: "" }), /未找到/);
  await assert.rejects(f.install({ communitySha256: "0".repeat(64) }), /已变更/);
  assert.deepEqual(f.calls, [COMMUNITY_REGISTRY_URL, sourceUrl]);
  await assert.rejects(f.install({ communityRequest: async () => ({ status: 200, buffer: f.bytes.subarray(0, -1) }) }), /内容已变更/);
  assert(!fs.existsSync(target));
  await f.install({ pin: true });
  assert.deepEqual(fs.readFileSync(dest), f.bytes);
  assert.equal(inspectFlowPackSource(data, id, home).installed, true);
  mutateWorkflowState(data, state => { state.pinnedIds.push("example"); });
  const info = card(await read());
  assert(info.pinned && info.installed && info.canUninstall && !info.localConflict && !info.updateAvailable);
  assert.equal(info.installedVersion, "1.0.0");
  assert.equal(loadWorkflowState(data).communityInstalls[id].sha256, f.item.sha256);
  await assert.rejects(f.install({ overwrite: true }), /当前版本/);
  uninstallFlowPack(data, id);
  assert(!fs.existsSync(target) && !loadWorkflowState(data).communityInstalls[id]);
});

test("community: matching SHA alone cannot admit scripts, hidden fees, extra files or fixed input paths", async () => {
  for (const edit of [
    p => { p.version = "1.0.1"; }, p => { p.author = "Other"; }, p => { p.runtime = "script"; },
    p => { p.entry = "run.py"; }, p => { p.files = ["extra"]; }, p => { p.preSteps = [{ action: "audio.music" }]; },
    p => { p.steps[0].action = "video.generate"; }, p => { p.inputs[0].default = "/private/image"; },
    p => { p.steps[0].args.clips[0].path = "/private/image"; }, p => { p.steps[0].args.voicePath = "/file"; },
  ]) {
    const f = fixture("1.0.0", edit);
    fs.rmSync(cache, { force: true });
    assert.equal((await f.refresh()).communityStatus.state, "fresh");
    await assert.rejects(f.preview(), /不一致|声明式/);
    await assert.rejects(f.install(), /不一致|声明式/);
    assert(!fs.existsSync(target));
  }
});

test("community: parallax requires active layers and known motion", async () => {
  const parallax = p => {
    p.projectScope = "active";
    p.nextModule = "parallax";
    p.inputs = [];
    p.steps = [{ id: "move", action: "compositor.parallax", args: {
      motion: "orbit", durationSec: 3, intensity: 0.3, fps: 30,
    } }];
  };
  const valid = fixture("1.0.0", parallax);
  await valid.refresh();
  await valid.install();
  const unsafe = fixture("1.0.1", p => { parallax(p); p.steps[0].args.motion = "../other"; });
  await unsafe.refresh();
  await assert.rejects(unsafe.preview(), /声明式/);
});

test("community: upgrade requires explicit confirmation of the installed tree and current selected version", async () => {
  const old = fixture("1.9.0");
  const next = fixture("1.10.0");
  await old.refresh();
  await old.install({ pin: true });
  const ready = card(await next.refresh());
  assert(ready.updateAvailable && !ready.localConflict);
  assert.equal(ready.installedVersion, "1.9.0");
  await assert.rejects(old.install(), /已变更/);
  const prior = computeRawDirFingerprint(target);
  await assert.rejects(next.install(), { code: "PACK_EXISTS", existingSha: prior });
  await assert.rejects(next.install({ overwrite: true }), /摘要/);
  await assert.rejects(next.install({ overwrite: true, expectedPrevSha: "a".repeat(64) }), /摘要/);
  assert.deepEqual(next.calls, [COMMUNITY_REGISTRY_URL]);
  await next.install({ overwrite: true, expectedPrevSha: prior });
  assert.deepEqual(fs.readFileSync(dest), next.bytes);
  const info = card(await read());
  assert(info.pinned && info.installed && !info.localConflict && !info.updateAvailable);
  assert.equal(info.installedVersion, "1.10.0");
});

test("community: a changed registry or local file during the download cancels the swap", async () => {
  const old = fixture();
  const next = fixture("1.0.1");
  await old.refresh();
  await assert.rejects(old.install({ communityRequest: async (...args) => {
    await next.refresh();
    return old.request(...args);
  } }), /已变更/);
  assert(!fs.existsSync(target));
  await next.install();
  const latest = fixture("1.0.2");
  await latest.refresh();
  await assert.rejects(latest.install({
    overwrite: true, expectedPrevSha: computeRawDirFingerprint(target),
    communityRequest: async (...args) => {
      fs.appendFileSync(dest, " ");
      return latest.request(...args);
    },
  }), /已修改/);
  assert.equal(fs.readFileSync(dest, "utf8"), next.bytes.toString() + " ");
  assert(!fs.readdirSync(USER_WORKFLOWS_DIR).some(name => name.startsWith(".")));
});

test("community: unknown origin, legacy state loss and hidden local edits always block overwrite", async () => {
  const f = fixture();
  await f.refresh();
  await f.install();
  const next = fixture("1.0.1");
  await next.refresh();
  const saved = fs.readFileSync(stateFile);
  const blocked = async (options = {}) => {
    const conflict = card(await read(options));
    assert(conflict.localConflict && !conflict.installed && !conflict.canUninstall && !conflict.updateAvailable);
    const fingerprint = computeRawDirFingerprint(target);
    await assert.rejects(next.install({ ...options, overwrite: true, expectedPrevSha: fingerprint }), /已保留/);
    assert.equal(computeRawDirFingerprint(target), fingerprint);
  };
  for (const communityInstalls of [undefined, [], { [id]: { sourceUrl: "other" } }]) {
    fs.writeFileSync(stateFile, encode({ communityInstalls, pinnedIds: [id], trustedScripts: {} }));
    await blocked();
  }
  fs.writeFileSync(stateFile, saved);
  fs.writeFileSync(path.join(target, ".notes"), "local changes");
  await blocked();
  fs.unlinkSync(path.join(target, ".notes"));
  const cwd = path.join(home, "workspace");
  const other = path.join(cwd, ".craft-flow", "workflows", id);
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, "flow.json"), f.bytes);
  await blocked({ cwd });
  // A normal local import remains allowed and never inherits a community receipt.
  await installFlowPack(data, { ...opts, localDir: other, overwrite: true, expectedPrevSha: computeRawDirFingerprint(target) });
  assert(!loadWorkflowState(data).communityInstalls[id]);
  await blocked();
});
