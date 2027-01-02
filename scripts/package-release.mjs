// Build the files for the Mac release. No GitHub writes or account access.
// npm run package:release -- OUTPUT_DIR demo-photo.jpg demo-clip.mp4
// npm run package:release -- --preview OUTPUT_DIR
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../", import.meta.url));
// Test bundles are built before any public links change. The release
// invocation still requires the actual published tag in both READMEs.
const local = process.argv[2] === "--local-preview";
const preview = local || process.argv[2] === "--preview";
const args = process.argv.slice(preview ? 3 : 2);
if (args.length !== (preview ? 1 : 3)) throw Error("Use --preview OUTPUT_DIR or supply OUTPUT_DIR, a sample JPEG and a sample MP4.");
const [dest, photo, clip] = args.map(arg => resolve(arg));
const source = name => readFileSync(join(root, name), "utf8");
const {version} = JSON.parse(source("package.json"));
assert.match(version, /^\d+\.\d+\.\d+$/);
const tag = "v"+version+(preview ? "-preview" : "");
assert.equal(preview, /preview/i.test(JSON.parse(source("plugin.json")).displayName),
  "Choose the release channel declared in plugin.json");
const run = (command,args) => execFileSync(command, args, {
  cwd:root, stdio:["ignore","pipe","inherit"], encoding:"utf8", timeout:120_000
}).trim();
const hash = data => createHash("sha256").update(data).digest("hex");
mkdirSync(dest, {recursive:true});
const tmp = mkdtempSync(join(dest, ".craft-flow-"));
try {
  const mac = run("/bin/bash", ["scripts/package-membership.sh",tmp]);
  const files = [];
  const expected = [];
  if (preview) {
    const name = "Craft-Flow-"+version+"-Mac-preview.zip";
    const archive = join(tmp, name);
    renameSync(mac,archive);
    files.push(archive);
    expected.push(name);
  } else {
    const demo = run(process.execPath, ["scripts/build-membership-page.mjs",mac,photo,clip]);
    files.push(mac,demo);
    expected.push("Craft-Flow-"+version+"-Mac.zip","Craft-Flow-Mac.html");
    const demoText = readFileSync(demo,"utf8");
    const payload = demoText.match(/data:application\/zip;base64,([a-z0-9+/=]+)"/i)?.[1];
    assert.ok(payload && readFileSync(mac).equals(Buffer.from(payload,"base64")), "Embedded installer mismatch");
    assert.ok(demoText.includes(hash(readFileSync(mac))) && !demoText.includes("{{"),"Invalid demo");
  }
  assert.deepEqual(files.map(f=>basename(f)),expected);
  for (const file of ["plugin.json","docs/FLOW_QUICKSTART.md","docs/flow-demo.html.in","README.md","docs/README.zh-CN.md"]) {
    assert.doesNotMatch(source(file),/Mac(?:OS)? (?:beta|测试版)|下载测试版|Download beta ZIP/i, "Stale Mac beta label in "+file);
  }
  const releases = "https://github.com/ZSeven-W/craft-flow/releases/";
  for (const guide of ["README.md","docs/README.zh-CN.md"]) {
    const text = source(guide);
    assert.ok(!text.includes(releases+"download/"+tag+"/Craft-Flow-"+version+"-Windows"), "Publish Windows previews separately");
    if (local) continue;
    assert.ok(text.includes(releases+"tag/"+tag+")"),"Check release tag in "+guide);
    for (const filename of expected) {
      assert.ok(text.includes(releases+"download/"+tag+"/"+filename+")"),"Check "+filename+" link in "+guide);
    }
  }
  const sums = join(tmp, "SHA256.txt");
  const sumLines = files.map(f => hash(readFileSync(f)) + "  " + basename(f));
  if (!preview) {
    const linuxZip = join(dest, "Craft-Flow-" + version + "-Linux.zip");
    const linuxStat = lstatSync(linuxZip, {throwIfNoEntry: false});
    if (linuxStat?.isFile()) sumLines.push(hash(readFileSync(linuxZip)) + "  " + basename(linuxZip));
  }
  writeFileSync(sums, sumLines.join("\n") + "\n");
  for (const file of [...files,sums]) renameSync(file,join(dest,basename(file)));
  console.log((local ? "Local QA only " : "Prepared ")+tag+" in "+dest);
} finally {
  rmSync(tmp,{recursive:true,force:true});
}
