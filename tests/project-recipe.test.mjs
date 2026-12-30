import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { projectRecipe, recipeKinds } from "../src/engines/project-recipe.mjs";
import { executeFlowPack, preflightFlowPack } from "../src/engines/workflows.mjs";
import { getRuntimeHealth } from "../src/engines/runtime-env.mjs";
import { buildSceneTimelineVideo, renderParallaxVideo } from "../src/engines/compositor.mjs";
import { validatePackDir } from "../scripts/validate-flow-pack.mjs";

function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cf-project-recipe-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const identity = { id: "community-sample", name: "Sample", author: "Artist" };
const privateText = "secret-private";
const snapshot = {
  id: privateText, title: privateText, promptNote: privateText, mode: "svg",
  sourceImagePath: "/Users/secret-private/source.png", svgPath: "editable.svg",
  svgPrompt: privateText, svgAspectRatio: "9:16",
  layers: [
    { path: "edit.png", history: ["C:\\Users\\secret-private\\layer_00_tree_m37sjr.png"] },
    { path: "/home/secret-private/layer_01_sky_m37sjr.png" },
  ],
  stickers: [{ path: "secret-private.png" }, {}, {}], stickerSheetPath: "secret-private/sticker_sheet_m37sjr.png",
  parallaxVideos: [
    { path: "first.mp4", motion: "orbit" },
    { path: "secret-private.mp4", motion: "dolly-in", fps: 60, durationSec: 2, intensity: 0.7 },
  ],
  timeline: {
    transitionSec: 0,
    bgmPath: "secret-private.mp3",
    voicePath: "secret-private.wav",
    clips: [
      { id: privateText, label: privateText, path: "secret-private.png", motion: "pan-right", durationSec: 3.5 },
      { path: "secret-private.mp4", motion: "zoom-out", durationSec: 8, trimStart: 1, trimEnd: 4, muteAudio: true },
    ],
  },
};
const packFor = manifest => ({ ...manifest, valid: true, source: "workspace" });

test("only recorded operations are offered, with a valid active mode first", () => {
  for (const project of [null, {}, {
    mode: "extract", sourceImagePath: "image.png", svgPath: "editable.svg", svgPrompt: "",
    stickers: [{ path: "one.png" }], parallaxVideos: [], timeline: { clips: [] },
    layers: [{ path: "bg.png" }, { path: "front.png" }],
  }, {
    mode: "parallax", layers: [{ path: "layer_00_bg_a.png" }, { path: "layer_01_person_b.png" }],
  }]) {
    assert.deepEqual(recipeKinds(project), []);
    assert.throws(() => projectRecipe(project), /没有可提取/);
  }
  assert.deepEqual(recipeKinds(snapshot), ["svg", "timeline", "parallax", "stickers", "extract"]);
  assert.equal(projectRecipe(snapshot).kind, "svg");
  assert.throws(() => projectRecipe(snapshot, { kind: "video" }), /没有可提取/);
  assert.throws(() => projectRecipe({ timeline: { clips: [{ path: "one.png" }, {}] } }), /缺失素材/);
});

test("every template passes single-file validation, omits private data and declares its actual cost", t => {
  const dir = path.join(sandbox(t), identity.id);
  fs.mkdirSync(dir);
  const original = structuredClone(snapshot);
  for (const kind of recipeKinds(snapshot)) {
    const result = projectRecipe(snapshot, { ...identity, kind });
    assert.doesNotMatch(JSON.stringify(result), /secret-private|layer_01|m37sjr|editable\.svg|edit\.png|\/home\/|Users/);
    const { manifest } = result;
    assert.equal(manifest.runtime, "declarative");
    assert.equal(manifest.steps.length, 1);
    assert.equal(manifest.projectScope, kind === "parallax" ? "active" : "new");
    assert.equal(manifest.noApiKey, kind === "timeline" || kind === "parallax");
    assert.equal(manifest.community, true);
    fs.writeFileSync(path.join(dir, "flow.json"), JSON.stringify(manifest));
    const report = validatePackDir(dir);
    assert.deepEqual(report.errors, []);
    assert.equal(report.fileCount, 1);
  }
  assert.deepEqual(snapshot, original);
});

test("timeline preserves hard cuts, trims and mute flags and requires every replacement", async t => {
  const dataDir = sandbox(t);
  const { manifest, notes } = projectRecipe(snapshot, { kind: "timeline" });
  assert.match(notes.join(" "), /配乐和旁白/);
  assert.match(notes.join(" "), /裁切/);
  const pack = packFor(manifest);
  const shot1 = path.join(dataDir, "new.png");
  const shot2 = path.join(dataDir, "new.mp4");
  assert.throws(() => preflightFlowPack({ pack, dataDir, rawInputs: { shot1 } }), /shot2/);
  await executeFlowPack({
    pack, rawInputs: { shot1, shot2 }, dataDir, project: { id: "destination" },
    primitives: { "timeline.render": ({ args }) => {
      assert.equal(args.transitionSec, 0);
      assert.deepEqual(args.clips, [
        { id: "shot1", label: "Shot 1", path: shot1, motion: "pan-right", durationSec: 3.5 },
        { id: "shot2", label: "Shot 2", path: shot2, motion: "zoom-out", durationSec: 3, trimStart: 1, trimEnd: 4, muteAudio: true },
      ]);
    } },
  });
  const silent = projectRecipe({ timeline: { ...snapshot.timeline, preserveClipAudio: false } });
  assert.ok(silent.manifest.steps[0].args.clips.every(c => c.muteAudio === true));
});

test("invalid enum fields never escape through template settings or notices", () => {
  const malicious = "{{project.secret-private}}";
  const project = {
    ...snapshot, svgAspectRatio: malicious, parallaxVideos: [{ path: "x", motion: malicious, intensity: malicious }],
    timeline: { transitionSec: malicious, clips: [{ path: "x", motion: malicious, durationSec: malicious }] },
  };
  for (const kind of recipeKinds(project)) assert.ok(!JSON.stringify(projectRecipe(project, { kind })).includes(privateText));
  assert.equal(projectRecipe(project, { kind: "timeline" }).manifest.steps[0].args.clips[0].durationSec, 4);
  assert.equal(projectRecipe(project, { kind: "parallax" }).manifest.steps[0].args.intensity, 1);
});

test("generation templates substitute fresh inputs without inheriting global assets or contacting APIs", async t => {
  const dataDir = sandbox(t);
  for (const [kind, action, expected] of [
    ["svg", "nb3.svg", { aspectRatio: "9:16" }],
    ["extract", "nb3.extract", { layerCount: 2, aspectRatio: "auto" }],
    ["stickers", "nb3.stickers", { count: 3, style: "handdrawn" }],
  ]) {
    const pack = packFor(projectRecipe(snapshot, { kind }).manifest);
    assert.throws(() => preflightFlowPack({ pack, dataDir }), /缺少必填/);
    const imagePath = kind === "extract" ? path.join(dataDir, "replacement.png") : "";
    const prompt = kind === "extract" ? "" : "A new theme";
    let dispatched = false;
    await executeFlowPack({
      pack, dataDir, project: { id: "destination" }, rawInputs: { prompt, imagePath, style: "handdrawn" },
      primitives: { [action]: ({ args }) => {
        dispatched = true;
        assert.deepEqual(args, { ...expected, imagePath, prompt, useIngredients: false });
      } },
    });
    assert.ok(dispatched);
  }
  const fromImage = projectRecipe({ svgPath: "layered_m37sjr.svg", sourceImagePath: "photo.png" });
  assert.equal(fromImage.manifest.inputs.find(i => i.type === "image").required, true);
});

function solidFrame(bin, dir, color) {
  const file = path.join(dir, color + ".png");
  execFileSync(bin, ["-v", "error", "-nostdin", "-f", "lavfi", "-i", "color=c=" + color + ":s=160x100", "-frames:v", "1", file]);
  return file;
}

test("a remixed two-shot recipe renders replacement frames in order with a crossfade", async t => {
  const { ffmpegPath } = getRuntimeHealth();
  if (!ffmpegPath) return t.skip("FFmpeg unavailable");
  const dataDir = sandbox(t);
  const { manifest } = projectRecipe({ timeline: {
    clips: [{ path: "absent.png", durationSec: 1, motion: "pan-left" }, { path: "gone.png", durationSec: 1, motion: "zoom-in" }],
    transitionSec: 0.2,
  } }, identity);
  const outMp4Path = path.join(dataDir, "render.mp4");
  const result = await executeFlowPack({
    pack: packFor(manifest), dataDir, project: { id: "destination" },
    rawInputs: { shot1: solidFrame(ffmpegPath, dataDir, "red"), shot2: solidFrame(ffmpegPath, dataDir, "blue") },
    primitives: { "timeline.render": async ({ args }) => {
      const video = await buildSceneTimelineVideo({ ...args, outMp4Path });
      return { videoPath: video.outPath, durationSec: video.durationSec };
    } },
  });
  assert.ok(Math.abs(result.durationSec - 1.8) < 0.12, "duration " + result.durationSec);
  const frame = sec => execFileSync(ffmpegPath, ["-v", "error", "-nostdin", "-ss", sec, "-i", result.videoPath,
    "-frames:v", "1", "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  assert.ok(frame("0.2")[0] > 180);
  assert.ok(frame("1.5")[2] > 180);
});

test("parallax takes the latest motion and renders a different project's visible layers", async t => {
  const { manifest } = projectRecipe(snapshot, { kind: "parallax" });
  assert.deepEqual(manifest.steps[0].args, { motion: "dolly-in", intensity: 0.7, fps: 60, durationSec: 2 });
  const { ffmpegPath, pillowSupported, ffprobePath } = getRuntimeHealth();
  if (!ffmpegPath || !pillowSupported || !ffprobePath) return t.skip("FFmpeg, FFprobe and Pillow required");
  const dataDir = sandbox(t);
  const layers = ["red", "blue"].map(color => ({ path: solidFrame(ffmpegPath, dataDir, color), visible: true }));
  const result = await executeFlowPack({
    pack: packFor(manifest), dataDir, project: { id: "active", canvasWidth: 160, canvasHeight: 100, layers },
    primitives: { "compositor.parallax": async ({ args, project }) => {
      const video = await renderParallaxVideo(project, path.join(dataDir, "parallax.mp4"), args);
      return { videoPath: video.outPath };
    } },
  });
  const info = execFileSync(ffprobePath, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=nb_frames,width,height", "-of", "json", result.videoPath]);
  const [video] = JSON.parse(info).streams;
  assert.deepEqual([video.width, video.height, Number(video.nb_frames)], [160, 100, 120]);
});
