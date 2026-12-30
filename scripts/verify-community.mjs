// Read only public registry/flow.json URLs. No scripts, media or workflow steps run.
// Usage: node scripts/verify-community.mjs [--fixture ../craft-flow-community]
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
assert(!args.length || (args.length === 2 && args[0] === "--fixture" && args[1]), "Use --fixture <community repo> or no arguments");
const fixture = args[1] && path.resolve(args[1]);
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cf-community-smoke-")));
process.env.HOME = process.env.USERPROFILE = home;
try {
  const { USER_WORKFLOWS_DIR, discoverFlowPacks } = await import("../src/engines/workflows.mjs");
  const { loadPlazaCatalog, installFlowPack, inspectCommunityFlowPack, uninstallFlowPack } =
    await import("../src/engines/plaza.mjs");
  const { COMMUNITY_REGISTRY_URL } = await import("../src/engines/community-catalog.mjs");
  assert.equal(USER_WORKFLOWS_DIR, path.join(home, ".craft-flow", "workflows"));
  const data = path.join(home, "data");
  const options = { cwd: home };
  if (fixture) options.communityRequest = async url => {
    const relative = url.slice(new URL(".", COMMUNITY_REGISTRY_URL).href.length);
    assert(/^(registry\.json|packs\/community-[a-z0-9-]+\/flow\.json)$/.test(relative));
    return { status: 200, buffer: fs.readFileSync(path.join(fixture, relative)) };
  };
  const cat = await loadPlazaCatalog(data, { ...options, community: "refresh" });
  assert.equal(cat.communityStatus.state, "fresh", cat.communityStatus.error);
  const packs = cat.packs.filter(p => p.origin === "community");
  assert(packs.length);
  const verified = [];
  for (const pack of packs) {
    const selected = { ...options, workflowId: pack.id, communitySha256: pack.sha256 };
    const preview = await inspectCommunityFlowPack(data, pack.id, selected);
    assert.equal(preview.files.length, 1);
    assert.equal(preview.files[0].sha256, pack.sha256);
    const { dir } = await installFlowPack(data, { ...selected, pin: true });
    const bytes = fs.readFileSync(path.join(dir, "flow.json"));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), pack.sha256);
    assert.equal(bytes.toString("utf8"), preview.manifestText);
    const found = discoverFlowPacks(data, home).workflows.find(w => w.id === pack.id);
    assert(found?.valid && found.noApiKey && !found.usesCloudSteps && found.runtime === "declarative");
    const cached = await loadPlazaCatalog(data, { cwd: home });
    assert.equal(cached.communityStatus.state, "cached");
    const card = cached.packs.find(p => p.id === pack.id);
    assert(card?.installed && card.pinned && !card.localConflict && !card.updateAvailable && card.canUninstall);
    uninstallFlowPack(data, pack.id);
    assert(!fs.existsSync(dir));
    verified.push({ id: pack.id, version: pack.version, sha256: pack.sha256 });
  }
  console.log(JSON.stringify({ source: fixture ? "fixture" : COMMUNITY_REGISTRY_URL, verified }, null, 2));
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
