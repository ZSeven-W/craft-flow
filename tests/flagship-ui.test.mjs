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
  const checks = [];
  const document = {
    getElementById: key => ids.get(key),
    querySelector: () => null,
    querySelectorAll: query => query === "[data-flagship-mode]" ? modes : query === "[data-wf-check]" ? checks : [],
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
      if (name === "studio_refresh_workflows") return { interrupted: h.interrupted };
      if (h.fail) throw Object.assign(new Error("Stopped"), { structuredContent: h.partial });
      return { run: {} };
    },
    render() {
      h.html = ui.renderFlowsView(h);
      modes.length = 0;
      checks.length = 0;
      ids.clear();
      for (const [, key] of h.html.matchAll(/\sid="([^"]+)"/g)) ids.set(key, register({ isConnected: true }));
      for (const [, key] of h.html.matchAll(/data-flagship-mode="([^"]+)"/g))
        modes.push(register({ dataset: { flagshipMode: key } }));
      for (const [, key, suffix] of h.html.matchAll(/data-wf-check="([^"]+)"([^>]*)/g))
        checks.push(register({ dataset: { wfCheck: key }, checked: suffix.includes("checked") }));
      ui.bindFlowsEvents(h);
    },
    run: () => ids.get("btn-wf-run").click(),
    find: () => ids.get("flagship-find").click(),
    source(index) {
      const select = ids.get("flagship-source");
      assert.ok(select);
      select.value = String(index);
      select.change();
    },
    select: mode => modes.find(it => it.dataset.flagshipMode === mode).click(),
    music(checked) {
      const checkbox = checks.find(it => it.dataset.wfCheck === "lyria");
      assert.ok(checkbox);
      checkbox.checked = checked;
      checkbox.change();
    },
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
    ...[undefined, 0, -2, "1", 1.5, 5].map(reusableCount => ({ reusableCount })),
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
  h.values.confirmLocalReuse = true;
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

test("A cancelled run can be located after reconnect without switching projects or implicitly charging", async () => {
  const h = panel("gear-foundry", "zh");
  const original = h.state.project = { id: "untouched", workflowRuns: [] };
  h.values.theme = "watercolor";
  h.select("ai");
  h.interrupted = [
    { workflowId: "sticker-factory", projectId: "unrelated", runId: "other", reusableCount: 2, status: "cancelled_partial" },
    { workflowId: "gear-foundry", projectId: "cancelled", runId: "wf_gear-foundry_123", reusableCount: 5, status: "cancelled_partial", createdAt: "2026-07-17T15:00:00Z" },
  ];
  await h.find();
  assert.deepEqual(h.calls, [["studio_refresh_workflows", { recoveryFor: "gear-foundry" }]]);
  assert.equal(h.state.project, original);
  h.source(0);
  assert.match(h.html, /复用上次中断前完成的 5 张图/);
  await h.run();
  assert.equal(h.dialog, undefined);
  assert.equal(h.calls.length, 1);
  h.resume(true);
  await h.run();
  assert.match(h.dialog.message, /复用 5 张，仅补 5 次生图请求/);
  assert.equal(h.calls.length, 1);
  await h.dialog.onConfirm();
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.calls[1][1].inputs.resume, { projectId: "cancelled", runId: "wf_gear-foundry_123", count: 5 });
  assert.equal(h.state.project, original);
  h.state.project = { id: "new" };
  h.render();
  assert.doesNotMatch(h.html, /flagship-resume|flagship-source/);
});

test("Cancelled images on the open project support local completion and choosing another run invalidates consent", async () => {
  const h = interrupted("commerce-director", 3);
  const run = h.state.project.workflowRuns[0];
  run.status = "cancelled_partial";
  h.render();
  h.resume(true);
  await h.run();
  assert.match(h.dialog.message, /0 image requests/);
  const old = h.dialog;
  h.interrupted = [{ ...run, projectId: "other", runId: "wf_commerce-director_def", reusableCount: 2 }];
  await h.find();
  h.source(0);
  await old.onConfirm();
  assert.equal(h.calls.length, 1);
  h.resume(true);
  await h.run();
  assert.match(h.dialog.message, /Only 1 image request/);
  assert.doesNotMatch(h.dialog.message, /Lyria 4/);
  const stale = h.dialog;
  h.interrupted = [];
  await h.find();
  assert.doesNotMatch(h.html, /flagship-source/);
  await stale.onConfirm();
  assert.deepEqual(h.calls.map(([name]) => name), ["studio_refresh_workflows", "studio_refresh_workflows"]);
});

test("Resume sends exactly the displayed source after consent and never discounts Lyria", async () => {
  const h = interrupted("commerce-director", 2);
  h.music(true);
  h.resume(true);
  assert.equal(h.values.lyria, false);
  assert.doesNotMatch(h.html, /one Lyria 4/);
  h.music(true);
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

test("Full sets from all three workflows can finish locally after a single explicit local confirmation", async () => {
  for (const [id, count] of [["commerce-director", 3], ["sticker-factory", 4], ["gear-foundry", 10]]) {
    const h = interrupted(id, count);
    if (id === "commerce-director") h.music(true);
    assert.match(h.html, /Review API charges/);
    h.resume(true);
    if (id === "commerce-director") {
      assert.equal(h.values.lyria, false);
      assert.doesNotMatch(h.html, /data-wf-check="lyria"[^>]*checked/);
      assert.match(h.html, /locally composed soundtrack/);
    }
    assert.match(h.html, /Confirm local render/);
    assert.doesNotMatch(h.html, /Review API charges|Paid API|cf-flagship-guide is-paid/);
    assert.ok(h.html.includes(`Reuse all ${count} images. 0 image requests.`));
    assert.match(h.html, /No image or prompt uploads\. No API calls/);
    await h.run();
    assert.equal(h.calls.length, 0);
    assert.equal(h.dialog.title, "Confirm local render");
    assert.equal(h.dialog.confirmLabel, "Render locally");
    assert.match(h.dialog.message, /0 image requests.*No API calls/);
    assert.doesNotMatch(h.dialog.message, /will be sent|billed|charges|before billing|Lyria/);
    await h.dialog.onConfirm();
    await h.dialog.onConfirm();
    assert.equal(h.calls.length, 1);
    const inputs = h.calls[0][1].inputs;
    assert.equal(inputs.mode, "ai");
    assert.deepEqual(inputs.resume, { projectId: "p1", runId: `wf_${id}_abc`, count });
    assert.equal(inputs.confirmLocalReuse, true);
    assert.equal(Object.hasOwn(inputs, "confirmApi"), false);
    assert.equal(h.values.confirmLocalReuse, undefined);
  }
});

test("All three ad shots with an explicit new Lyria request bill music alone and keep the photo local", async () => {
  const h = interrupted("commerce-director", 3, "zh");
  h.resume(true);
  await h.run();
  assert.match(h.dialog.message, /复用全部 3 张图，0 次生图请求.*本机合成配乐.*不调用 API/);
  const local = h.dialog;
  h.music(true);
  await local.onConfirm();
  assert.equal(h.calls.length, 0);
  const price = /复用全部 3 张图，0 次生图请求。原图留在本机。仅发送包含主题的配乐提示词，调用 1 次 Lyria 4.*可能重复计费/;
  assert.match(h.html, price);
  assert.match(h.html, /查看费用并确认/);
  await h.run();
  assert.equal(h.dialog.title, "确认本次 API 费用");
  assert.match(h.dialog.message, price);
  assert.doesNotMatch(h.dialog.message, /所选参考图|发送到已配置的 API 服务|不调用 API/);
  assert.equal(h.calls.length, 0);
  await h.dialog.onConfirm();
  const inputs = h.calls[0][1].inputs;
  assert.equal(inputs.confirmApi, true);
  assert.equal(inputs.lyria, true);
  assert.equal(inputs.resume.count, 3);
  assert.equal(Object.hasOwn(inputs, "confirmLocalReuse"), false);
});

test("Full reuse consent expires when the source or music plan changes and never spills into new generation", async () => {
  const h = interrupted("commerce-director", 3);
  h.resume(true);
  h.music(true);
  await h.run();
  assert.match(h.dialog.message, /0 image requests.*one Lyria 4 request.*charged again/);
  const music = h.dialog;
  h.music(false);
  await music.onConfirm();
  assert.equal(h.calls.length, 0);
  await h.run();
  const local = h.dialog;
  h.state.project.workflowRuns[0].reusableCount = 2;
  await local.onConfirm();
  assert.equal(h.calls.length, 0);
  h.render();
  assert.match(h.html, /3 image requests/);
  assert.doesNotMatch(h.html, /Confirm local render/);
  await h.run();
  await h.dialog.onConfirm();
  const inputs = h.calls[0][1].inputs;
  assert.equal(inputs.confirmApi, true);
  assert.equal(inputs.confirmLocalReuse, undefined);
  assert.equal(inputs.resume, undefined);
  assert.equal(inputs.lyria, false);
});
