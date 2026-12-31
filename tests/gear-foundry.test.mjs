import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildMinimalScriptEnv, getRuntimeHealth } from "../src/engines/runtime-env.mjs";

const pack = fileURLToPath(new URL("../src/workflows/gear-foundry/", import.meta.url));
const groups = "blades ranged helms armor gloves boots shields rings amulets arcane".split(" ");
const health = getRuntimeHealth();
const skip = !health.pythonPath || !health.pillowSupported;
const run = (script, ...args) => execFileSync(health.pythonPath, ["-B", "-c", script, ...args],
  { env: buildMinimalScriptEnv(), encoding: "utf8" });

function fixture(t) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "cf gear 原图 "));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  const file = name => path.join(out, name);
  run(`
from PIL import Image, ImageDraw
from pathlib import Path
import sys
out = Path(sys.argv[1])
def sheet(name, row=1, cols=5, blank=False, clipped=False, repeated=False):
    # Transparent and green sheets, with holes that should remain transparent.
    bg = (0, 255, 0, 255) if row % 2 else (0, 0, 0, 0)
    im = Image.new("RGBA", (120 * cols, 240), bg)
    d = ImageDraw.Draw(im)
    for i in range(cols * 2):
        if blank and i == 7:
            continue
        x, y = i % cols * 120 + 60, i // cols * 120 + 60
        c = (200 - row * 10, 20, 105 if repeated else 100 + i * 10, 255)
        d.ellipse((x-38, y-38, x+38, y+38), fill=c)
        d.ellipse((x-18, y-18, x+18, y+18), fill=bg)
    if clipped:
        d.rectangle((0, 50, im.width-1, 55), fill="red")
    im.save(out / (name + ".png"))
for row, key in enumerate(sys.argv[2:]):
    sheet(key, row)
sheet("extra", cols=6)
sheet("blank", blank=True)
sheet("clipped", clipped=True)
sheet("repeated", repeated=True)
Image.new("RGB", (600, 240), "white").save(out / "opaque.png")
`, out, ...groups);
  const invoke = (...args) => spawnSync(health.pythonPath, ["-B", path.join(pack, "run.py"), ...args],
    { env: buildMinimalScriptEnv(), encoding: "utf8", timeout: 30_000 });
  const preSteps = Object.fromEntries(groups.map(key => [key, { path: file(key + ".png") }]));
  const context = () => {
    fs.writeFileSync(file("ctx.json"), JSON.stringify({
      preSteps, outputDir: out, resultPath: file("result.json"),
      inputs: { blades: file("blades.png") }, project: { latestPreviewPath: file("blades.png") },
    }));
    return invoke("--context", file("ctx.json"));
  };
  return { file, invoke, preSteps, context };
}

test("gear foundry validates one sheet without writing files and rejects broken grids", { skip }, t => {
  const { file, invoke } = fixture(t);
  const before = fs.readdirSync(file("."));
  for (const name of ["blades", "arcane"]) {
    const result = invoke("--check-sheet", file(name + ".png"));
    assert.equal(result.status, 0, result.stderr);
  }
  for (const name of ["extra", "blank", "clipped", "repeated", "opaque"]) {
    const result = invoke("--check-sheet", file(name + ".png"));
    assert.equal(result.status, 1, name + " must be rejected");
    assert.doesNotMatch(result.stderr, /Traceback/);
  }
  assert.deepEqual(fs.readdirSync(file(".")), before);
});

test("gear foundry cannot fall back to project files or return a partial export", { skip }, t => {
  const { file, preSteps, context } = fixture(t);
  const entry = preSteps.blades;
  delete preSteps.blades;
  assert.match(context().stderr, /blades.*缺少/);
  preSteps.blades = preSteps.arcane;
  assert.match(context().stderr, /重复/);
  preSteps.blades = entry;
  preSteps.arcane = { path: file("blank.png") };
  assert.match(context().stderr, /arcane.*空格/);
  assert.ok(!fs.existsSync(file("result.json")));
  assert.ok(!fs.existsSync(file("equipment")));
  assert.ok(!fs.readdirSync(file(".")).some(name => name.startsWith(".building-")));
});

test("gear foundry delivers 100 unique RGBA icons in order, lossless atlas, ZIP and offline gallery", { skip }, t => {
  const { file, context } = fixture(t);
  const result = context();
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(fs.readFileSync(file("result.json")));
  assert.ok(fs.existsSync(report.previewImagePath));
  assert.equal(report.outputs.length, 5);
  for (const output of report.outputs) assert.ok(fs.statSync(output.path).size > 0);
  run(`
import base64, io, json, sys, zipfile
from pathlib import Path
from PIL import Image
root = Path(sys.argv[1])
page = (root / "inventory.html").read_text(encoding="utf-8")
assert "default-src 'none'" in page and "https:" not in page and "http:" not in page
gallery = json.JSONDecoder().raw_decode(page.split("const items=", 1)[1])[0]
with zipfile.ZipFile(root / "equipment.zip") as z:
    assert len(z.namelist()) == 103 and z.testzip() is None
    data = json.loads(z.read("items.json"))
    atlas = Image.open(io.BytesIO(z.read(data["atlas"])))
    assert atlas.size == (2560, 2560)
    assert len(data["items"]) == len(gallery) == 100
    seen = set()
    for n, item in enumerate(data["items"]):
        row, col = divmod(n, 10)
        assert item["id"] == f"{sys.argv[2+row]}_{col+1:02d}" == gallery[n]["id"]
        assert item["file"] == "icons/" + item["id"] + ".png"
        binary = z.read(item["file"])
        assert binary == (root / item["file"]).read_bytes() == base64.b64decode(gallery[n]["png"])
        tile = Image.open(io.BytesIO(binary))
        assert tile.size == (256, 256) and tile.mode == "RGBA"
        assert tile.getpixel((128,128))[3] == 0
        x, y, x1, y1 = tile.getchannel("A").getbbox()
        assert min(x, y, 256-x1, 256-y1) >= 12
        frame = item["frame"]
        assert frame == dict(x=256*col, y=256*row, w=256, h=256)
        x, y = frame["x"], frame["y"]
        assert tile.tobytes() == atlas.crop((x, y, x+256, y+256)).tobytes()
        seen.add(tile.tobytes())
    assert len(seen) == 100
`, file("equipment"), ...groups);
  assert.match(context().stderr, /已有装备包/);
});
