import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.length !== 1 || !args[0] || args[0].startsWith("--")) {
  throw new Error("Usage: node scripts/package-linux.mjs OUTDIR");
}
const dest = path.resolve(args[0]);
const env = {PATH: process.env.PATH, TZ: "UTC", LC_ALL: "C", COPYFILE_DISABLE: "1"};
const run = (command, params, opts = {}) => execFileSync(command, params, {
  cwd: root, env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 30_000, stdio: "pipe", ...opts,
});

const files = new Map(run("bash", ["scripts/package-membership.sh", "--files"]).trim().split("\n").map(line => {
  const [name, source = name] = line.split(" ");
  return [name, source === "docs/FLOW_QUICKSTART.md" ? "docs/LINUX_QUICKSTART.md" : source];
}));
files.set("dist/linux/flow-ui.py", "dist/linux/flow-ui.py");

const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
assert.match(version, /^\d+\.\d+\.\d+$/);
const archive = path.join(dest, `Craft-Flow-${version}-Linux.zip`);

function releaseBytes(name, source) {
  for (const input of [name, source]) {
    assert.ok(input.split("/").every(part => /^[a-z0-9_-][a-z0-9_.-]*$/i.test(part)), "Invalid release path");
  }
  const file = path.join(root, ...source.split("/"));
  assert.ok(!fs.lstatSync(file).isSymbolicLink(), "Refusing a symlink in " + source);
  const data = fs.readFileSync(file);
  if (name === "plugin.json") {
    const manifest = JSON.parse(data.toString("utf8"));
    assert.equal(manifest.name, "craft-flow");
    assert.equal(manifest.version, version);
    manifest.displayName = "Craft Flow (Linux)";
    manifest.description = "Craft Flow for Antigravity on GNU/Linux (Ubuntu). Use Google Flow credits in regular Chrome with AT-SPI2 accessibility, or use local studio editing, Flow Packs, and manual import.";
    return Buffer.from(JSON.stringify(manifest, null, 2) + "\n");
  }
  return data;
}

fs.mkdirSync(dest, {recursive: true});
const stage = fs.mkdtempSync(path.join(os.tmpdir(), "cf-linux-pkg-"));
try {
  const pkgRoot = path.join(stage, "craft-flow");
  for (const [name, source] of files.entries()) {
    const outPath = path.join(pkgRoot, ...name.split("/"));
    fs.mkdirSync(path.dirname(outPath), {recursive: true});
    const bytes = releaseBytes(name, source);
    fs.writeFileSync(outPath, bytes, {mode: name.endsWith(".py") ? 0o755 : 0o644});
  }
  const tempZip = path.join(dest, `.Craft-Flow-${version}-Linux.zip.tmp`);
  fs.rmSync(tempZip, {force: true});
  run("zip", ["-rq", "-X", tempZip, "craft-flow"], {cwd: stage});
  fs.renameSync(tempZip, archive);
  const sha = crypto.createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
  fs.writeFileSync(path.join(dest, "SHA256.txt"), `${sha}  ${path.basename(archive)}\n`, "utf8");
  console.log(`[craft-flow linux] ${archive} (${sha})`);
} finally {
  fs.rmSync(stage, {recursive: true, force: true});
}
