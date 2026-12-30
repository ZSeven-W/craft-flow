// Offline UI contracts. Run the same panel and event handlers used by the MCP app.
import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const bundle = buildSync({
  stdin: {
    contents: 'export { renderFlowsView, bindFlowsEvents } from "./modules/flows-panel"; export { initLocale } from "./i18n";',
    resolveDir: fileURLToPath(new URL("../src/ui", import.meta.url)),
  },
  bundle: true, write: false, format: "iife", globalName: "panel",
}).outputFiles[0].text;

const hash = "a".repeat(64);
const recipe = {
  name: "Photo <album>", author: "Studio", steps: ["timeline.render"], inputs: ["Photo"],
  paid: false, script: false, notes: ["<private>"], sha256: hash, filename: "album.json", text: '{"name":"album"}',
};
const pack = {
  id: "album", name: "Album", zhName: "相册", valid: true, trusted: true, source: "builtin",
  inputs: [
    { id: "photo", type: "image" }, { id: "prompt", type: "textarea" },
    { id: "speed", type: "number", default: 5 },
    { id: "stereo", type: "boolean" },
    { id: "style", type: "select", options: [{ value: "warm", label: "Warm" }] },
  ],
};
const community = {
  ...pack, id: "community-album", origin: "community", noApiKey: true,
  sha256: hash, version: "2.0.0", installed: true, installedVersion: "1.0.0", updateAvailable: true,
};

function fixture(state = {}, locale = "en", clipboard = undefined) {
  let ids, elements;
  const document = {
    getElementById: id => ids.get(id) || null,
    querySelectorAll: selector => elements.filter(el => selector === "[" + el.attr + "]"),
    querySelector: () => null,
  };
  const ui = runInNewContext(bundle + "\npanel", { document, Blob, navigator: { clipboard } });
  ui.initLocale(locale);
  const h = {
    opened: [], openExternalUrl: url => h.opened.push(url),
    calls: [], toasts: [], icons: {}, state: {
      workflows: [pack], project: { id: "project", title: "secret" }, imageCache: new Map(), ...state,
    },
    esc: s => String(s ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;"),
    basename: s => s.split("/").at(-1),
    callTool: async (name, args) => {
      h.calls.push([name, JSON.parse(JSON.stringify(args))]);
      return h.reply(name, args);
    },
    reply: () => ({ recipe }),
    toast: message => h.toasts.push(message),
    openConfirmModal: opts => { h.confirm = opts.onConfirm; },
    openSourceModal: source => { h.source = source; },
    render() {
      h.html = ui.renderFlowsView(h);
      ids = new Map();
      elements = [];
      for (const [tag] of h.html.matchAll(/<(button|select|input|details|textarea|div)\b[^>]*>/g)) {
        const el = {
          dataset: {}, handlers: {}, addEventListener(type, fn) { this.handlers[type] = fn; },
          focus() {}, select() { this.selected = true; }, setAttribute(key, value) { this[key] = value; },
        };
        const id = tag.match(/\bid="([^"]+)"/)?.[1];
        if (id) ids.set(id, el);
        for (const [, key, value] of tag.matchAll(/\bdata-([\w-]+)="([^"]*)"/g)) {
          el.attr ||= "data-" + key;
          el.dataset[key.replace(/-(\w)/g, (_, c) => c.toUpperCase())] = value;
        }
        elements.push(el);
      }
      ui.bindFlowsEvents(h);
    },
    byId: id => ids.get(id),
    fire(id, type = "click", data = {}) {
      const el = id.startsWith("[") ? document.querySelectorAll(id)[0] : ids.get(id);
      assert.ok(el?.handlers[type], "Expected " + type + " on " + id);
      return el.handlers[type]({ target: Object.assign(el, data), stopPropagation() {} });
    },
  };
  h.render();
  return h;
}

test("Share sends only portable choices, escapes text, and selects it if clipboard access is denied", async () => {
  const h = fixture({ workflowInputs: { album: {
    speed: 8, stereo: false, style: "warm", prompt: "private", photo: "/tmp/secret", unexpected: "secret",
  } } });
  await h.fire("btn-wf-share");
  assert.deepEqual(h.calls, [["studio_manage_flow_packs", {
    action: "recipe_preview", from: "pack", workflowId: "album", inputs: { speed: 8, stereo: false, style: "warm" },
  }]]);
  assert.match(h.html, /Photo &lt;album&gt;/);
  assert.match(h.html, /&lt;private&gt;/);
  assert.match(h.html, /id="btn-recipe-submit"/);
  assert.doesNotMatch(h.html, /issues\/new/);
  assert.doesNotMatch(h.html, /btn-wf-run|<private>|\/tmp\/secret/);
  await h.fire("btn-recipe-copy");
  assert.equal(h.byId("recipe-text").selected, true);
  assert.equal(h.byId("recipe-contents").open, "");
  h.fire("btn-recipe-edit");
  assert.equal(h.byId("btn-recipe-save"), undefined);
  assert.equal(h.calls.length, 1);
});

test("Project capture supports all kinds and a failed preview can be switched to the latest completed run", async () => {
  const h = fixture({ project: { id: "p", title: "private", workflowRuns: [
    { status: "completed", runId: "first" }, { status: "completed", runId: "good" }, { status: "cancelled", runId: "bad" },
  ] } }, "zh");
  h.fire("btn-wf-save-as");
  for (const id of ["auto", "timeline", "parallax", "stickers", "svg", "extract"]) {
    assert.ok(h.html.includes('value="' + id + '"'));
  }
  h.fire("sel-recipe-kind", "change", { value: "parallax" });
  h.fire("inp-recipe-name", "input", { value: "示例" });
  h.reply = () => { throw new Error("<没有可提取的步骤>"); };
  await h.fire("btn-recipe-preview");
  assert.match(h.html, /&lt;没有可提取的步骤&gt;/);
  assert.deepEqual(h.calls[0][1], { action: "recipe_preview", from: "project", projectId: "p", kind: "parallax", name: "示例" });
  h.fire("sel-recipe-from", "change", { value: "run" });
  h.reply = () => ({ recipe: { ...recipe, paid: true, script: true } });
  await h.fire("btn-recipe-preview");
  assert.deepEqual(h.calls[1][1], { action: "recipe_preview", from: "run", projectId: "p", runId: "good", name: "示例" });
  assert.match(h.html, /可能另行收费/);
  assert.match(h.html, /重新审阅源码/);
});

test("Import previews pasted JSON, saves exactly the reviewed digest to a new ID and never runs", async () => {
  const h = fixture({ flowsTab: "plaza", workflowInputs: { album: { speed: 1 }, "album-2": { speed: 9 } } }, "zh");
  h.fire("btn-plaza-toggle-import");
  h.fire("inp-recipe-text", "input", { value: "raw" });
  assert.equal(h.byId("btn-recipe-save"), undefined);
  assert.equal(h.calls.length, 0);
  await h.fire("btn-recipe-preview");
  assert.deepEqual(h.calls[0][1], { action: "recipe_preview", from: "import", text: "raw" });
  assert.match(h.html, /保存并做同款/);
  h.reply = () => ({ created: { id: "album-2" }, workflows: [pack, { ...pack, id: "album-2" }] });
  await h.fire("btn-recipe-save");
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.calls[1], ["studio_manage_flow_packs", { action: "recipe_save", text: recipe.text, sha256: hash }]);
  assert.equal(h.state.selectedWorkflowId, "album-2");
  assert.equal(h.state.flowsTab, "installed");
  assert.equal(h.state.workflowInputs["album-2"].speed, 5);
  assert.equal(h.state.workflowInputs.album.speed, 1);
});

test("Oversize files are not read and a late file cannot populate a new draft", async () => {
  const h = fixture({ flowsTab: "plaza" });
  h.fire("btn-plaza-toggle-import");
  let reads = 0;
  await h.fire("inp-recipe-file", "change", { files: [{ size: 128 * 1024 + 1, text: () => { reads++; } }] });
  assert.equal(reads, 0);
  assert.match(h.html, /128 KB/);
  const read = h.fire("inp-recipe-file", "change", { files: [{ size: 3, text: async () => "old" }] });
  h.fire("btn-recipe-close");
  h.fire("btn-plaza-toggle-import");
  await read;
  assert.equal(h.state.recipeDraft.text, "");
  await h.fire("inp-recipe-file", "change", { files: [{ size: 3, text: async () => "new" }] });
  await h.fire("btn-recipe-preview");
  assert.equal(h.calls[0][1].text, "new");
});

test("Community refresh is opt-in, shows failed refresh with cache and blocks conflicting installs", async () => {
  const h = fixture({ flowsTab: "plaza", plaza: { packs: [community] } });
  assert.equal(h.calls.length, 0);
  assert.match(h.html, /Refresh to see/);
  h.reply = () => ({ plaza: {
    packs: [{ ...community, localConflict: true, canUninstall: true }],
    communityStatus: { state: "error", updatedAt: "2026-12-31T09:00:00Z" },
  } });
  await h.fire("btn-plaza-refresh-community");
  assert.deepEqual(h.calls, [["studio_refresh_workflows", { community: "refresh" }]]);
  assert.match(h.html, /Refresh failed.*cached/);
  assert.match(h.html, /data-community-state="conflict"/);
  assert.doesNotMatch(h.html, /data-plaza-install|data-plaza-uninstall/);
});

test("Community source and both phases of upgrade keep the same selected digest", async () => {
  const h = fixture({ flowsTab: "plaza", plaza: { packs: [community] } });
  assert.match(h.html, /v1.0.0 → v2.0.0/);
  h.reply = (_, args) => {
    if (args.action === "inspect_source") return { source: { name: "remote" } };
    if (!args.overwrite) throw Object.assign(new Error("exists"), {
      structuredContent: { packExists: true, existingSha: "local", workflowId: community.id },
    });
    return { installed: community };
  };
  await h.fire("[data-wf-inspect]");
  assert.equal(h.source.name, "remote");
  await h.fire("[data-plaza-install]");
  assert.equal(h.calls.length, 2);
  await h.confirm();
  assert.deepEqual(h.calls.map(([, args]) => args), [
    { action: "inspect_source", workflowId: community.id, communitySha256: hash },
    { action: "install", workflowId: community.id, communitySha256: hash, pin: false },
    { action: "install", workflowId: community.id, communitySha256: hash, pin: false,
      overwrite: true, expectedPrevSha: "local", expectedId: community.id },
  ]);
});

test("Saved built-in script retains special controls, trust gate and copyable file paths", () => {
  const h = fixture({ workflows: [{ ...pack, builtinPreset: "naked-eye-3d", runtime: "script", trusted: false, source: "user" }] });
  assert.match(h.html, /data-pop-source="pair"/);
  assert.match(h.html, /External Script Trust Gate/);
  assert.match(h.html, /id="btn-wf-run"[^>]+disabled/);
  h.state.workflows[0].builtinPreset = "wechat-sticker-pack";
  h.state.project.workflowRuns = [{ workflowId: "album", outputs: [{ kind: "file", label: "QA", path: "C:\\flow\\qa.html" }] }];
  h.render();
  assert.match(h.html, /starter prompt below/);
  assert.ok(h.html.includes('value="C:\\flow\\qa.html"'));
  assert.match(h.html, /data-copy-output-path/);
  assert.doesNotMatch(h.html, /href="C:/);
});

test("English preview uses localized inputs, readable steps and translated project notes", async () => {
  const h = fixture();
  h.reply = () => ({ recipe: { ...recipe, inputs: ["镜头"], enInputs: ["Shot"],
    steps: ["timeline.render（按条件）"], enSteps: ["timeline.render (conditional)"],
    notes: ["默认在新工程运行。", "配乐和旁白未导出，请在新工程中重新添加。"],
  } });
  await h.fire("btn-wf-share");
  assert.match(h.html, /Render timeline \(conditional\)/);
  assert.match(h.html, /Shot/);
  assert.match(h.html, /FFmpeg/);
  assert.match(h.html, /Add music and narration/);
  assert.doesNotMatch(h.html, /镜头|按条件|配乐|默认在新工程运行/);
});

test("A cached catalog change during upgrade confirmation requires a fresh choice", async () => {
  const h = fixture({ flowsTab: "plaza", plaza: { packs: [community] } });
  h.reply = () => {
    throw Object.assign(new Error("exists"), {
      structuredContent: { packExists: true, existingSha: "local", workflowId: community.id },
    });
  };
  await h.fire("[data-plaza-install]");
  h.state.plaza = { packs: [{ ...community, sha256: "b".repeat(64) }] };
  await h.confirm();
  assert.equal(h.calls.length, 1);
  assert.match(h.toasts.at(-1), /Refresh the catalog/);
});

test("Closing a pending import never opens a late preview or submits a second save", async () => {
  const h = fixture({ flowsTab: "plaza" });
  h.fire("btn-plaza-toggle-import");
  h.fire("inp-recipe-text", "input", { value: "draft" });
  const preview = h.fire("btn-recipe-preview");
  h.fire("btn-recipe-close");
  await preview;
  assert.equal(h.byId("btn-recipe-save"), undefined);
  assert.equal(h.calls.length, 1);
  h.fire("btn-plaza-toggle-import");
  h.fire("inp-recipe-text", "input", { value: "new draft" });
  await h.fire("btn-recipe-preview");
  h.reply = () => ({ created: { id: "copy" }, workflows: [{ ...pack, id: "copy" }] });
  const save = h.byId("btn-recipe-save").handlers.click;
  await Promise.all([save(), save()]);
  assert.equal(h.calls.filter(([, args]) => args.action === "recipe_save").length, 1);
});

const shareable = {
  ...recipe, canSubmit: true, name: "Album", text: JSON.stringify({
    schemaVersion: 1, name: "Album", runtime: "declarative", noApiKey: true,
    steps: [{ action: "timeline.render" }], author: "Studio",
  }),
};

async function startSubmission(h, sample = shareable) {
  h.reply = () => ({ recipe: sample });
  await h.fire("btn-wf-share");
  h.fire("btn-recipe-submit");
  for (const [key, value] of Object.entries({ author: "New author", use: "Display photos", how: "Render." })) {
    h.fire("inp-submit-" + key, "input", { value });
  }
  assert.equal(h.byId("btn-submit-github"), undefined);
  assert.equal(h.byId("btn-submit-copy"), undefined);
  h.fire("btn-submit-preview");
}

test("Draft check, copy and opening a blank GitHub form are separate user actions", async () => {
  const copied = [];
  const h = fixture({}, "en", { writeText: async text => copied.push(text) });
  await startSubmission(h);
  assert.match(h.html, /id="submit-markdown"/);
  assert.equal(h.byId("btn-submit-github"), undefined);
  assert.deepEqual(copied, []);
  await h.fire("btn-submit-copy");
  assert.deepEqual(copied, [h.state.recipeDraft.submission.markdown]);
  assert.match(copied[0], /New author/);
  assert.deepEqual(h.opened, []);
  h.fire("btn-submit-github");
  assert.deepEqual(h.opened, ["https://github.com/ZSeven-W/craft-flow-community/issues/new?template=workflow.yml"]);
  h.fire("btn-submit-edit");
  assert.equal(h.byId("btn-submit-github"), undefined);
  h.fire("inp-submit-how", "input", { value: "/Users/secret/shot.png" });
  h.fire("btn-submit-preview");
  assert.match(h.html, /role="alert"/);
  assert.equal(h.byId("btn-submit-copy"), undefined);
  assert.equal(h.byId("btn-submit-github"), undefined);
  h.fire("btn-submit-back");
  assert.equal(h.state.recipeDraft.recipe.text, shareable.text);
  assert.equal(h.calls.length, 1);
});

test("Suggestions use a separate form with no script contents and allow manual copy", async () => {
  const h = fixture({}, "zh");
  await startSubmission(h, { ...shareable, script: true, text: "private script" });
  await h.fire("btn-submit-copy");
  assert.equal(h.byId("submit-markdown").selected, true);
  assert.doesNotMatch(h.html, /private script|schemaVersion/);
  h.fire("btn-submit-github");
  assert.deepEqual(h.opened, ["https://github.com/ZSeven-W/craft-flow-community/issues/new?template=flow-pack-submission.yml"]);
  assert.equal(h.calls.length, 1);
});

test("A late clipboard response cannot unlock a different draft", async () => {
  const { promise, resolve } = Promise.withResolvers();
  const h = fixture({}, "en", { writeText: () => promise });
  await startSubmission(h);
  const pending = h.fire("btn-submit-copy");
  h.fire("btn-submit-edit");
  h.fire("inp-submit-use", "input", { value: "New purpose" });
  h.fire("btn-submit-preview");
  resolve();
  await pending;
  assert.equal(h.byId("btn-submit-github"), undefined);
  assert.match(h.html, /New purpose/);
  assert.deepEqual(h.opened, []);
});
