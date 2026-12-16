import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import {buildSync} from "esbuild";
import {linuxClient} from "../src/engines/flow-linux-client.mjs";
import {linuxDownloads} from "../src/engines/flow-windows-downloads.mjs";
import {createWindowsFlowDriver} from "../src/engines/flow-windows.mjs";

function echoClient(code, timeout = 6000) {
  const helper = "/opt/craft-flow/dist/linux/flow-ui.py";
  const start = (_file, args, options) => {
    assert.deepEqual(args, [helper, "--stdio"]);
    assert.equal(options.env.GEMINI_API_KEY, undefined);
    assert.equal(options.env.NODE_OPTIONS, undefined);
    return spawn(process.execPath, ["-e", code], options);
  };
  return linuxClient({helper, python: process.execPath, start, timeout});
}

test("Linux pipe serializes one command per line, including Unicode and prompt line breaks", async () => {
  const client = echoClient(`
    const lines=require("node:readline").createInterface({input:process.stdin});
    lines.on("line",line=>{
      const [cmd,...fields]=line.split("\\t");
      if(!fields.every(f=>/^(?:[0-9a-f]{2})*$/.test(f)))process.exit(2);
      const response=JSON.stringify({cmd,args:fields.map(f=>Buffer.from(f,"hex").toString())});
      process.stdout.write(response+"\\n");
    });`);
  await client(async ({call}) => {
    const args = ["123", "f-0", "doc-0", "https://flow.google.com/", "input", "set", "paper\n\tboat ⛵"];
    assert.deepEqual(await call("action", ...args), {cmd: "action", args});
    assert.throws(() => call("not-a-command"));
  });
});

test("Linux picks a POSIX download folder, validates unsafe paths, preserves on cancel and resets", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cf-linux-dl-"));
  t.after(() => fs.rmSync(root, {force: true, recursive: true}));
  const validDir = path.join(root, "Descargas");
  fs.mkdirSync(validDir);
  const state = {chosen: validDir, available: true};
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

  state.chosen = "/tmp/bad/../path";
  await assert.rejects(folders.change("linuxPickDownloads"), /下载文件夹/);
  assert.equal(folders.resolve(), validDir);

  state.chosen = null;
  assert.deepEqual(await folders.change("linuxPickDownloads"), {custom: true, name: "Descargas"});
  assert.deepEqual(await folders.change("linuxResetDownloads"), {custom: false});
  await driver.watch("Paper boat", "output", {mode: "image"});
  assert.deepEqual(output, ["/home/user/Downloads", validDir, "/home/user/Downloads"]);
});

test("Linux native helper responds cleanly to support and windows over --stdio", async () => {
  if (process.platform !== "linux") return;
  const helper = path.resolve("native/linux/flow-ui.py");
  const client = linuxClient({helper, timeout: 6000});
  const res = await client(async ({call}) => {
    const sup = await call("support");
    const win = await call("windows");
    return {sup, win};
  });
  assert.ok(["ready", "chrome", "permission"].includes(res.sup.mac));
  assert.equal(typeof res.sup.downloads, "string");
  assert.ok(Array.isArray(res.win.windows));
});

test("Panel renders Linux Downloads and linuxPickDownloads when desktop is linux", async () => {
  const {outputFiles} = buildSync({entryPoints: ["src/ui/flow-studio.ts"], bundle: true, write: false, format: "cjs"});
  const button = {dataset: {downloadAction: "linuxPickDownloads"}, isConnected: true};
  const sandbox = {module: {exports: {}}, window: {clearTimeout}, document: {
    getElementById: id => id === "flow-draft" ? {} : null,
    querySelector: () => null,
    querySelectorAll: name => name === "[data-download-action]" ? [button] : [],
  }};
  vm.runInNewContext(outputFiles[0].text, sandbox);
  const calls = [];
  const panel = sandbox.module.exports.flowStudioPanel({
    canAsk: () => false, redraw() {}, visible: () => true, project: () => "local", escape: v => v,
    async call(args) {
      calls.push(JSON.parse(JSON.stringify(args)));
      if (args.action === "status") {
        return {connected: true, direct: true, mac: "ready", desktop: "linux", linkId: "a", downloads: {custom: false}};
      }
      return {downloads: args.action === "linuxPickDownloads" ? {custom: true, name: "Descargas"} : {custom: false}};
    },
  });
  await panel.refresh();
  assert.match(panel.modal("x"), /Linux Downloads/);
  assert.match(panel.modal("x"), /linuxPickDownloads/);
});
