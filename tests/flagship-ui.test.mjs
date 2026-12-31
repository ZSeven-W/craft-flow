import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";

// Exercise the actual renderer and bound click handlers with no browser, keys, or network.
const js = buildSync({
  stdin: {
    contents: 'export * from "./modules/flows-panel"; export { initLocale } from "./i18n";',
    resolveDir: fileURLToPath(new URL("../src/ui", import.meta.url)),
  },
  bundle: true, write: false, format: "iife", globalName: "panel",
}).outputFiles[0].text;

function panel(id, lang = "en", source = "builtin") {
  const manifest = JSON.parse(readFileSync(new URL(`../src/workflows/${id}/flow.json`, import.meta.url)));
  const pack = { ...manifest, source, valid: true, trusted: true };
  const ids = new Map();
  const modes = [];
  const document = {
    getElementById: key => ids.get(key),
    querySelector: () => null,
    querySelectorAll: query => query === "[data-flagship-mode]" ? modes : [],
  };
  const register = element => ({
    ...element,
    addEventListener(event, callback) { this[event] = callback; },
  });
  class FileReader {
    readAsDataURL(file) { this.result = file.name; this.onload(); }
  }
  const ui = runInNewContext(js + "\npanel", { document, FileReader });
  ui.initLocale(lang);
  const state = { workflows: [pack], imageCache: new Map() };
  const h = {
    state, icons: {}, basename: p => p.split(/[\\/]/).at(-1), esc: v => String(v ?? "").replaceAll("<", "&lt;"),
    calls: [], notices: [], openConfirmModal: opts => { h.dialog = opts; },
    setBusy() {}, clearBusy() {},
    hydrate(data) {
      if (data.project) {
        state.project = data.project;
        h.render();
      }
    },
    toast: v => h.notices.push(v),
    callTool: async (name, args) => {
      h.calls.push([name, JSON.parse(JSON.stringify(args))]);
      if (name === "studio_upload_image") return { path: "/local/" + args.name };
      if (h.fail) throw Object.assign(new Error("Stopped"), { structuredContent: h.partial });
      return { run: {} };
    },
    render() {
      h.html = ui.renderFlowsView(h);
      modes.length = 0;
      ids.clear();
      for (const [, key] of h.html.matchAll(/\sid="([^"]+)"/g)) ids.set(key, register({ isConnected: true }));
      for (const [, key] of h.html.matchAll(/data-flagship-mode="([^"]+)"/g))
        modes.push(register({ dataset: { flagshipMode: key } }));
      ui.bindFlowsEvents(h);
    },
    run: () => ids.get("btn-wf-run").click(),
    select: mode => modes.find(it => it.dataset.flagshipMode === mode).click(),
    resume(checked) {
      const checkbox = ids.get("flagship-resume");
      assert.ok(checkbox);
      checkbox.checked = checked;
      checkbox.change();
    },
    async batch(names) {
      const picker = ids.get("flagship-batch");
      picker.files = names.map(name => ({ name, type: "image/png", size: 12 }));
      await picker.change();
    },
  };
  h.render();
  h.values = state.workflowInputs[id];
  return h;
}

test("Local gear input matches named categories, never sends an unused prompt or consent", async () => {
  const h = panel("gear-foundry");
  assert.match(h.html, /100 transparent icons/);
  assert.doesNotMatch(h.html, /data-wf-input="theme"/);
  await h.batch(["not-enough.png"]);
  assert.equal(h.calls.length, 0);
  const gear = ["blades","ranged","helms","armor","gloves","boots","shields","rings","amulets","arcane"];
  await h.batch(gear.map(id => id + ".png").sort());
  h.values.theme = "private";
  h.values.confirmApi = true;
  await h.run();
  assert.equal(h.calls.length, 11);
  assert.deepEqual(h.calls.at(-1)[1].inputs, {
    mode: "local", ...Object.fromEntries(gear.map(key => [key, "/local/" + key + ".png"])),
  });
  h.select("ai");
  assert.doesNotMatch(h.html, /data-wf-file=/);
  await h.run();
  assert.match(h.dialog.message, /10 image requests/);
  assert.equal(h.calls.length, 11);
  await h.dialog.onConfirm();
  assert.deepEqual(h.calls.at(-1)[1].inputs, { mode: "ai", theme: "private", confirmApi: true });
});

test("Stickers use only the selected reference and require fresh consent for each paid attempt", async () => {
  const h = panel("sticker-factory", "zh");
  await h.batch(["4.png","2.png","1.png","3.png"]);
  assert.equal(h.values.sheet1, "/local/1.png");
  h.select("ai");
  assert.doesNotMatch(h.html, /data-wf-input="sheet1"/);
  await h.run();
  assert.equal(h.dialog, undefined);
  h.values.imagePath = "C:\\图片\\角色.png";
  await h.run();
  assert.match(h.dialog.message, /角色.png.*4 次生图.*会员积分/);
  assert.equal(h.calls.length, 4);
  const cancelled = h.dialog;
  h.select("local");
  await cancelled.onConfirm();
  assert.equal(h.calls.length, 4);
  h.select("ai");
  await h.run();
  const first = h.dialog;
  h.fail = true;
  await first.onConfirm();
  await first.onConfirm();
  assert.equal(h.calls.length, 5);
  assert.match(h.notices.at(-1), /未自动重试/);
  assert.equal(h.values.confirmApi, undefined);
  assert.equal(h.calls.at(-1)[1].inputs.sheet1, undefined);
  await h.run();
  assert.notEqual(h.dialog, first);
  assert.equal(h.calls.length, 5);
});

test("Product ad isolates paid music and cancels stale consent after a changed reference", async () => {
  const h = panel("commerce-director");
  h.values.imagePath = "/photos/item.png";
  h.select("ai");
  await h.run();
  assert.match(h.dialog.message, /3 image requests/);
  assert.doesNotMatch(h.dialog.message, /Lyria/);
  h.values.lyria = true;
  await h.run();
  assert.match(h.dialog.message, /one Lyria 4/);
  h.values.imagePath = "/photos/item2.png";
  await h.dialog.onConfirm();
  assert.equal(h.calls.length, 0);
  h.select("local");
  await h.run();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0][1].inputs.lyria, undefined);
  assert.equal(h.calls[0][1].inputs.confirmApi, undefined);
  assert.equal(h.values.lyria, false);
});

test("A same-named workspace pack cannot opt into the official runner", () => {
  const h = panel("gear-foundry", "en", "workspace");
  assert.doesNotMatch(h.html, /data-flagship-mode|flagship-batch/);
});

function interrupted(id, count, lang = "en") {
  const h = panel(id, lang);
  h.state.project = {
    id: "p1",
    workflowRuns: [{ workflowId: id, runId: `wf_${id}_abc`, status: "failed_partial", reusableCount: count }],
  };
  h.values.theme = "watercolor";
  h.values.imagePath = "/local/reference.png";
  h.select("ai");
  return h;
}

test("Reuse only appears for the latest eligible run of this workflow in AI mode", () => {
  const h = interrupted("sticker-factory", 2);
  const project = h.state.project;
  const [run] = project.workflowRuns;
  const latest = { ...run, runId: "wf_sticker-factory_def" };
  for (const invalid of [
    { status: "completed" }, { status: "failed" }, { runId: "" },
    ...[undefined, 0, -2, "1", 1.5, 4, 5].map(reusableCount => ({ reusableCount })),
  ]) {
    project.workflowRuns = [run, { ...latest, ...invalid }];
    h.render();
    assert.doesNotMatch(h.html, /flagship-resume/);
  }
  project.workflowRuns = [run, { ...latest, workflowId: "gear-foundry" }];
  h.render();
  assert.match(h.html, /Reuse 2 saved images/);
  project.id = "";
  h.render();
  assert.doesNotMatch(h.html, /flagship-resume/);
  project.id = "p1";
  h.select("local");
  assert.doesNotMatch(h.html, /flagship-resume/);
});

test("Reuse is opt-in only, ignores injected draft fields and costs the full amount when unchecked", async () => {
  const h = interrupted("gear-foundry", 7);
  h.values.resume = { projectId: "p2", runId: "wrong", count: 9 };
  h.values.confirmApi = true;
  h.render();
  assert.match(h.html, /10 image requests/);
  assert.doesNotMatch(h.html, /id="flagship-resume"[^>]*checked/);
  h.resume(true);
  assert.match(h.html, /Reuse 7 images\. Only 3 image requests/);
  assert.doesNotMatch(h.html, /original image/);
  h.resume(false);
  await h.run();
  assert.match(h.dialog.message, /10 image requests/);
  assert.equal(h.calls.length, 0);
  await h.dialog.onConfirm();
  assert.deepEqual(h.calls[0][1].inputs, { mode: "ai", theme: "watercolor", confirmApi: true });
});

test("Resume sends exactly the displayed source after consent and never discounts Lyria", async () => {
  const h = interrupted("commerce-director", 2);
  h.resume(true);
  assert.doesNotMatch(h.html, /one Lyria 4/);
  h.values.lyria = true;
  h.render();
  const price = /Reuse 2 images\. Only 1 image request via .*plus one Lyria 4/;
  assert.match(h.html, price);
  await h.run();
  assert.match(h.dialog.message, price);
  assert.match(h.dialog.message, /same theme and original image.*before billing/);
  assert.equal(h.calls.length, 0);
  await h.dialog.onConfirm();
  await h.dialog.onConfirm();
  assert.equal(h.calls.length, 1);
  const args = h.calls[0][1];
  assert.equal(args.projectId, undefined);
  assert.equal(args.inputs.confirmApi, true);
  assert.equal(args.inputs.lyria, true);
  assert.deepEqual(args.inputs.resume, { projectId: "p1", runId: "wf_commerce-director_abc", count: 2 });
  assert.equal(h.values.resume, undefined);
  assert.equal(h.values.confirmApi, undefined);
  h.select("local");
  await h.run();
  assert.equal(h.calls[1][1].inputs.resume, undefined);
});

test("Paid consent cannot move between projects, runs, modes, opt-ins or duplicate dialogs", async () => {
  for (const change of [
    h => { h.state.project.id = "p2"; },
    h => { h.state.project.workflowRuns[0].runId += "2"; },
    h => { h.state.project.workflowRuns[0].reusableCount = 2; },
    h => { h.state.project.workflowRuns[0].status = "completed"; },
    h => { h.select("local"); h.select("ai"); },
    h => { h.resume(false); h.resume(true); },
    h => h.run(),
  ]) {
    const h = interrupted("sticker-factory", 1, "zh");
    h.resume(true);
    assert.match(h.html, /复用 1 张，仅补 3 次生图请求/);
    await h.run();
    const original = h.dialog;
    assert.match(original.message, /复用 1 张，仅补 3 次生图请求.*主题和原图.*计费前/);
    await change(h);
    await original.onConfirm();
    assert.equal(h.calls.length, 0);
  }
});

test("Losing the selected source before opening the dialog never silently upgrades to full cost", async () => {
  const h = interrupted("sticker-factory", 1);
  h.resume(true);
  h.state.project.id = "p2";
  await h.run();
  assert.equal(h.dialog, undefined);
  assert.equal(h.calls.length, 0);
  assert.doesNotMatch(h.html, /id="flagship-resume"[^>]*checked/);
  await h.run();
  assert.match(h.dialog.message, /4 image requests/);
  h.state.project.id = "p3";
  await h.dialog.onConfirm();
  assert.equal(h.calls.length, 0);
});

test("A failed paid run hydrates the partial project without automatically opting in or retrying", async () => {
  const h = panel("sticker-factory");
  h.values.imagePath = "/local/character.png";
  h.select("ai");
  const run = { workflowId: "sticker-factory", runId: "wf_sticker-factory_abc", status: "failed_partial", reusableCount: 3 };
  h.partial = { run, project: { id: "interrupted", workflowRuns: [run] } };
  h.fail = true;
  await h.run();
  await h.dialog.onConfirm();
  assert.equal(h.calls.length, 1);
  assert.match(h.html, /Reuse 3 saved images/);
  assert.match(h.html, /4 image requests/);
  h.resume(true);
  h.fail = false;
  await h.run();
  assert.equal(h.calls.length, 1);
  assert.match(h.dialog.message, /Only 1 image request via/);
  await h.dialog.onConfirm();
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.calls.at(-1)[1].inputs.resume, { projectId: "interrupted", runId: run.runId, count: 3 });
});
