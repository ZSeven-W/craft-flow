import assert from "node:assert/strict";
import {execFileSync, spawn} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import {buildSync} from "esbuild";
import {linuxClient, linuxPythonBin, openLinuxMusic} from "../src/engines/flow-linux-client.mjs";
import {linuxDownloads} from "../src/engines/flow-windows-downloads.mjs";
import {createWindowsFlowDriver} from "../src/engines/flow-windows.mjs";
import {openFlowMusic} from "../src/engines/music-file.mjs";
import {flowSetup} from "../src/engines/flow-tasks.mjs";

function echoClient(code, timeout = 6000) {
  const helper = "/opt/craft-flow/dist/linux/flow-ui.py";
  const start = (_file, args, options) => {
    assert.deepEqual(args, [helper, "--stdio"]);
    assert.equal(options.env.GEMINI_API_KEY, undefined);
    assert.equal(options.env.GOOGLE_API_KEY, undefined);
    assert.equal(options.env.NODE_OPTIONS, undefined);
    return spawn(process.execPath, ["-e", code], options);
  };
  return linuxClient({helper, python: process.execPath, start, timeout});
}

test("Linux pipe serializes one command per line, including Unicode, prompt line breaks and openMusic", async () => {
  const client = echoClient(`
    const lines=require("node:readline").createInterface({input:process.stdin});
    lines.on("line",line=>{
      const [cmd,...fields]=line.split("\\t");
      if(!fields.every(f=>/^(?:[0-9a-f]{2})*$/.test(f)))process.exit(2);
      const response=JSON.stringify({cmd,args:fields.map(f=>Buffer.from(f,"hex").toString())});
      process.stdout.write(response+"\\n");
    });`);
  await client(async ({call}) => {
    const args = ["123", "a-42", "a-99", "https://flow.google.com/", "input", "set", "paper\n\tboat ⛵"];
    assert.deepEqual(await call("action", ...args), {cmd: "action", args});
    assert.deepEqual(await call("openMusic"), {cmd: "openMusic", args: []});
    assert.throws(() => call("not-a-command"));
  });
});

test("Linux client rejects disconnected, malformed, stalled and aborted processes", async () => {
  for (const code of ['process.exit(1)', 'console.log("garbage")', 'console.log("{}\\n{}")']) {
    await assert.rejects(echoClient(code)(({call}) => call("support")));
  }
  const stalled = echoClient("process.stdin.resume()", 150);
  await assert.rejects(stalled(({call}) => call("support")));
  const gate = new AbortController();
  const request = stalled(({call}) => call("windows"), gate.signal);
  gate.abort();
  await assert.rejects(request, {name: "AbortError"});
});

test("Linux Flow Music opens only the fixed studio URL via openMusic", async () => {
  const studio = "https://www.flowmusic.app/session";
  const calls = [];
  const launch = fn => fn({call: async (...args) => { calls.push(args); return {opened: true}; }});
  assert.deepEqual(await openFlowMusic(url => openLinuxMusic(url, launch)), {opened: true});
  await assert.rejects(openLinuxMusic(studio + "/unexpected", launch), /Unexpected music URL/);
  assert.deepEqual(calls, [["openMusic"]]);
  await assert.rejects(openLinuxMusic(studio, fn => fn({call: async () => ({error: "WINDOW"})})), /unavailable/);
});

test("Linux picks a POSIX download folder, rejects symlinks and unsafe paths, preserves on cancel and resets", async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cf-linux-dl-")));
  t.after(() => fs.rmSync(root, {force: true, recursive: true}));
  const validDir = path.join(root, "Descargas");
  fs.mkdirSync(validDir);
  const state = {chosen: validDir};
  const write = (file, value, mode) => fs.writeFileSync(file, JSON.stringify(value), {mode});
  const folders = linuxDownloads(root, write, {
    pick: async () => state.chosen,
    check: dir => fs.lstatSync(dir).isDirectory() && fs.realpathSync.native(dir) === dir,
  });

  const output = [];
  const driver = createWindowsFlowDriver({
    platform: "linux",
    folders,
    withClient: op => op({call: async cmd => { assert.equal(cmd, "support"); return {downloads: "/home/user/Downloads"}; }}),
    watchOriginal: (_title, _file, options) => output.push(options.directory),
  });

  await driver.watch("Paper boat", "output", {mode: "image"});
  assert.deepEqual(await folders.change("linuxPickDownloads"), {custom: true, name: "Descargas"});
  await driver.watch("Paper boat", "output", {mode: "image"});

  for (const bad of ["/", "/tmp/bad/../path", "relative", validDir + "/"]) {
    state.chosen = bad;
    await assert.rejects(folders.change("linuxPickDownloads"), /下载文件夹/);
    assert.equal(folders.resolve(), validDir);
  }

  state.chosen = null;
  assert.deepEqual(await folders.change("linuxPickDownloads"), {custom: true, name: "Descargas"});

  // Symlink replacement fails closed
  fs.renameSync(validDir, validDir + "-real");
  fs.symlinkSync(validDir + "-real", validDir, "dir");
  assert.throws(() => folders.resolve(), /下载文件夹/);
  assert.deepEqual(folders.label(), {custom: true, invalid: true});

  assert.deepEqual(await folders.change("linuxResetDownloads"), {custom: false});
  await driver.watch("Paper boat", "output", {mode: "image"});
  assert.deepEqual(output, ["/home/user/Downloads", validDir, "/home/user/Downloads"]);
});

test("Linux driver reports AT-SPI2 guidance for PERMISSION errors", async () => {
  const driver = createWindowsFlowDriver({
    platform: "linux",
    withClient: op => op({call: async () => ({error: "PERMISSION"})}),
  });
  assert.deepEqual(await driver.run({op: "support"}), {mac: "permission"});
  await assert.rejects(driver.run({op: "connect"}), err => {
    assert.equal(err.macCode, "PERMISSION");
    assert.match(err.message, /AT-SPI2/);
    assert.match(err.message, /python-gobject/);
    assert.match(err.message, /python3-gi/);
    return true;
  });
});

test("Linux native helper passes --self-test, Arch/Ubuntu process matching, XDG user-dirs fallback, and --stdio", async t => {
  if (process.platform !== "linux") return;
  const helper = path.resolve("native/linux/flow-ui.py");
  const py = linuxPythonBin();
  const selfOut = JSON.parse(execFileSync(py, [helper, "--self-test"], {encoding: "utf8", timeout: 6000}));
  assert.equal(selfOut.ok, true);
  assert.equal(typeof selfOut.atspi, "boolean");

  // Headless / minimal WM without D-Bus must return cleanly instead of SIGABRT
  const headlessSelf = JSON.parse(execFileSync(py, [helper, "--self-test"], {
    encoding: "utf8",
    timeout: 6000,
    env: {PATH: "/usr/bin:/bin", HOME: os.homedir()},
  }));
  assert.equal(headlessSelf.ok, true);
  assert.equal(headlessSelf.atspi, false);
  const headlessSupport = JSON.parse(execFileSync(py, [helper, "--stdio"], {
    input: "support\n",
    encoding: "utf8",
    timeout: 6000,
    env: {PATH: "/usr/bin:/bin", HOME: os.homedir()},
  }).trim());
  assert.equal(headlessSupport.mac, "permission");

  // Verify XDG user-dirs.dirs fallback without relying on xdg-user-dir CLI
  const tmpCfg = fs.mkdtempSync(path.join(os.tmpdir(), "cf-xdg-"));
  t.after(() => fs.rmSync(tmpCfg, {force: true, recursive: true}));
  fs.writeFileSync(path.join(tmpCfg, "user-dirs.dirs"), 'XDG_DOWNLOAD_DIR="$HOME/Descargas"\n');
  const xdgOut = execFileSync(py, [
    "-B",
    "-c",
    `import importlib.util, sys
spec = importlib.util.spec_from_file_location("flow_ui", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
sys.modules["flow_ui"] = mod
spec.loader.exec_module(mod)
print(mod.parse_xdg_user_dirs(sys.argv[2], "/home/user"))`,
    helper,
    tmpCfg,
  ], {encoding: "utf8", timeout: 6000}).trim();
  assert.equal(xdgOut, "/home/user/Descargas");

  const client = linuxClient({helper, timeout: 6000});
  const res = await client(async ({call}) => {
    const sup = await call("support");
    const win = await call("windows");
    return {sup, win};
  });
  assert.ok(["ready", "chrome", "permission"].includes(res.sup.mac));
  assert.equal(typeof res.sup.downloads, "string");
  assert.equal(typeof res.sup.edge, "boolean");
  assert.ok(Array.isArray(res.win.windows));
});

test("Panel renders Linux Downloads, preview badge, and AT-SPI2 guidance (not macOS Settings) when desktop is linux", async () => {
  const {outputFiles} = buildSync({entryPoints: ["src/ui/flow-studio.ts"], bundle: true, write: false, format: "cjs"});
  const button = {dataset: {downloadAction: "linuxPickDownloads"}, isConnected: true};
  const sandbox = {module: {exports: {}}, window: {clearTimeout}, document: {
    getElementById: id => id === "flow-draft" ? {} : null,
    querySelector: () => null,
    querySelectorAll: name => name === "[data-download-action]" ? [button] : [],
  }};
  vm.runInNewContext(outputFiles[0].text, sandbox);
  let statusReply = {connected: true, direct: true, mac: "ready", desktop: "linux", linkId: "a", downloads: {custom: false}};
  const calls = [];
  const panel = sandbox.module.exports.flowStudioPanel({
    canAsk: () => false, redraw() {}, visible: () => true, project: () => "local", escape: v => v,
    async call(args) {
      calls.push(JSON.parse(JSON.stringify(args)));
      if (args.action === "status") return statusReply;
      return {downloads: args.action === "linuxPickDownloads" ? {custom: true, name: "Descargas"} : {custom: false}};
    },
  });
  await panel.refresh();
  const connectedHtml = panel.modal("x");
  assert.match(connectedHtml, /data-flow-linux-preview/);
  assert.match(connectedHtml, /Linux Downloads/);
  assert.match(connectedHtml, /linuxPickDownloads/);
  assert.match(connectedHtml, /AT-SPI2/);

  statusReply = {connected: false, mac: "permission", desktop: "linux", downloads: {custom: false}};
  await panel.refresh();
  const permHtml = panel.modal("x");
  assert.match(permHtml, /AT-SPI2/);
  assert.match(permHtml, /python-gobject/);
  assert.doesNotMatch(permHtml, /System Settings|macPermission/);
});

test("First-run setupStatus renders Linux AT-SPI2 and browser hints cleanly", async () => {
  const info = await flowSetup({
    platform: "linux",
    support: async () => "permission",
    downloads: async () => "/home/user/Downloads",
    health: () => ({ffmpegPath: "/usr/bin/ffmpeg", ffprobePath: "/usr/bin/ffprobe"}),
    video: () => true,
  });
  assert.deepEqual(info, {platform: "linux", access: "permission", folder: true, ffmpeg: true, video: true});

  const {outputFiles} = buildSync({entryPoints: ["src/ui/flow-tasks.ts"], bundle: true, write: false, format: "cjs"});
  const sandbox = {module: {exports: {}}};
  vm.runInNewContext(outputFiles[0].text, sandbox);
  const html = sandbox.module.exports.setupStatus(info);
  assert.match(html, /AT-SPI2/);
  assert.match(html, /python-gobject/);
  assert.doesNotMatch(html, /System Settings/);
});
