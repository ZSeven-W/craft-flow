import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const data = fs.readFileSync(new URL("../src/ui/modules/plaza-frames.json", import.meta.url));
const gallery = JSON.parse(data);
const js = buildSync({
  stdin: { contents: 'export {renderPlazaPreview} from "./modules/plaza-previews"; export {initLocale} from "./i18n";',
    resolveDir: fileURLToPath(new URL("../src/ui", import.meta.url)) },
  bundle: true, write: false, format: "iife", globalName: "ui",
}).outputFiles[0].text;
const { renderPlazaPreview, initLocale } = runInNewContext(js + "\nui");

test("Each preview is a bounded local sequence of real WebP images with ordered shot times", () => {
  assert.ok(data.length < 512 * 1024);
  assert.deepEqual(gallery.map(p => p.id), ["community-before-after", "community-lookbook", "community-portrait",
    "community-product-tour", "community-storefront", "community-vertical-short"]);
  for (const p of gallery) {
    assert.match(p.sha256, /^[0-9a-f]{64}$/);
    assert.ok(p.seconds > 0 && p.width > 0 && p.height > 0 && p.frames.length >= 2);
    let last = 0;
    for (const frame of p.frames) {
      const image = Buffer.from(frame.webp, "base64");
      assert.equal(image.toString("ascii", 0, 4), "RIFF");
      assert.equal(image.toString("ascii", 8, 12), "WEBP");
      assert.equal(image.readUInt32LE(4) + 8, image.length);
      assert.ok(frame.at > last && frame.at < p.seconds);
      last = frame.at;
    }
  }
});

test("Only matching community content is illustrated, with no remote images or catalog HTML", () => {
  for (const p of gallery) {
    const source = { origin: "community", id: p.id, sha256: p.sha256, previewUrl: "https://example.invalid",
      frames: [{ webp: "untrusted" }], name: "<script>" };
    for (const change of [{ origin: "builtin" }, { id: "other" }, { sha256: undefined }, { sha256: "b".repeat(64) }, {localConflict:true}])
      assert.equal(renderPlazaPreview({ ...source, ...change }), "");
    for (const locale of ["en", "zh-CN"]) {
      initLocale(locale);
      const html = renderPlazaPreview(source);
      assert.ok(html.includes("data:image/webp;base64," + p.frames[0].webp));
      assert.equal(html.match(/data-flow-frame=/g).length, p.frames.length);
      assert.match(html, locale === "en" ? /Preview frames/ : /成片预览/);
      assert.doesNotMatch(html, /https?:|<script|untrusted|<video|<iframe/);
    }
  }
});
