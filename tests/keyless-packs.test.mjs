import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { validateAllRepoPacks, validatePackDir } from "../scripts/validate-flow-pack.mjs";
import { loadPlazaCatalog } from "../src/engines/plaza.mjs";
import { getRuntimeHealth } from "../src/engines/runtime-env.mjs";
import { discoverFlowPacks, executeFlowPack } from "../src/engines/workflows.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const health = getRuntimeHealth();

test("validateAllRepoPacks passes all bundled packs and registry.json with 0 errors", () => {
  const report = validateAllRepoPacks(ROOT);
  assert.equal(report.ok, true, `Validation errors:\n${report.errors.join("\n")}`);
  assert.ok(report.results.length >= 13, `Expected at least 13 packs, got ${report.results.length}`);
  const sticker = report.results.find((r) => r.id === "wechat-sticker-pack");
  const reel = report.results.find((r) => r.id === "flow-storyboard-reel");
  assert.ok(sticker && sticker.noApiKey === true && sticker.ok);
  assert.ok(reel && reel.noApiKey === true && reel.ok);
});

test("validatePackDir rejects paid API steps in noApiKey:true packs, non-HTTPS authorUrl, and private paths", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-val-neg-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  // 1. noApiKey:true pack smuggling paid nb3.extract step
  const badKeyless = path.join(tmp, "sneaky-keyless");
  fs.mkdirSync(badKeyless);
  fs.writeFileSync(
    path.join(badKeyless, "flow.json"),
    JSON.stringify({
      schemaVersion: 1,
      id: "sneaky-keyless",
      name: "Sneaky",
      zhName: "伪免Key",
      badge: "BAD",
      author: "Tester",
      version: "1.0.0",
      description: "Claims keyless while calling paid nb3.extract",
      noApiKey: true,
      runtime: "declarative",
      steps: [{ id: "s1", action: "nb3.extract", args: { prompt: "cat" } }],
    })
  );
  const r1 = validatePackDir(badKeyless);
  assert.equal(r1.ok, false);
  assert.ok(r1.errors.some((e) => /noApiKey:true.*nb3\.extract/i.test(e)));

  // 2. Non-HTTPS authorUrl & private path leak
  const badUrl = path.join(tmp, "bad-author-url");
  fs.mkdirSync(badUrl);
  fs.writeFileSync(
    path.join(badUrl, "flow.json"),
    JSON.stringify({
      schemaVersion: 1,
      id: "bad-author-url",
      name: "Bad URL",
      zhName: "非法链接",
      badge: "URL",
      author: "Tester",
      authorUrl: "javascript:alert(1)",
      version: "1.0.0",
      description: "Bad URL test",
      noApiKey: true,
      runtime: "script",
      entry: "run.py",
    })
  );
  fs.writeFileSync(path.join(badUrl, "run.py"), 'PATH = "/Users/leaked-dev/secret.png"\n');
  const r2 = validatePackDir(badUrl);
  assert.equal(r2.ok, false);
  assert.ok(r2.errors.some((e) => /authorUrl must be a valid https/i.test(e)));
  assert.ok(r2.errors.some((e) => /local path|private/i.test(e)));
});

test("Plaza catalog exposes keyless filter, noApiKey metadata, starter flowPrompts, and sanitized authorUrl", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cf-plaza-meta-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

  const catalog = await loadPlazaCatalog(dataDir, { cwd: ROOT });
  assert.ok(
    catalog.categories.some((c) => c.id === "keyless"),
    "Plaza categories must include 'keyless' filter"
  );
  const keylessPacks = catalog.packs.filter((p) => p.noApiKey === true);
  assert.ok(keylessPacks.length >= 2, "Expected at least 2 featured keyless packs");
  for (const id of ["wechat-sticker-pack", "flow-storyboard-reel"]) {
    const entry = catalog.packs.find((p) => p.id === id);
    assert.ok(entry, `Missing Plaza entry: ${id}`);
    assert.equal(entry.noApiKey, true);
    assert.equal(entry.builtin, true);
    assert.equal(entry.authorUrl, "https://github.com/ZSeven-W/craft-flow");
  }

  const discovered = discoverFlowPacks(dataDir, ROOT);
  for (const id of ["wechat-sticker-pack", "flow-storyboard-reel"]) {
    const wf = discovered.workflows.find((w) => w.id === id);
    assert.ok(wf, `Built-in workflow missing: ${id}`);
    assert.equal(wf.noApiKey, true);
    assert.equal(wf.usesCloudSteps, false);
    assert.ok(wf.flowPrompt && wf.enFlowPrompt, `Starter flowPrompt missing for ${id}`);
  }
});

test("wechat-sticker-pack slices chroma-green 4x2 (preserving interior green) and solid-white 2x2 sheets locally", {
  skip: !health.pythonPath || !health.pillowSupported,
}, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-sticker 原图 -"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const dataDir = path.join(tmp, "data");
  const projId = "proj_sticker_qa";
  fs.mkdirSync(path.join(dataDir, "projects", projId), { recursive: true });

  const greenSheet = path.join(tmp, "green_4x2.png");
  const whiteSheet = path.join(tmp, "white_2x2.png");
  execFileSync(health.pythonPath, [
    "-c",
    `
from PIL import Image, ImageDraw
import sys
g_out, w_out = sys.argv[1], sys.argv[2]

# 4x2 chroma-green sheet with interior green medallion on sticker #3
im = Image.new("RGB", (1200, 600), (0, 255, 0))
d = ImageDraw.Draw(im)
colors = [(232,84,50),(227,160,72),(82,138,214),(190,110,145),(220,130,80),(90,110,135),(210,85,95),(150,120,180)]
for i in range(8):
    cx = 150 + (i % 4) * 300
    cy = 150 + (i // 4) * 300
    d.ellipse((cx-80, cy-80, cx+80, cy+80), fill=colors[i], outline=(20,20,24), width=6)
    d.ellipse((cx-36, cy-24, cx-10, cy+4), fill=(255,255,255), outline=(20,20,24), width=3)
    d.ellipse((cx+10, cy-24, cx+36, cy+4), fill=(255,255,255), outline=(20,20,24), width=3)
    if i == 2:
        d.ellipse((cx-26, cy+20, cx+26, cy+52), fill=(25,215,55), outline=(20,20,24), width=3)
im.save(g_out)

# 2x2 solid white sheet with white eyes inside dark outlines
im2 = Image.new("RGB", (800, 800), (255, 255, 255))
d2 = ImageDraw.Draw(im2)
for i in range(4):
    cx = 200 + (i % 2) * 400
    cy = 200 + (i // 2) * 400
    d2.ellipse((cx-110, cy-110, cx+110, cy+110), fill=(232, 84, 50), outline=(18,18,22), width=8)
    d2.ellipse((cx-46, cy-30, cx-10, cy+10), fill=(255,255,255), outline=(18,18,22), width=4)
    d2.ellipse((cx+10, cy-30, cx+46, cy+10), fill=(255,255,255), outline=(18,18,22), width=4)
im2.save(w_out)
`,
    greenSheet,
    whiteSheet,
  ]);

  const pack = discoverFlowPacks(dataDir, ROOT).workflows.find((w) => w.id === "wechat-sticker-pack");
  assert.ok(pack);

  const run1 = await executeFlowPack({
    pack,
    rawInputs: {
      sheetPath: `"${greenSheet}"`,
      platformPreset: "wechat",
      bgMode: "auto",
      layout: "auto",
      outlinePx: null,
      paddingPct: "",
      packTitle: "QA Green 4x2",
    },
    dataDir,
    project: { id: projId, title: "QA", layers: [] },
    primitives: {},
  });
  assert.ok(run1.previewImagePath && fs.existsSync(run1.previewImagePath));
  const outDir1 = path.dirname(run1.previewImagePath);
  const manifest1 = JSON.parse(fs.readFileSync(path.join(outDir1, "manifest.json"), "utf8"));
  assert.equal(manifest1.bgMode, "green-screen");
  assert.equal(manifest1.stickerCount, 8);
  assert.equal(manifest1.allCompliant, true);
  assert.equal(manifest1.outlinePx, 4);
  assert.equal(manifest1.paddingPct, 8);
  assert.deepEqual(run1.outputs.filter((o) => o.kind === "file").map((o) => path.basename(o.path)),
    ["sticker-pack.zip", "qa-board.html", "manifest.json"]);
  assert.ok(run1.outputs.every((o) => fs.statSync(o.path).size > 0));
  assert.ok(fs.existsSync(path.join(outDir1, "cover_240x240.png")));
  assert.ok(fs.existsSync(path.join(outDir1, "tray_icon_50x50.png")));
  assert.ok(fs.existsSync(path.join(outDir1, "sticker-pack.zip")));
  const qaHtml = fs.readFileSync(path.join(outDir1, "qa-board.html"), "utf8");
  assert.ok(qaHtml.includes("data-bd=\"checker\"") && qaHtml.includes("Obsidian Dark"));

  // Verify interior green on #3 stayed opaque, corner is transparent, and tray is 50x50
  const checkJson = execFileSync(
    health.pythonPath,
    [
      "-c",
      `
import json, sys, zipfile
from PIL import Image
with zipfile.ZipFile(sys.argv[3]) as archive:
    assert archive.testzip() is None
    manifest = json.loads(archive.read("manifest.json"))
    assert set(archive.namelist()) == {"manifest.json", "cover_240x240.png", "tray_icon_50x50.png",
                                     *(record["file"] for record in manifest["stickers"])}
    assert all("path" not in record for record in manifest["stickers"])
st3 = Image.open(sys.argv[1]).convert("RGBA")
tray = Image.open(sys.argv[2]).convert("RGBA")
print(json.dumps({
  "st3_size": list(st3.size),
  "corner_a": st3.getpixel((3, 3))[3],
  "inner_green_a": st3.getpixel((120, 158))[3],
  "tray_size": list(tray.size),
}))
`,
      path.join(outDir1, "stickers", "03.png"),
      path.join(outDir1, "tray_icon_50x50.png"),
      path.join(outDir1, "sticker-pack.zip"),
    ],
    { encoding: "utf8" }
  );
  const metrics = JSON.parse(checkJson.trim());
  assert.deepEqual(metrics.st3_size, [240, 240]);
  assert.equal(metrics.corner_a, 0);
  assert.equal(metrics.inner_green_a, 255, "Exterior flood-fill must preserve interior green");
  assert.deepEqual(metrics.tray_size, [50, 50]);

  // Run 2: solid white corner flood-fill (must preserve white eyes inside circle!)
  const run2 = await executeFlowPack({
    pack,
    rawInputs: {
      sheetPath: whiteSheet,
      platformPreset: "telegram",
      bgMode: "auto",
      layout: "2x2",
      outlinePx: 0,
      paddingPct: 8,
    },
    dataDir,
    project: { id: projId, title: "QA White", layers: [] },
    primitives: {},
  });
  const outDir2 = path.dirname(run2.previewImagePath);
  const manifest2 = JSON.parse(fs.readFileSync(path.join(outDir2, "manifest.json"), "utf8"));
  assert.equal(manifest2.bgMode, "solid-corner");
  assert.equal(manifest2.stickerCount, 4);
  assert.equal(manifest2.stickers[0].width, 512);
  t.diagnostic(`WeChat ZIP ${fs.statSync(path.join(outDir1, "sticker-pack.zip")).size} bytes · ${run1.outputs.length} verified outputs`);
  await assert.rejects(executeFlowPack({
    pack, dataDir, primitives: {},
    project: { id: projId, sourceImagePath: greenSheet },
    rawInputs: { sheetPath: path.join(tmp, "missing sheet.png") },
  }), /missing sheet\.png/);
});

test("flow-storyboard-reel stitches video + still + BGM with captions, slates, -14 LUFS audio, contact sheet & chapters", {
  skip: !health.pythonPath || !health.pillowSupported || !health.ffmpegPath || !health.ffprobePath,
}, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-reel 分镜 -"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const dataDir = path.join(tmp, "data");
  const projId = "proj_reel_qa";
  fs.mkdirSync(path.join(dataDir, "projects", projId), { recursive: true });

  const clipMp4 = path.join(tmp, "shot1.mp4");
  const stillPng = path.join(tmp, "shot2.png");
  const bgmWav = path.join(tmp, "bgm.wav");

  // Deliberately shorter audio must not truncate the 2s clip, even with captions.
  // A silent final segment and looped background music exercise both audio paths.
  execFileSync(health.ffmpegPath, [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=#182030:s=320x180:r=30:d=2",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=0.4",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    clipMp4,
  ]);
  execFileSync(health.ffmpegPath, [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=220:duration=5",
    "-ar",
    "48000",
    "-ac",
    "2",
    bgmWav,
  ]);
  execFileSync(health.pythonPath, [
    "-c",
    `from PIL import Image, ImageDraw; import sys
im = Image.new("RGB", (1280, 720), (24, 26, 36))
ImageDraw.Draw(im).rounded_rectangle((160, 120, 1120, 600), radius=24, fill=(232, 84, 50))
im.save(sys.argv[1])`,
    stillPng,
  ]);

  const pack = discoverFlowPacks(dataDir, ROOT).workflows.find((w) => w.id === "flow-storyboard-reel");
  assert.ok(pack);

  const runRes = await executeFlowPack({
    pack,
    rawInputs: {
      clipPaths: `"${clipMp4}"\r\n'${stillPng}'`,
      bgmPath: `"${bgmWav}"`,
      aspect: "16:9",
      transition: "crossfade",
      transitionSec: "",
      stillDurationSec: 2.0,
      openingTitle: "CRAFT FLOW QA",
      openingSubtitle: "Zero API Key Local Mastering",
      captionsText: "Shot 01 · Video Clip\nShot 02 · Ken Burns Still",
      endCardText: "github.com/ZSeven-W/craft-flow",
      keepClipAudio: "true",
      bgmVolume: 0.3,
    },
    dataDir,
    project: { id: projId, title: "Reel QA", layers: [] },
    primitives: {},
  });

  assert.ok(runRes.videoPath && fs.existsSync(runRes.videoPath));
  assert.ok(runRes.previewImagePath && fs.existsSync(runRes.previewImagePath));
  const outDir = path.dirname(runRes.videoPath);
  const chapters = fs.readFileSync(path.join(outDir, "chapters.txt"), "utf8");
  assert.match(chapters, /^0:00 Intro · CRAFT FLOW QA/m);
  assert.match(chapters, /Shot 01 · Shot 01 · Video Clip/m);
  assert.match(chapters, /Outro · github\.com\/ZSeven-W\/craft-flow/m);

  assert.deepEqual(runRes.outputs.map((o) => path.basename(o.path)), ["reel.mp4", "contact_sheet.jpg", "chapters.txt"]);
  const metadata = JSON.parse(execFileSync(health.ffprobePath, [
    "-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", runRes.videoPath,
  ], { encoding: "utf8" }));
  const duration = Number(metadata.format.duration);
  assert.ok(duration > 6.55 && duration < 7.05, `Expected ~6.75s including full clip, got ${duration}`);
  assert.ok(Math.abs(runRes.durationSec - duration) < 0.01, "Script duration must reach the host timeline");
  assert.ok(metadata.streams.some((s) => s.codec_type === "audio"));
  assert.ok(metadata.streams.some((s) => s.codec_type === "video" && s.width === 1280 && s.height === 720));
  t.diagnostic(`Reel ${duration}s · ${fs.statSync(runRes.videoPath).size} bytes · ${runRes.outputs.length} verified outputs`);

  // Full decode integrity verification via FFmpeg
  execFileSync(health.ffmpegPath, ["-v", "error", "-i", runRes.videoPath, "-f", "null", "-"]);
});

test("Release file allowlist ships both keyless built-in Flow Packs", {
  skip: process.platform === "win32" || !fs.existsSync("/bin/bash"),
}, () => {
  const list = execFileSync("/bin/bash", ["scripts/package-membership.sh", "--files"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  for (const rel of [
    "dist/workflows/wechat-sticker-pack/flow.json",
    "dist/workflows/wechat-sticker-pack/run.py",
    "dist/workflows/flow-storyboard-reel/flow.json",
    "dist/workflows/flow-storyboard-reel/run.py",
  ]) {
    assert.ok(list.includes(rel), `Missing from release allowlist: ${rel}`);
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Built dist file missing: ${rel}`);
  }
});

const sourceScripts = ["wechat-sticker-pack", "flow-storyboard-reel"]
  .map((id) => path.join(ROOT, "src", "workflows", id, "run.py"));

test("Both standalone packs explain a missing Pillow dependency", { skip: !health.pythonPath }, () => {
  for (const entry of sourceScripts) {
    const result = spawnSync(health.pythonPath, ["-I", "-S", "-X", "utf8", entry, "--help"], {
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Pillow >= 9\.1/);
    assert.doesNotMatch(result.stderr, /Traceback/);
  }
});

test("Pack scripts handle nonstandard Windows fonts, Linux fontconfig, missing dependencies and non-UTF-8 diagnostics", {
  skip: !health.pythonPath || !health.pillowSupported,
}, () => {
  execFileSync(health.pythonPath, ["-B", "-c", String.raw`
import os, runpy, subprocess, sys
from unittest.mock import Mock, patch
for script in sys.argv[1:]:
    mod = runpy.run_path(script)
    font = Mock()
    font.getmask.side_effect = lambda text: text.encode("utf-8")
    win = os.path.join("D:/Example Root", "Fonts", "msyh.ttc")
    linux = "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc"
    custom = "/usr/share/fonts/Custom CJK/Example.ttf"
    match = subprocess.CompletedProcess([], 0, stdout=custom)
    for target in (win, linux, custom):
        with patch.dict(os.environ, {"SystemRoot":"D:/Example Root"}), \
             patch("shutil.which", return_value="fc-match"), \
             patch("subprocess.run", return_value=match), \
             patch("os.path.isfile", side_effect=lambda fp: fp == target), \
             patch.object(mod["ImageFont"], "truetype", return_value=font) as load:
            assert mod["load_font"](18, text="分镜") is font
            load.assert_called_once_with(target, 18)
    with patch("os.path.isfile", return_value=False), patch("shutil.which", return_value=None):
        try:
            mod["load_font"](18, text="分镜")
            raise AssertionError("Missing CJK font must not render tofu")
        except RuntimeError as exc:
            assert "Noto Sans CJK" in str(exc)
        if "find_bin" in mod:
            try:
                mod["find_bin"]("CRAFT_FLOW_FFPROBE", "ffprobe")
                raise AssertionError("Missing ffprobe should be actionable")
            except RuntimeError as exc:
                assert "CRAFT_FLOW_FFPROBE" in str(exc)
# Even a broken diagnostic byte must not mask the real result.
text = mod["run_cmd"]([sys.executable, "-c", "import sys;sys.stdout.buffer.write('分镜'.encode()+bytes([255]))"])
assert text == "分镜\ufffd"
`, ...sourceScripts]);
});

test("Pack scripts keep duplicate shots, exclude prior renders and reject partial explicit input", {
  skip: !health.pythonPath || !health.pillowSupported,
}, () => {
  execFileSync(health.pythonPath, ["-B", "-c", String.raw`
import os, runpy, sys
from unittest.mock import Mock, patch
sticker, reel = [runpy.run_path(path) for path in sys.argv[1:]]
a, b = [os.path.abspath(p) for p in ("第 1 镜.png", "old reel.mp4")]
proj = {
    "timeline": {"clips": [{"path": a}, {"path": b}, {"path": a}]},
    "videoClips": [{"path": b, "provider": "flow:flow-storyboard-reel"}],
    "latestPreviewPath": b, "layers": [{"path": a}],
    "workflowRuns": [{"workflowId": "wechat-sticker-pack", "previewImagePath": b}],
}
with patch("os.path.isfile", side_effect=lambda p: p in (a, b)):
    assert sticker["resolve_source_image"]({"project": proj}) == a
    for inputs in ({}, {"clipPaths": a + "\n" + a}):
        shots = reel["resolve_clips"]({"inputs": inputs, "project": proj})
        assert [c["path"] for c in shots] == [a, a]
    for text, reason in [("missing.png", "1"), (a + "\nmissing.png", "2"), ("\n".join([a] * 13), "12")]:
        try:
            reel["resolve_clips"]({"inputs": {"clipPaths": text}, "project": proj})
            raise AssertionError("Do not silently replace or discard explicit input")
        except RuntimeError as exc:
            assert reason in str(exc)
draw = Mock()
draw.textbbox.side_effect = lambda pos, text, font: (0, 0, len(text), 1)
assert reel["wrap_text"](draw, "一二三四五六七八", None, 4) == ["一二三四", "五六七八"]
assert reel["wrap_text"](draw, "123456789", None, 4) == ["1234", "5..."]
blank = sticker["Image"].new("RGBA", (96, 96))
assert not sticker["auto_slice_boxes"](blank, "auto")[0]
`, ...sourceScripts]);
});
