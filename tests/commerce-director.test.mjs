import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { getRuntimeHealth, buildMinimalScriptEnv } from "../src/engines/runtime-env.mjs";

const script = fileURLToPath(new URL("../src/workflows/commerce-director/run.py", import.meta.url));
const health = getRuntimeHealth();
const skip = (!health.pillowSupported || !health.ffmpegPath || !health.ffprobePath)
  && "Requires Python with Pillow, FFmpeg and ffprobe";
const env = buildMinimalScriptEnv();

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cf-director-中文 空格-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const imagePath = path.join(root, "产品 hero.png");
  execFileSync(health.pythonPath, ["-B", "-c", `
import sys
from PIL import Image,ImageDraw
from pathlib import Path
hero=Path(sys.argv[1])
image=Image.new("RGBA",(256,256),(255,255,255,0))
ImageDraw.Draw(image).ellipse((45,24,200,222),"orange")
image.save(hero)
for i,color in enumerate(("red","green","blue")):
    pic=Image.new("RGB",(180,320),color)
    ImageDraw.Draw(pic).ellipse((42,122,85,184),"orange")
    pic.save(hero.parent/("scene%d.png"%(i+1)))
Image.new("RGB",(180,320),"white").save(hero.parent/"blank.png")
`, imagePath], { env, windowsHide: true });
  const steps = Object.fromEntries([1,2,3].map(i => [`scene${i}`, { path: path.join(root, `scene${i}.png`) }]));
  function invoke(args, input = "") {
    return spawnSync(health.pythonPath, ["-B", script, ...args], {
      input, env, encoding: "utf8", windowsHide: true, timeout: 120_000,
    });
  }
  function run(mode, preSteps, inputs = {}) {
    const outputDir = fs.mkdtempSync(path.join(root,"结果-"));
    const ctx = path.join(outputDir, "context.json");
    const resultPath = path.join(outputDir, "result.json");
    fs.writeFileSync(ctx, JSON.stringify({ outputDir, resultPath, inputs: { mode, imagePath, ...inputs }, preSteps }));
    const result = invoke(["--context", ctx]);
    return { ...result, outputDir, resultPath };
  }
  return { root, imagePath, steps, invoke, run };
}

test("commerce director: reject bad scenes, overlong copy and missing paid music without a partial result", { skip }, t => {
  const { root, imagePath, steps, invoke, run } = fixture(t);
  const ready = invoke(["--preflight"], JSON.stringify({ imagePath }));
  assert.equal(ready.status, 0, ready.stderr);
  assert.match(invoke(["--preflight"], JSON.stringify({ imagePath, title: "A".repeat(140) })).stderr, /Shorten/);
  assert.equal(invoke(["--check-sheet", steps.scene1.path]).status, 0);
  assert.match(invoke(["--check-sheet", imagePath]).stderr, /portrait scene/);
  assert.match(invoke(["--check-sheet", path.join(root, "blank.png")]).stderr, /blank/);
  for (const r of [run("ai", {}), run("ai", {scene1: steps.scene1}), run("ai", steps, {lyria: true})]) {
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /Expected scene1|Missing requested music/);
    assert.deepEqual(fs.readdirSync(r.outputDir), ["context.json"]);
  }
});

test("commerce director: single photo and supplied scenes produce verified vertical ads, music and shot lists", { skip }, t => {
  const { run, steps } = fixture(t);
  function check(result, source, music) {
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(fs.readFileSync(result.resultPath, "utf8"));
    assert.equal(report.durationSec, 8);
    assert.equal(report.nextModule, "timeline");
    // Python Path.resolve() expands the Windows runner's short TEMP alias.
    const actualDir = fs.realpathSync.native(result.outputDir);
    assert.equal(report.videoPath, path.join(actualDir, "spot.mp4"));
    assert.equal(report.previewImagePath, path.join(actualDir, "storyboard.jpg"));
    for (const item of report.outputs) {
      assert.equal(path.dirname(item.path), actualDir);
      assert.ok(fs.statSync(item.path).size > 100);
    }
    const read = name => fs.readFileSync(path.join(result.outputDir, name));
    const board = JSON.parse(read("storyboard.json"));
    assert.deepEqual(board.shots.map(s => s.source), source);
    assert.deepEqual(board.shots.map(s => [s.startSec, s.endSec]), [[0,2],[2,5],[5,8]]);
    assert.equal(board.soundtrack, music);
    assert.ok(read("score.wav").subarray(1024).some(v => v !== 0));
    const probe = JSON.parse(execFileSync(health.ffprobePath, [
      "-v", "error", "-show_streams", "-of", "json", report.videoPath
    ], { env, windowsHide: true }));
    const [v, a] = probe.streams;
    assert.deepEqual([v.codec_name, v.width, v.height, v.nb_frames, a.codec_name], ["h264",720,1280,"240","aac"]);
    for (const track of [v,a]) assert.ok(Math.abs(Number(track.duration)-8) < .05);
  }
  const local = run("local", {});
  check(local, Array(3).fill("imagePath"), "local-120bpm");
  // Exercise pre-rendered input handling. This test never requests a model.
  const score = {path: path.join(local.outputDir, "score.wav")};
  const supplied = run("ai", { ...steps, score }, { lyria: true });
  check(supplied, ["scene1","scene2","scene3"], "score");
  const pixels = execFileSync(health.ffmpegPath, [
    "-v", "error", "-i", path.join(supplied.outputDir, "storyboard.jpg"),
    "-vf", "scale=3:1:flags=area", "-pix_fmt", "rgb24", "-f", "rawvideo", "-",
  ], { env, windowsHide: true });
  for (const i of [0,1,2]) assert.ok(pixels[i*3+i] > 90, "shot order differs from supplied scenes");
});
