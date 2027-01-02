// Build or verify the single-folder GNU/Linux (Ubuntu & Arch Linux) Antigravity release.
// Usage: node scripts/package-linux.mjs OUTDIR | --verify ZIP
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync, spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const verifyOnly = args[0] === "--verify";
if (args.length !== (verifyOnly ? 2 : 1) || !args.at(-1) || args.at(-1).startsWith("--")) {
  throw new Error("Usage: node scripts/package-linux.mjs OUTDIR | --verify ZIP");
}
const dest = path.resolve(args.at(-1));
const env = {PATH: process.env.PATH, TZ: "UTC", LC_ALL: "C", COPYFILE_DISABLE: "1"};
const run = (command, params, opts = {}) => execFileSync(command, params, {
  cwd: root, env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 30_000, stdio: "pipe", ...opts,
});

// Share the release allowlist, never copy a whole dist directory.
const files = new Map(run("bash", ["scripts/package-membership.sh", "--files"]).trim().split("\n").map(line => {
  const [name, source = name] = line.split(" ");
  return [name, source === "docs/FLOW_QUICKSTART.md" ? "docs/LINUX_QUICKSTART.md" : source];
}));
files.set("verify-linux.sh", "scripts/verify-linux.sh");

const entries = Array.from(files.keys(), name => "craft-flow/" + name);
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
assert.match(version, /^\d+\.\d+\.\d+$/);
const archive = verifyOnly ? dest : path.join(dest, `Craft-Flow-${version}-Linux.zip`);

function isExecutableEntry(name) {
  return name.endsWith(".py") || name.endsWith(".sh");
}

function pythonBin() {
  return fs.existsSync("/usr/bin/python3") ? "/usr/bin/python3" : "python3";
}

function hasCommand(cmd, flag = "--version") {
  return !spawnSync(cmd, [flag], {stdio: "ignore", env}).error;
}

function createDeterministicZip(stageDir, outZip, entryList) {
  if (hasCommand("zip", "-v")) {
    run("zip", ["-X", "-q", outZip, "-@"], {cwd: stageDir, input: entryList.join("\n") + "\n"});
    return;
  }
  // Arch Linux minimal/standard installs often omit Info-ZIP `zip`; fall back
  // to Python's stdlib zipfile with identical deterministic metadata.
  const pyZip = `
import os, stat, sys, zipfile
stage, out_zip = sys.argv[1], sys.argv[2]
names = [line.strip() for line in sys.stdin if line.strip()]
with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for rel in names:
        full = os.path.join(stage, rel)
        st = os.stat(full)
        info = zipfile.ZipInfo(rel, date_time=(2000, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        info.create_system = 3
        mode = stat.S_IMODE(st.st_mode)
        info.external_attr = (stat.S_IFREG | mode) << 16
        with open(full, "rb") as fh:
            zf.writestr(info, fh.read())
`;
  run(pythonBin(), ["-c", pyZip, stageDir, outZip], {
    cwd: stageDir,
    input: entryList.join("\n") + "\n",
  });
}

function releaseBytes(name, source) {
  for (const input of [name, source]) {
    assert.ok(input.split("/").every(part => /^[a-z0-9_-][a-z0-9_.-]*$/i.test(part)), "Invalid release path");
  }
  let file = root;
  for (const part of source.split("/")) {
    file = path.join(file, part);
    assert.ok(!fs.lstatSync(file).isSymbolicLink(), "Refusing a symlink in " + source);
  }
  const stat = fs.statSync(file);
  assert.ok(stat.isFile() && stat.size > 0 && stat.size <= 16 * 1024 * 1024, "Invalid release input " + source);
  const data = fs.readFileSync(file);
  const text = data.toString("utf8");
  const privateInfo = /(?:\/Users\/[^/\s]+\/|\/home\/(?!user\b)[^/\s]+\/|[a-z]:[\\/]Users[\\/][^\\/\s]+[\\/]|[\w.+-]+@(?:gmail|googlemail)\.com\b|[\w-]+\.apps\.googleusercontent\.com\b|-----BEGIN (?:\w+ )?PRIVATE KEY-----|https:\/\/flow\.google\.com\/(?:u\/\d+\/)?project\/[\da-f-]{36})/i;
  assert.ok(!privateInfo.test(text), "Review local or private content in " + source);
  if (source === "docs/LINUX_QUICKSTART.md") {
    const guide = text.replace(/^(# Craft Flow · GNU\/Linux \(Ubuntu & Arch Linux\) )\d+\.\d+\.\d+$/m, (_, title) => title + version);
    return Buffer.from(name === "00-START-HERE.txt" ? guide.replaceAll("`", "") : guide);
  }
  if (name === "plugin.json") {
    const manifest = JSON.parse(text);
    assert.equal(manifest.name, "craft-flow");
    assert.equal(manifest.version, version);
    manifest.displayName = "Craft Flow (Linux)";
    manifest.description = "GNU/Linux (Ubuntu & Arch Linux) for Antigravity. Use Google Flow and Flow Music credits in Chrome, Chromium or Microsoft Edge via native local CDP on Wayland and X11. No browser extension or API key needed for this workflow. Independent plugin.";
    return Buffer.from(JSON.stringify(manifest, null, 2) + "\n");
  }
  if (name === "skills/craft-flow/SKILL.md") {
    const skill = text
      .replace(
        /## Google Flow membership[\s\S]*?(?=\*\*Sign in to Flow with Google\*\*)/,
        "## Google Flow membership\n\nGNU/Linux (Ubuntu & Arch Linux). Open the Google Flow panel in Craft Flow. " +
        "Craft Flow uses native local Chrome DevTools Protocol (CDP) on Wayland and X11 with Google Chrome, Chromium, or Microsoft Edge (no browser extension or API key needed). " +
        "Sign in via Craft Flow's managed profile or enable chrome://inspect/#remote-debugging in your regular Chrome/Edge. " +
        "Leave sign-in, verification, welcome prompts, permissions, new project creation and spending to the user. " +
        "Never assume a balance or that a request succeeded. If verification fails, stop and offer manual import.\n\n"
      )
      .replaceAll("This Mac", "This Linux machine")
      .replace(/^- \*\*Flow Music\*\* [\s\S]*?(?=^- \*\*Lyria API\*\* )/m,
        "- **Flow Music** uses separate music credits without an API key. On GNU/Linux,\n" +
        "  Craft Flow connects to your Flow Music chat in Chrome, Chromium or Microsoft Edge over the same native local CDP session. If the chat is\n" +
        "  missing, choose **Open Flow Music** to open the studio. Let the user\n" +
        "  sign in only if prompted and handle any Google One prompts or spending.\n" +
        "  Choose **Find existing track** to review the last song in the selected\n" +
        "  chat. If needed, download the track and choose **Import audio** for a local MP3 or WAV up to 64 MiB.\n" +
        "  Never call the app-only `studio_flow_music` from chat.\n");
    assert.ok(skill.includes("GNU/Linux (Ubuntu & Arch Linux)") && !/\bMac(?:OS)?\b/i.test(skill), "Review Linux skill instructions");
    return Buffer.from(skill);
  }
  return data;
}

function validateServer(folder, home) {
  const file = name => fs.readFileSync(path.join(folder, name), "utf8");
  const config = JSON.parse(file("mcp_config.json"));
  const service = config.mcpServers.studio;
  assert.deepEqual(Object.keys(config.mcpServers), ["studio"]);
  assert.equal(service.command, "node");
  assert.deepEqual(service.args, ["${PLUGIN_ROOT}/dist/server.cjs", "--data-dir=${PLUGIN_DATA}"]);
  assert.deepEqual(service.env, {NODE_USE_ENV_PROXY: "1"});
  const ui = file("dist/app.html");
  const server = file("dist/server.cjs");
  assert.ok(Buffer.byteLength(ui) <= 10 * 1024 * 1024);
  assert.ok(
    ui.includes("data-flow-linux") && !ui.includes("data-flow-linux-preview") && server.includes("DevToolsActivePort"),
    "Rebuild the Linux CDP client and panel before packaging"
  );
  assert.ok(
    !ui.includes("AT-SPI2") && !ui.includes("flow-ui.py"),
    "Stale AT-SPI2 or flow-ui.py references remain in dist/app.html"
  );
  const options = {
    ...env,
    HOME: home,
    USERPROFILE: home,
    TMPDIR: home,
    XDG_CONFIG_HOME: path.join(home, "config"),
    XDG_DATA_HOME: path.join(home, "data"),
  };
  const data = path.join(home, ".gemini/antigravity/plugin_data/craft-flow");
  const request = [
    {id: 1, method: "initialize", params: {protocolVersion: "2024-11-05", capabilities: {}, clientInfo: {name: "craft-flow-linux-package-check", version: "1"}}},
    {method: "notifications/initialized", params: {}},
    {id: 2, method: "tools/list", params: {}},
    {id: 3, method: "resources/read", params: {uri: "ui://craft-flow/app.html"}},
  ];
  const input = request.map(m => JSON.stringify({jsonrpc: "2.0", ...m})).join("\n") + "\n";
  const output = run(process.execPath, [path.join(folder, "dist/server.cjs"), "--data-dir=" + data], {
    input, cwd: folder, env: {...options, ...service.env, PLUGIN_ROOT: folder, PLUGIN_DATA: data, PATH: "/usr/bin:/bin"},
  });
  const responses = output.trim().split("\n").map(line => JSON.parse(line));
  const result = id => responses.find(r => r.id === id)?.result;
  assert.equal(result(1)?.serverInfo?.version, version, "Rebuild dist for this release");
  assert.deepEqual(result(2)?.tools?.find(t => t.name === "studio_plugin_update")?._meta?.ui?.visibility, ["app"]);
  assert.ok(ui.includes("cf-update-badge"), "Update panel missing");
  const flow = result(2)?.tools?.find(tool => tool.name === "studio_google_flow");
  const actions = flow?.inputSchema?.properties?.action?.enum;
  for (const action of ["macStart", "macAccounts", "macSwitch", "quote", "generate", "macTrack", "macImport", "macReview"]) {
    assert.ok(actions?.includes(action), "Missing Google Flow action " + action);
  }
  if (process.platform === "linux") {
    for (const action of ["linuxPickDownloads", "linuxResetDownloads"]) {
      assert.ok(actions?.includes(action), "Missing Linux download action " + action);
    }
  }
  const music = result(2)?.tools?.find(tool => tool.name === "studio_flow_music");
  assert.deepEqual(music?._meta?.ui?.visibility, ["app"]);
  for (const action of ["reviewExisting", "collectExisting"]) {
    assert.ok(music.inputSchema.properties.action.enum.includes(action), "Missing music action " + action);
  }
  assert.ok(result(3)?.contents?.[0]?.text === ui, "MCP App HTML mismatch");
  return options;
}

function verify(zip, expected) {
  assert.equal(run("unzip", ["-Z1", zip]), entries.join("\n") + "\n", "Unexpected ZIP contents");
  assert.ok(!/^[ld]/m.test(run("unzip", ["-Z", "-l", zip])), "Expected regular files");
  run("unzip", ["-tq", zip]);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "craft-flow-linux-"));
  try {
    const folder = path.join(home, ".gemini/config/plugins/craft-flow");
    for (const [name, bytes] of expected) {
      const content = run("unzip", ["-p", zip, "craft-flow/" + name], {encoding: "buffer"});
      assert.ok(content.equals(bytes), "Release mismatch in " + name);
      const target = path.join(folder, name);
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, content, {flag: "wx", mode: isExecutableEntry(name) ? 0o755 : 0o644});
    }
    const isolated = validateServer(folder, home);
    const agy = params => run("agy", ["plugin", ...params], {cwd: home, env: isolated});
    try {
      for (const input of [zip, folder]) agy(["validate", input, "--strict"]);
      assert.match(agy(["list"]), /- craft-flow \(enabled,/);
      console.error("Antigravity CLI strict validation and isolated discovery passed");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      console.error("Antigravity CLI unavailable, skipped CLI validation");
    }
    console.error(`Craft Flow ${version} · ${expected.size} files · isolated ${process.platform} MCP startup and UI checks passed.`);
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
}

const expected = new Map(Array.from(files, ([name, source]) => [name, releaseBytes(name, source)]));
if (verifyOnly) {
  verify(archive, expected);
} else {
  fs.mkdirSync(dest, {recursive: true});
  const tmp = fs.mkdtempSync(path.join(dest, ".craft-flow-linux-"));
  try {
    for (const [name, bytes] of expected) {
      const target = path.join(tmp, "craft-flow", name);
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, bytes, {flag: "wx"});
      fs.chmodSync(target, isExecutableEntry(name) ? 0o755 : 0o644);
      fs.utimesSync(target, 946684800, 946684800);
    }
    const zip = path.join(tmp, "linux.zip");
    createDeterministicZip(tmp, zip, entries);
    verify(zip, expected);
    const manifest = path.join(dest, "SHA256.txt");
    const basename = path.basename(archive);
    const allowedManifestAssets = new Set([
      basename,
      `Craft-Flow-${version}-Mac.zip`,
      "Craft-Flow-Mac.html",
      "Craft-Flow-Mecha-Sample.zip",
    ]);
    const previous = fs.lstatSync(manifest, {throwIfNoEntry: false});
    const preserved = [];
    if (previous) {
      assert.ok(
        previous.isFile() && previous.size > 0 && previous.size <= 8192,
        "Use a dedicated Linux output folder or matching Craft Flow release checksum manifest"
      );
      const seen = new Set();
      const lines = fs.readFileSync(manifest, "utf8").split(/\r?\n/).filter(Boolean);
      assert.ok(lines.length > 0, "Use a dedicated Linux output folder or matching Craft Flow release checksum manifest");
      for (const line of lines) {
        const match = /^([a-f0-9]{64})  (Craft-Flow-[A-Za-z0-9._-]+)$/.exec(line);
        assert.ok(
          match && allowedManifestAssets.has(match[2]) && !seen.has(match[2]),
          "Use a dedicated Linux output folder with no unrelated checksum manifest"
        );
        seen.add(match[2]);
        if (match[2] !== basename) preserved.push(line);
      }
    }
    const linuxLine = createHash("sha256").update(fs.readFileSync(zip)).digest("hex") + "  " + basename;
    const checks = path.join(tmp, "SHA256.txt");
    fs.writeFileSync(checks, [...preserved, linuxLine].join("\n") + "\n");
    fs.renameSync(zip, archive);
    fs.renameSync(checks, manifest);
  } finally {
    fs.rmSync(tmp, {recursive: true, force: true});
  }
}
console.log(archive);
