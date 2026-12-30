// Local-only tests. No GitHub, browser session or user workflow directory access.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { previewRecipe } from "../src/engines/flow-recipes.mjs";

const bundle = buildSync({
  stdin: {
    contents: 'export * from "./modules/flow-submission"; export { initLocale } from "./i18n";',
    resolveDir: fileURLToPath(new URL("../src/ui", import.meta.url)),
  },
  write: false, bundle: true, format: "iife", globalName: "ui",
}).outputFiles[0].text;
const panel = locale => {
  const ui = runInNewContext(bundle + "\nui", { Blob });
  ui.initLocale(locale);
  return ui;
};

function projectRecipe(kind = "timeline") {
  const project = {
    id: "secret-id", title: "secret-title", svgPrompt: "secret-prompt",
    timeline: { clips: [{ path: "/home/private/photo.png", motion: "zoom-in", durationSec: 2 }] },
    parallaxVideos: [{ path: "C:\\Users\\private\\video.mp4", motion: "orbit", intensity: 1 }],
  };
  return previewRecipe({ from: "project", kind, name: "Two seconds", author: "Studio" }, { project });
}

const form = {
  name: "Paper boat", author: "River Studio", use: "Open a story with a still image.",
  how: "Pick a photo.\nRender a short clip.", tests: "",
};

for (const [locale, kind] of [["zh", "timeline"], ["en", "parallax"]]) {
  test(locale + " • reviewed Markdown contains exactly one reusable local template and no implied consent", () => {
    const { submissionMarkdown } = panel(locale);
    const source = projectRecipe(kind);
    assert.equal(source.canSubmit, true);
    const before = structuredClone(source);
    const body = submissionMarkdown(source, { ...form, originalAuthor: source.author });
    assert.match(body, /^## Craft Flow · Paper boat\n/);
    assert.match(body, /### (原作署名|Original author)\nStudio\n/);
    assert.match(body, /River Studio/);
    assert.match(body, /FFmpeg/);
    assert.match(body, /未测试|Not tested/);
    assert.match(body, /授权|License/);
    assert.doesNotMatch(body, /MIT|I agree|已同意|同意授权|\[x\]|\/home\/|private|secret-/);
    assert.equal(body.match(/^\x60{3}/gm).length, 2);
    const raw = body.match(/^\x60{3}json\n([\s\S]*?)\n\x60{3}$/m)[1];
    const exported = JSON.parse(raw);
    assert.equal(JSON.stringify(exported, null, 2), raw);
    assert.notEqual(exported.id, JSON.parse(source.text).id);
    assert.match(exported.id, /^community-[a-f0-9]{16}$/);
    assert.equal(exported.author, form.author);
    assert.equal(exported.zhName, form.name);
    assert.equal(exported.name, form.name);
    const imported = previewRecipe({ from: "import", text: raw }, {});
    assert.equal(imported.canSubmit, true);
    assert.equal(imported.text, raw + "\n");
    assert.deepEqual(source, before);
  });
}

test("Paid, script, unsupported or missing eligibility can only generate suggestions with no manifest", () => {
  const ui = panel("en");
  for (const flags of [{ paid: true }, { script: true }, { canSubmit: false }, { canSubmit: undefined }]) {
    const recipe = { ...projectRecipe(), ...flags, text: "do not even parse this" };
    assert.equal(ui.supportsSubmission(recipe), false);
    const body = ui.submissionMarkdown(recipe, { ...form, tests: "Local review pending." });
    assert.match(body, /Local review pending/);
    assert.doesNotMatch(body, /Not tested|do not even parse|\x60\x60\x60|schemaVersion|License/);
    if (flags.paid) assert.match(body, /charges/);
  }
});

test("Personal data, hidden fields and injected code fences cannot be copied as a submission", () => {
  const ui = panel("en");
  const recipe = projectRecipe();
  for (const value of ["name@domain.test", "/Users/alice/a.png", "C:\\work\\shot.png",
    "\\\\server\\docs", "www.example.com", "api_key=private", "password:secret", "github_pat_abc", "a".repeat(32),
    "１３８１２３４５６７８", "\u202eprivate", "\n\x60\x60\x60json\n", "<img src=x>"]) {
    for (const key of ["author", "name", "how", "use", "tests"]) {
      assert.throws(() => ui.submissionMarkdown(recipe, { ...form, [key]: value }), undefined, key);
    }
  }
  for (const patch of [{ description: "https://example.test" }, { token: "redacted" },
    { inputs: [{ label: "file:///bad/file" }] }, { description: "🎞".repeat(13000) }]) {
    const text = JSON.stringify({ ...JSON.parse(recipe.text), ...patch });
    assert.throws(() => ui.submissionMarkdown({ ...recipe, text }, form));
  }
});

test("Empty required fields and ineligible actions are rejected even after client-side edits", () => {
  const ui = panel("zh");
  for (const key of ["author", "name", "how", "use"]) {
    assert.throws(() => ui.submissionMarkdown(projectRecipe(), { ...form, [key]: " \n" }), /请填写/);
  }
  const recipe = projectRecipe();
  const flow = JSON.parse(recipe.text);
  flow.steps[0].action = "audio.music";
  assert.throws(() => ui.submissionMarkdown({ ...recipe, text: JSON.stringify(flow) }, form), /建议/);
});
