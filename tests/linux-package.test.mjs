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
  assert.match(guide, /pacman -S nodejs chromium/);
  assert.match(guide, /google-chrome-stable/);
  assert.match(guide, /chrome:\/\/inspect\/#remote-debugging/);
  assert.match(guide, /kdialog/);
  assert.match(guide, /zenity/);
  assert.match(guide, /packaging\/arch\/PKGBUILD/);
  assert.match(guide, /verify-linux\.sh/);
});

test("Arch Linux PKGBUILD is local-only, has valid bash syntax, and passes an isolated clean build", {
  skip: process.platform === "win32" || !fs.existsSync("/bin/bash"),
}, (t) => {
  const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
  const pkgbuildPath = path.join(root, "packaging/arch/PKGBUILD");
  const installPath = path.join(root, "packaging/arch/craft-flow.install");
  const verifyPath = path.join(root, "scripts/verify-linux.sh");
  const pkgbuild = fs.readFileSync(pkgbuildPath, "utf8");
  assert.match(pkgbuild, new RegExp(`^pkgver=${version.replaceAll(".", "\\.")}$`, "m"));
  assert.match(pkgbuild, /^source=\(\)$/m);
  assert.match(pkgbuild, /^sha256sums=\(\)$/m);
  assert.doesNotMatch(pkgbuild, /archive\/refs\/tags/);
  assert.match(pkgbuild, /nodejs>=22/);
  assert.match(pkgbuild, /'zip'/);
  assert.match(pkgbuild, /local-src/);
  assert.match(pkgbuild, /BACKUP=/);
  assert.doesNotMatch(pkgbuild, /python-gobject|at-spi2-core/);
  for (const script of [pkgbuildPath, installPath, verifyPath]) {
    execFileSync("/bin/bash", ["-n", script], {stdio: "pipe"});
  }

  if (!supported || !fs.existsSync(path.join(root, "node_modules"))) return;

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-arch-clean-"));
  t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
  const archDir = path.join(tmp, "arch");
  const srcdir = path.join(tmp, "src");
  const pkgdir = path.join(tmp, "pkg");
  const shimBin = path.join(tmp, "bin");
  const home = path.join(tmp, "home");
  for (const dir of [archDir, srcdir, pkgdir, shimBin, home]) fs.mkdirSync(dir, {recursive: true});
  fs.cpSync(pkgbuildPath, path.join(archDir, "PKGBUILD"));
  fs.cpSync(installPath, path.join(archDir, "craft-flow.install"));

  // Offline npm shim: materialize repo node_modules locally for `npm ci` (avoiding symlink realpaths in esbuild), run real npm for `npm run build`.
  const realNpm =
    spawnSync("/bin/bash", ["-c", "command -v npm"], {env: process.env, encoding: "utf8"}).stdout.trim() ||
    path.join(path.dirname(process.execPath), "npm");
  assert.ok(realNpm && fs.existsSync(realNpm), "npm binary required for clean-build test");
  const npmShim = path.join(shimBin, "npm");
  fs.writeFileSync(
    npmShim,
    [
      "#!/usr/bin/env bash",
      "set -euo pipefail",
      'if [[ "${1:-}" == "ci" ]]; then',
      '  rm -rf ./node_modules',
      `  cp -a ${JSON.stringify(path.join(root, "node_modules"))} ./node_modules`,
      "  exit 0",
      "fi",
      `exec ${JSON.stringify(realNpm)} "$@"`,
    ].join("\n") + "\n",
    {mode: 0o755}
  );

  const env = {
    ...process.env,
    HOME: home,
    PATH: `${shimBin}${path.delimiter}${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH}`,
    CRAFT_FLOW_LOCAL_SRC: root,
  };

  // Fail fast with clear message when CRAFT_FLOW_LOCAL_SRC lacks Linux packaging scripts
  const emptySrc = path.join(tmp, "empty-src");
  fs.mkdirSync(emptySrc, {recursive: true});
  const missingCheck = spawnSync(
    "/bin/bash",
    ["-euo", "pipefail", "-c", 'source "$1"; startdir="$2"; srcdir="$3"; prepare', "_", path.join(archDir, "PKGBUILD"), archDir, srcdir],
    {env: {...env, CRAFT_FLOW_LOCAL_SRC: emptySrc}, encoding: "utf8", timeout: 15_000}
  );
  assert.notEqual(missingCheck.status, 0);
  assert.match(missingCheck.stderr, /scripts\/package-linux\.mjs/);

  // Run full prepare -> build -> check -> package clean build against the local checkout
  execFileSync(
    "/bin/bash",
    [
      "-euo", "pipefail", "-c",
      'source "$1"; startdir="$2"; srcdir="$3"; pkgdir="$4"; prepare; build; check; package',
      "_", path.join(archDir, "PKGBUILD"), archDir, srcdir, pkgdir,
    ],
    {env, encoding: "utf8", stdio: "pipe", timeout: 120_000}
  );

  for (const rel of [
    "usr/share/craft-flow/plugin.json",
    "usr/share/craft-flow/dist/server.cjs",
    "usr/share/craft-flow/dist/app.html",
    "usr/share/craft-flow/verify-linux.sh",
    "usr/share/craft-flow/LICENSE",
    `usr/share/licenses/craft-flow-antigravity/LICENSE`,
    "usr/bin/craft-flow-install",
  ]) {
    assert.ok(fs.existsSync(path.join(pkgdir, rel)), `expected packaged file ${rel}`);
  }
  assert.equal(fs.existsSync(path.join(pkgdir, "usr/share/craft-flow/dist/linux/flow-ui.py")), false);
  execFileSync("/bin/bash", ["-n", path.join(pkgdir, "usr/bin/craft-flow-install")], {stdio: "pipe"});

  // On non-root Arch Linux hosts where makepkg is installed, also verify real makepkg --nodeps produces a valid .pkg.tar.*
  if ((typeof process.getuid !== "function" || process.getuid() !== 0) && !spawnSync("makepkg", ["--version"], {stdio: "ignore"}).error) {
    const pkgOut = path.join(tmp, "pkg-out");
    const mpBuild = path.join(tmp, "mp-build");
    fs.mkdirSync(pkgOut, {recursive: true});
    fs.mkdirSync(mpBuild, {recursive: true});
    execFileSync("makepkg", ["--nodeps", "--cleanbuild", "--clean", "--force"], {
      cwd: archDir,
      env: {...env, PKGDEST: pkgOut, BUILDDIR: mpBuild, SRCDEST: tmp},
      encoding: "utf8",
      stdio: "pipe",
      timeout: 120_000,
    });
    const pkgFiles = fs.readdirSync(pkgOut).filter((f) => f.startsWith(`craft-flow-antigravity-${version}-`) && /\.pkg\.tar/.test(f));
    assert.equal(pkgFiles.length, 1, `expected 1 built Arch package, got: ${pkgFiles.join(", ")}`);
    const pkgPath = path.join(pkgOut, pkgFiles[0]);
    const listTool = !spawnSync("bsdtar", ["--version"], {stdio: "ignore"}).error ? "bsdtar" : "tar";
    const listing = execFileSync(listTool, ["-tf", pkgPath], {encoding: "utf8", stdio: "pipe"}).split("\n");
    assert.ok(listing.includes("usr/share/craft-flow/verify-linux.sh"));
    assert.ok(listing.includes("usr/share/craft-flow/dist/server.cjs"));
    assert.ok(listing.includes("usr/bin/craft-flow-install"));
    assert.ok(!listing.some((entry) => entry.includes("flow-ui.py")));
    const pkginfo = execFileSync(listTool, ["-xOf", pkgPath, ".PKGINFO"], {encoding: "utf8", stdio: "pipe"});
    assert.match(pkginfo, /^depend = nodejs>=22$/m);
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
  assert.ok(entries.includes("craft-flow/verify-linux.sh"));
  assert.ok(!entries.some(s => /windows|\.exe|flow-ui\.py|\.env|node_modules|flow-link|FLOW_QUICKSTART/.test(s)));

  const read = name => run("unzip", "-p", zip, "craft-flow/" + name);
  const guide = read("README.md");
  const plain = read("00-START-HERE.txt");
  assert.equal(guide.replaceAll("`", ""), plain);
  assert.match(guide, /Arch Linux/);
  assert.match(guide, /Ubuntu/);
  const skill = read("skills/craft-flow/SKILL.md");
  assert.match(skill, /GNU\/Linux \(Ubuntu & Arch Linux\)/);
  assert.doesNotMatch(skill, /GNU\/Linux preview/);
  assert.doesNotMatch(skill, /\bMac(?:OS)?\b/i);
  const manifest = JSON.parse(read("plugin.json"));
  assert.equal(manifest.displayName, "Craft Flow (Linux)");
  assert.match(manifest.description, /Arch Linux/);

  // Deterministic across input timestamp changes
  fs.utimesSync(path.join(cwd, "scripts/verify-linux.sh"), 1, 1);
  assert.ok(bytes.equals(fs.readFileSync(pack(dest))), "Repack changed with input timestamp");
  assert.equal(fs.readFileSync(sums, "utf8"), expectedDigest);
  assert.ok(!fs.existsSync(path.join(home, ".gemini")), "Verifier touched user's plugin folder");

  // --verify mode passes on valid archive
  assert.equal(pack("--verify", zip), zip);

  // Merge into an existing matching-version Mac release SHA256.txt idempotently
  const macSums = [
    "a".repeat(64) + `  Craft-Flow-${version}-Mac.zip`,
    "b".repeat(64) + "  Craft-Flow-Mac.html",
  ].join("\n") + "\n";
  fs.writeFileSync(sums, macSums);
  assert.ok(bytes.equals(fs.readFileSync(pack(dest))), "Merged-manifest repack changed ZIP bytes");
  const mergedSums = macSums + expectedDigest;
  assert.equal(fs.readFileSync(sums, "utf8"), mergedSums);
  // Re-running on the merged manifest replaces only the Linux entry (no duplicates)
  assert.ok(bytes.equals(fs.readFileSync(pack(dest))), "Second merged-manifest repack changed ZIP bytes");
  assert.equal(fs.readFileSync(sums, "utf8"), mergedSums);
  // Verify sha256sum --ignore-missing validates the Linux ZIP against the merged manifest
  if (!spawnSync("sha256sum", ["--version"], {stdio: "ignore"}).error) {
    const out = execFileSync("sha256sum", ["--ignore-missing", "-c", "SHA256.txt"], {
      cwd: dest, encoding: "utf8", stdio: "pipe",
    });
    assert.match(out, new RegExp(`Craft-Flow-${version.replaceAll(".", "\\.")}-Linux\\.zip: OK`));
  }

  // Refuse unrelated, wrong-version, or Windows-preview checksum manifests without overwriting
  for (const bad of [
    "separate product",
    "c".repeat(64) + "  Craft-Flow-0.0.1-Mac.zip\n",
    "d".repeat(64) + `  Craft-Flow-${version}-Windows-x64-preview.zip\n`,
  ]) {
    fs.writeFileSync(sums, bad);
    assert.throws(() => pack(dest), /dedicated Linux output/);
    assert.equal(fs.readFileSync(sums, "utf8"), bad);
  }
  fs.writeFileSync(sums, expectedDigest);

  // Refuse private home path without overwriting previous ZIP
  const unchanged = () => assert.ok(bytes.equals(fs.readFileSync(zip)), "Overwrote previous ZIP after failed check");
  const origDoc = fs.readFileSync(path.join(cwd, "docs/LINUX_QUICKSTART.md"), "utf8");
  fs.writeFileSync(path.join(cwd, "docs/LINUX_QUICKSTART.md"), origDoc + "\n/home/alice/private\n");
  assert.throws(() => pack(dest), /private content/);
  unchanged();
  fs.writeFileSync(path.join(cwd, "docs/LINUX_QUICKSTART.md"), origDoc);

  // Refuse symlink input
  const verifyScript = path.join(cwd, "scripts/verify-linux.sh");
  fs.unlinkSync(verifyScript);
  fs.symlinkSync(path.join(cwd, "LICENSE"), verifyScript);
  assert.throws(() => pack(dest), /symlink/);
  unchanged();
});
