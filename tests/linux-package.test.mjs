import test from "node:test";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {execFileSync, spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const supported = ["bash", "unzip"].every(cmd => !spawnSync(cmd, ["--version"], {stdio: "ignore"}).error) &&
  (!spawnSync("zip", ["-v"], {stdio: "ignore"}).error || !spawnSync("python3", ["--version"], {stdio: "ignore"}).error);

test("Linux quick start documents both Ubuntu and Arch Linux prerequisites and PKGBUILD", () => {
  const guide = fs.readFileSync(path.join(root, "docs", "LINUX_QUICKSTART.md"), "utf8");
  const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
  assert.ok(guide.startsWith(`# Craft Flow · GNU/Linux (Ubuntu & Arch Linux) ${version}\n`));
  assert.match(guide, /Antigravity App 2\.34\.0/);
  assert.match(guide, /pacman -S python python-gobject at-spi2-core/);
  assert.match(guide, /google-chrome-stable/);
  assert.match(guide, /python3-gi gir1\.2-atspi-2\.0 at-spi2-core/);
  assert.match(guide, /kdialog/);
  assert.match(guide, /zenity/);
  assert.match(guide, /packaging\/arch\/PKGBUILD/);
  assert.match(guide, /verify-linux\.sh/);
});

test("Arch Linux PKGBUILD and install script have valid bash syntax and match package.json version", {
  skip: process.platform === "win32" || !fs.existsSync("/bin/bash"),
}, () => {
  const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
  const pkgbuildPath = path.join(root, "packaging/arch/PKGBUILD");
  const installPath = path.join(root, "packaging/arch/craft-flow.install");
  const verifyPath = path.join(root, "scripts/verify-linux.sh");
  const pkgbuild = fs.readFileSync(pkgbuildPath, "utf8");
  assert.match(pkgbuild, new RegExp(`^pkgver=${version.replaceAll(".", "\\.")}$`, "m"));
  assert.match(pkgbuild, /python-gobject/);
  assert.match(pkgbuild, /at-spi2-core/);
  for (const script of [pkgbuildPath, installPath, verifyPath]) {
    execFileSync("/bin/bash", ["-n", script], {stdio: "pipe"});
  }
});

test("Linux package builds deterministic ZIP for Ubuntu & Arch, validates isolated startup and preserves last good archive", {
  skip: !supported,
}, t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-linux-package-"));
  t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
  const cwd = path.join(tmp, "checkout");
  const dest = path.join(tmp, "Linux Release");
  const home = path.join(tmp, "empty-home");
  for (const dir of [home, cwd]) fs.mkdirSync(dir);
  const env = {HOME: home, USERPROFILE: home, PATH: process.env.PATH};
  const run = (cmd, ...args) => execFileSync(cmd, args, {cwd, env, stdio: "pipe", encoding: "utf8", timeout: 60_000}).trim();
  for (const name of [
    "plugin.json", "package.json", "mcp_config.json", "LICENSE", "assets", "dist", "skills",
    "docs/LINUX_QUICKSTART.md", "docs/FLOW_PACK_AUTHORING.md",
    "scripts/package-membership.sh", "scripts/package-linux.mjs", "scripts/verify-linux.sh",
  ]) {
    fs.cpSync(path.join(root, name), path.join(cwd, name), {
      recursive: true,
      filter: src => path.basename(src) !== "windows",
    });
  }
  fs.mkdirSync(path.join(cwd, "dist/linux"), {recursive: true});
  fs.copyFileSync(path.join(root, "native/linux/flow-ui.py"), path.join(cwd, "dist/linux/flow-ui.py"));
  fs.chmodSync(path.join(cwd, "dist/linux/flow-ui.py"), 0o755);
  fs.writeFileSync(path.join(cwd, "dist/.env"), "skip");

  const pack = (...params) => run(process.execPath, "scripts/package-linux.mjs", ...params);
  const version = JSON.parse(fs.readFileSync(path.join(cwd, "package.json"), "utf8")).version;
  const zip = pack(dest);
  assert.equal(zip, path.join(dest, `Craft-Flow-${version}-Linux.zip`));
  const bytes = fs.readFileSync(zip);
  const sums = path.join(dest, "SHA256.txt");
  const expectedDigest = createHash("sha256").update(bytes).digest("hex") + "  " + path.basename(zip) + "\n";
  assert.equal(fs.readFileSync(sums, "utf8"), expectedDigest);

  const entries = run("unzip", "-Z1", zip).split("\n");
  assert.ok(entries.every(s => s.startsWith("craft-flow/")));
  assert.ok(entries.includes("craft-flow/dist/linux/flow-ui.py"));
  assert.ok(entries.includes("craft-flow/verify-linux.sh"));
  assert.ok(!entries.some(s => /windows|\.exe|\.env|node_modules|flow-link|FLOW_QUICKSTART/.test(s)));

  const read = name => run("unzip", "-p", zip, "craft-flow/" + name);
  const guide = read("README.md");
  const plain = read("00-START-HERE.txt");
  assert.equal(guide.replaceAll("`", ""), plain);
  assert.match(guide, /Arch Linux/);
  assert.match(guide, /Ubuntu/);
  const skill = read("skills/craft-flow/SKILL.md");
  assert.match(skill, /GNU\/Linux preview/);
  assert.doesNotMatch(skill, /\bMac(?:OS)?\b/i);
  const manifest = JSON.parse(read("plugin.json"));
  assert.equal(manifest.displayName, "Craft Flow (Linux Preview)");
  assert.match(manifest.description, /Arch Linux/);

  // Deterministic across input timestamp changes
  fs.utimesSync(path.join(cwd, "dist/linux/flow-ui.py"), 1, 1);
  assert.ok(bytes.equals(fs.readFileSync(pack(dest))), "Repack changed with input timestamp");
  assert.equal(fs.readFileSync(sums, "utf8"), expectedDigest);
  assert.ok(!fs.existsSync(path.join(home, ".gemini")), "Verifier touched user's plugin folder");

  // --verify mode passes on valid archive
  assert.equal(pack("--verify", zip), zip);

  // Refuse unrelated checksum manifest without overwriting
  fs.writeFileSync(sums, "separate product");
  assert.throws(() => pack(dest), /dedicated Linux output/);
  assert.equal(fs.readFileSync(sums, "utf8"), "separate product");
  fs.writeFileSync(sums, expectedDigest);

  // Refuse private home path without overwriting previous ZIP
  const unchanged = () => assert.ok(bytes.equals(fs.readFileSync(zip)), "Overwrote previous ZIP after failed check");
  const origDoc = fs.readFileSync(path.join(cwd, "docs/LINUX_QUICKSTART.md"), "utf8");
  fs.writeFileSync(path.join(cwd, "docs/LINUX_QUICKSTART.md"), origDoc + "\n/home/alice/private\n");
  assert.throws(() => pack(dest), /private content/);
  unchanged();
  fs.writeFileSync(path.join(cwd, "docs/LINUX_QUICKSTART.md"), origDoc);

  // Refuse symlink input
  const helper = path.join(cwd, "dist/linux/flow-ui.py");
  fs.unlinkSync(helper);
  fs.symlinkSync(path.join(cwd, "LICENSE"), helper);
  assert.throws(() => pack(dest), /symlink/);
  unchanged();
});
