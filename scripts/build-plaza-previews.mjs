// Optional maintainer step. Use reviewed, distributable examples rendered
// locally with the specified manifests. Normal builds use the checked-in JSON.
// node scripts/build-plaza-previews.mjs ../craft-flow-community /path/to/example-mp4s
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const [repo, folder] = process.argv.slice(2);
assert(repo && folder, "Expected a community checkout and a directory of rendered example videos");
const registry = JSON.parse(fs.readFileSync(path.join(repo, "registry.json")));
const previews = [];
const digest = data => createHash("sha256").update(data).digest("hex");
for (const slug of ["before-after", "lookbook", "portrait", "product-tour", "storefront", "vertical-short"]) {
  const id = "community-" + slug;
  const { sha256 } = registry.packs.find(p => p.id === id);
  const raw = fs.readFileSync(path.join(repo, "packs", id, "flow.json"));
  assert.equal(digest(raw), sha256);
  const flow = JSON.parse(raw);
  assert(flow.id === id && flow.steps.length === 1 && flow.steps[0].action === "timeline.render");
  const { width, height, clips, transitionSec } = flow.steps[0].args;
  const video = path.resolve(folder, id + ".mp4");
  assert(fs.lstatSync(video).isFile());
  const { streams } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-protocol_whitelist", "file",
    "-show_streams", "-of", "json", video]));
  assert(streams.length === 1 && streams[0].codec_name === "h264" &&
    streams[0].width === width && streams[0].height === height);
  const value = raw => typeof raw === "number" ? raw : flow.inputs.find(i => raw === "{{inputs." + i.id + "}}").default;
  let start = 0;
  const frames = clips.map(({ durationSec }, index) => {
    const length = value(durationSec);
    const at = +(start + length / 2).toFixed(3);
    start += length - (index + 1 < clips.length ? value(transitionSec) : 0);
    const png = execFileSync("ffmpeg", ["-nostdin", "-loglevel", "error", "-protocol_whitelist", "file",
      "-ss", String(at), "-i", video, "-frames:v", "1", "-vf", "scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos",
      "-c:v", "png", "-f", "image2pipe", "pipe:1"], {maxBuffer: 2 ** 21});
    const image = execFileSync("cwebp", ["-quiet", "-q", "84", "-metadata", "none", "-o", "-", "--", "-"], {input: png});
    assert(image.length > 100 && image.length < 64000 && image.toString("ascii", 8, 12) === "WEBP");
    return { at, webp: image.toString("base64") };
  });
  assert(Math.abs(Number(streams[0].duration) - start) <= 0.05, id + " does not match its default timeline");
  previews.push({ id, sha256, width, height, seconds: +start.toFixed(3), frames });
  console.log(id, width, height, start.toFixed(1), frames.length, sha256);
}
const json = JSON.stringify(previews, null, 2) + "\n";
assert(json.length < 512 * 1024, "Keep the offline gallery under 512 KiB");
fs.writeFileSync(new URL("../src/ui/modules/plaza-frames.json", import.meta.url), json);
