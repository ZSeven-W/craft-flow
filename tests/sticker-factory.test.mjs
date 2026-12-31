import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { getRuntimeHealth } from "../src/engines/runtime-env.mjs";

const entry = fileURLToPath(new URL("../src/workflows/sticker-factory/run.py", import.meta.url));
const python = getRuntimeHealth().pythonPath || (process.platform === "win32" ? "python" : "python3");
const invoke = (...args) => spawnSync(python, ["-B", "-X", "utf8", ...args], { encoding: "utf8" });
const success = res => assert.equal(res.status, 0, res.stderr || res.error?.message);
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));

// Synthetic fixtures with odd dimensions, faint alpha noise and a disconnected prop.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "craft 表情 "));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  success(invoke("-c", `
import sys
from pathlib import Path
from PIL import Image, ImageDraw
root = Path(sys.argv[1])
for i in range(4):
    art = Image.new("RGBA", (519,345))
    d = ImageDraw.Draw(art)
    for j in range(6):
        x, y = 173*(j%3), 172*(j//3)
        d.ellipse((x+24,y+20,x+148,y+136), fill=(10*(i*6+j+1),130,100,254))
        d.rectangle((x+15,y+140,x+26,y+152), fill=(255,235,10,255))
    d.point((173,24), fill=(0,0,0,1))
    art.save(root / f"sheet{i+1}.png")
art.convert('RGB').save(root / 'rgb.png')
Image.new("RGBA", art.size, 'white').save(root / 'opaque.png')
art.crop((0,0,519,172)).save(root / 'wrong-grid.png')
bad=art.copy()
bad.paste((0,0,0,0),(0,0,173,172))
bad.save(root / 'empty.png')
bad=art.copy()
bad.paste(art.crop((0,0,173,172)), (173,0))
bad.save(root / 'duplicate.png')
bad=art.copy()
ImageDraw.Draw(bad).rectangle((145,90,195,120), fill='blue')
bad.save(root / 'cross.png')
art.putpixel((0,0),(1,2,3,1))
art.save(root / 'corner.png')
`, root));
  const context = path.join(root, "context.json");
  const preSteps = {};
  for (let i=1; i<=4; i++) preSteps["sheet"+i] = { path:path.join(root, `sheet${i}.png`) };
  const resultPath = path.join(root, "result.json");
  function run() {
    fs.writeFileSync(context, JSON.stringify({ preSteps, resultPath, outputDir: root }));
    return invoke(entry, "--context", context);
  }
  return { root, run, preSteps, resultPath };
}

test("sticker-factory preserves order, detached props, transparent margins, and portable ZIP contents", t => {
  const { root, run, resultPath } = fixture(t);
  success(run());
  const result = read(resultPath);
  assert.ok(fs.existsSync(result.previewImagePath));
  const find = ext => result.outputs.find(o => o.path.endsWith(ext)).path;
  const manifest = read(find("manifest.json"));
  assert.equal(manifest.stickerCount, 24);
  assert.equal(manifest.visualReviewRequired, true);
  assert.equal(manifest.captionApplied, false);
  assert.deepEqual(manifest.sources.map(row => row.id), ["sheet1","sheet2","sheet3","sheet4"]);
  assert.ok(!JSON.stringify(manifest).includes(JSON.stringify(root).slice(1,-1)));
  for (const bg of ["light","dark"]) {
    for (const side of [50,120,240]) assert.ok(fs.existsSync(find(`${bg}-${side}.png`)));
  }
  success(invoke("-c", `
import sys, json, zipfile, hashlib, io
from PIL import Image
with zipfile.ZipFile(sys.argv[1]) as z:
    assert len(z.namelist()) == 27 and z.testzip() is None
    m=json.loads(z.read('manifest.json'))
    for pos, item in enumerate(m["stickers"], 1):
        assert item["index"] == pos and item["file"].startswith(f"{pos:02}_")
        data=z.read('stickers/'+item["file"])
        assert len(data)<=500000 and hashlib.sha256(data).hexdigest()==item["sha256"]
        im=Image.open(io.BytesIO(data))
        assert im.size==(240,240) and im.mode=="RGBA"
        x,y,r,b=im.getchannel("A").getbbox()
        assert min(x,y,240-r,240-b)>=3 and abs(im.getpixel((120,120))[0]-10*pos)<=2
        assert im.crop((0,191,50,240)).getchannel('G').getextrema()[1] > 200
    for name, side in [('icon.png',50),('cover.png',240)]:
        data=z.read(name)
        assert hashlib.sha256(data).hexdigest()==m['assets'][name]
        assert Image.open(io.BytesIO(data)).size==(side,side)
`, find(".zip")));
  assert.notEqual(run().status, 0, "do not overwrite a previous run");
});

test("sticker-factory rejects malformed sheets in preflight before producing a partial album", t => {
  const { root, preSteps, run, resultPath } = fixture(t);
  success(invoke(entry, "--check-sheet", preSteps.sheet1.path));
  for (const bad of ["rgb", "opaque", "empty", "wrong-grid", "duplicate", "cross", "corner"]) {
    const checked = invoke(entry, "--check-sheet", path.join(root,bad+".png"));
    assert.notEqual(checked.status, 0, bad);
    assert.doesNotMatch(checked.stderr, /Traceback/);
  }
  assert.match(invoke(entry, "--check-sheet", preSteps.sheet1.path, preSteps.sheet1.path).stderr, /重复/);
  preSteps.sheet4 = preSteps.sheet1;
  assert.match(run().stderr, /重复/);
  delete preSteps.sheet4;
  assert.match(run().stderr, /缺少 sheet4/);
  assert.equal(fs.existsSync(resultPath), false);
  assert.equal(fs.existsSync(path.join(root, "stickers-24")), false);
});
