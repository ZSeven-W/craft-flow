import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { getRuntimeHealth } from "../src/engines/runtime-env.mjs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { buildSync } from "esbuild";
import {
  defaultLinuxDownloads,
  detectLinuxBrowserSandbox,
  inspectLinuxDownloads,
  parseXdgUserDirs,
  pickLinuxDownloads,
  preferredLinuxDialogOrder,
} from "../src/engines/flow-linux-client.mjs";
import { createCdpFlowDriver } from "../src/engines/flow-cdp-driver.mjs";
import { linuxDownloads } from "../src/engines/flow-windows-downloads.mjs";
import { openFlowMusic } from "../src/engines/music-file.mjs";
import { flowSetup } from "../src/engines/flow-tasks.mjs";

test("Linux XDG user-dirs fallback and desktop dialog ordering prefer kdialog on KDE and zenity on GNOME", (t) => {
  assert.deepEqual(preferredLinuxDialogOrder("KDE:plasma"), ["kdialog", "zenity"]);
  assert.deepEqual(preferredLinuxDialogOrder("GNOME:ubuntu"), ["zenity", "kdialog"]);
  assert.deepEqual(preferredLinuxDialogOrder("Hyprland:"), ["zenity", "kdialog"]);

  const tmpCfg = fs.mkdtempSync(path.join(os.tmpdir(), "cf-xdg-"));
  t.after(() => fs.rmSync(tmpCfg, { force: true, recursive: true }));
  fs.writeFileSync(path.join(tmpCfg, "user-dirs.dirs"), '# comment\nXDG_DOWNLOAD_DIR="$HOME/Descargas/"\n');
  assert.equal(parseXdgUserDirs(tmpCfg, "/home/alice"), "/home/alice/Descargas");
  assert.equal(parseXdgUserDirs(tmpCfg, "/home/a$&b$1"), "/home/a$&b$1/Descargas");
  assert.equal(parseXdgUserDirs(path.join(tmpCfg, "missing"), "/home/alice"), "");

  // Root "/" and control chars must be rejected in user-dirs.dirs
  const rootCfg = path.join(tmpCfg, "root-cfg");
  fs.mkdirSync(rootCfg);
  fs.writeFileSync(path.join(rootCfg, "user-dirs.dirs"), 'XDG_DOWNLOAD_DIR="/"\n');
  assert.equal(parseXdgUserDirs(rootCfg, "/home/alice"), "");

  // defaultLinuxDownloads must honor caller-supplied { home, configHome } and strip trailing slashes
  if (process.platform !== "win32") {
    const fakeHome = path.join(tmpCfg, "alice-home");
    fs.mkdirSync(fakeHome);
    assert.equal(defaultLinuxDownloads({ home: fakeHome, configHome: tmpCfg }), path.posix.join(fakeHome, "Descargas"));
    assert.equal(defaultLinuxDownloads({ home: fakeHome, configHome: rootCfg }), path.posix.join(fakeHome, "Downloads"));
  }
});

test("pickLinuxDownloads invokes kdialog/zenity cleanly and returns null on cancel", async () => {
  const calls = [];
  const chosen = await pickLinuxDownloads(undefined, {
    startDir: "/home/user/Downloads",
    order: ["kdialog", "zenity"],
    findBin: (name) => (name === "kdialog" ? "/usr/bin/kdialog" : null),
    run: async (bin, args) => {
      calls.push([bin, args]);
      return { stdout: "/home/user/Descargas/\n" };
    },
  });
  assert.equal(chosen, "/home/user/Descargas");
  assert.equal(calls[0][0], "/usr/bin/kdialog");
  assert.equal(calls[0][1][0], "--getexistingdirectory");

  const cancelled = await pickLinuxDownloads(undefined, {
    startDir: "/home/user/Downloads",
    order: ["zenity"],
    findBin: () => "/usr/bin/zenity",
    run: async () => {
      const err = new Error("cancel");
      err.code = 1;
      throw err;
    },
  });
  assert.equal(cancelled, null);
});

test("Linux Flow Music opens only the fixed studio URL via CDP driver", async () => {
  const studio = "https://www.flowmusic.app/session";
  const opened = [];
  const driver = createCdpFlowDriver({
    dataDir: os.tmpdir(),
    getBrowserBin: () => "/usr/bin/google-chrome-stable",
    detectTargets: () => [{ wsUrl: "ws://127.0.0.1:9222/devtools/browser/live", port: 9222 }],
    connect: async () => ({
      isOpen: () => true,
      send: async (method, params) => {
        opened.push([method, params]);
        if (method === "Target.getTargets") return { targetInfos: [] };
        if (method === "Target.createTarget") return { targetId: "m1" };
        return {};
      },
      close() {},
    }),
  });
  assert.deepEqual(await openFlowMusic((url) => driver.openMusic(url)), { opened: true });
  await assert.rejects(driver.openMusic(studio + "/unexpected"), /Unexpected music URL/);
  assert.ok(opened.some(([m, p]) => m === "Target.createTarget" && p.url === studio));
  driver.close();
});

test("Linux picks a POSIX download folder, rejects symlinks and unsafe paths, preserves on cancel and resets", {
  skip: process.platform === "win32",
}, async t => {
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
  const driver = createCdpFlowDriver({
    dataDir: root,
    folders,
    defaultDownloads: () => "/home/user/Downloads",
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

test("Panel renders Linux Downloads, preview badge, and CDP guidance (not macOS Settings) when desktop is linux", async () => {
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
  assert.match(connectedHtml, /CDP/);

  statusReply = {connected: false, mac: "permission", desktop: "linux", downloads: {custom: false}};
  await panel.refresh();
  const permHtml = panel.modal("x");
  assert.match(permHtml, /remote-debugging|Node\.js/);
  assert.doesNotMatch(permHtml, /System Settings|macPermission|AT-SPI2|flow-ui\.py/);

  statusReply = {connected: false, mac: "unavailable", desktop: "linux", downloads: {custom: false}};
  await panel.refresh();
  const unavailableHtml = panel.modal("x");
  assert.match(unavailableHtml, /Node\.js >= 22/);
  assert.match(unavailableHtml, /WebSocket/);
  assert.match(unavailableHtml, /CDP/);
  assert.doesNotMatch(unavailableHtml, /AT-SPI2|flow-ui\.py|System Settings/);
});

test("First-run setupStatus renders Linux CDP and browser hints cleanly", async () => {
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
  assert.match(html, /remote debugging|允许远程调试/);
  assert.doesNotMatch(html, /System Settings|AT-SPI2/);
});

test("inspectLinuxDownloads and defaultLinuxDownloads reconcile Snap and Flatpak sandbox download dirs", {
  skip: process.platform === "win32",
}, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-sandbox-dl-"));
  t.after(() => fs.rmSync(tmp, { force: true, recursive: true }));
  const fakeHome = path.join(tmp, "home");
  const fakeCfg = path.join(fakeHome, ".config");
  const snapDl = path.join(fakeHome, "snap", "chromium", "common", "Downloads");
  const flatpakDl = path.join(fakeHome, ".var", "app", "org.chromium.Chromium", "Downloads");
  fs.mkdirSync(fakeCfg, { recursive: true });
  fs.writeFileSync(path.join(fakeCfg, "user-dirs.dirs"), 'XDG_DOWNLOAD_DIR="$HOME/Downloads"\n');

  assert.deepEqual(detectLinuxBrowserSandbox("/usr/bin/google-chrome-stable"), { sandbox: "none", browserId: null });
  assert.deepEqual(detectLinuxBrowserSandbox("/snap/bin/chromium"), { sandbox: "snap", browserId: "chromium" });
  assert.deepEqual(
    detectLinuxBrowserSandbox("/var/lib/flatpak/exports/bin/org.chromium.Chromium"),
    { sandbox: "flatpak", browserId: "org.chromium.Chromium" }
  );

  // Snap dir exists -> reconciled cleanly with diagnostic note
  const snapInfo = inspectLinuxDownloads({
    home: fakeHome,
    configHome: fakeCfg,
    browserBin: "/snap/bin/chromium",
    exists: (p) => p === snapDl,
  });
  assert.equal(snapInfo.sandbox, "snap");
  assert.equal(snapInfo.browserId, "chromium");
  assert.equal(snapInfo.directory, snapDl);
  assert.match(snapInfo.note, /Snap Chromium is sandboxed/);
  assert.equal(
    defaultLinuxDownloads({ home: fakeHome, configHome: fakeCfg, browserBin: "/snap/bin/chromium", exists: (p) => p === snapDl }),
    snapDl
  );

  // Flatpak dir exists -> reconciled cleanly with diagnostic note
  const fpInfo = inspectLinuxDownloads({
    home: fakeHome,
    configHome: fakeCfg,
    browserBin: "/var/lib/flatpak/exports/bin/org.chromium.Chromium",
    exists: (p) => p === flatpakDl,
  });
  assert.equal(fpInfo.sandbox, "flatpak");
  assert.equal(fpInfo.browserId, "org.chromium.Chromium");
  assert.equal(fpInfo.directory, flatpakDl);
  assert.match(fpInfo.note, /Flatpak browser \(org\.chromium\.Chromium\) is sandboxed/);

  // Non-sandboxed browser -> plain XDG dir, empty note
  const hostInfo = inspectLinuxDownloads({
    home: fakeHome,
    configHome: fakeCfg,
    browserBin: "/usr/bin/google-chrome-stable",
  });
  assert.equal(hostInfo.sandbox, "none");
  assert.equal(hostInfo.note, "");
  assert.equal(hostInfo.directory, path.posix.join(fakeHome, "Downloads"));

  // Symlinked or file-backed sandbox Downloads paths must be rejected and fall back to baseDirectory
  if (process.platform !== "win32") {
    const decoyDir = path.join(tmp, "decoy");
    fs.mkdirSync(decoyDir, { recursive: true });
    fs.mkdirSync(path.dirname(snapDl), { recursive: true });
    fs.symlinkSync(decoyDir, snapDl, "dir");
    const symlinkSnap = inspectLinuxDownloads({
      home: fakeHome,
      configHome: fakeCfg,
      browserBin: "/snap/bin/chromium",
    });
    assert.equal(symlinkSnap.directory, path.posix.join(fakeHome, "Downloads"));

    fs.mkdirSync(path.dirname(flatpakDl), { recursive: true });
    fs.writeFileSync(flatpakDl, "not-a-directory");
    const fileFlatpak = inspectLinuxDownloads({
      home: fakeHome,
      configHome: fakeCfg,
      browserBin: "/var/lib/flatpak/exports/bin/org.chromium.Chromium",
    });
    assert.equal(fileFlatpak.directory, path.posix.join(fakeHome, "Downloads"));
  }
});

test("Linux discovers per-user Flatpak Chrome, Chromium and Edge with or without XDG_DATA_HOME", () => {
  const code = buildSync({ entryPoints: ["src/engines/runtime-env.mjs"], platform: "node", bundle: true, format: "cjs", write: false }).outputFiles[0].text;
  for (const xdg of ["", "relative", "/home/me/My Data"]) {
    const exported = (xdg.startsWith("/") ? xdg : "/home/me/.local/share") + "/flatpak/exports/bin/";
    const installed = new Set([exported + "org.chromium.Chromium", exported + "com.microsoft.Edge"]);
    const sandbox = {
      module: { exports: {} }, process: { platform: "linux", env: { XDG_DATA_HOME: xdg } },
      require: (name) => ({
        "node:path": path.posix, "node:os": { homedir: () => "/home/me" }, "node:child_process": {},
        "node:fs": {
          constants: fs.constants,
          accessSync(file) { if (!installed.has(file)) throw Error("not installed"); },
          statSync() { return { isFile: () => true }; },
        },
      }[name]),
    };
    vm.runInNewContext(code, sandbox);
    const { installedLinuxChrome, installedLinuxEdge } = sandbox.module.exports;
    assert.equal(installedLinuxChrome(), exported + "org.chromium.Chromium");
    assert.equal(installedLinuxEdge(), exported + "com.microsoft.Edge");
    installed.add(exported + "com.google.Chrome");
    assert.equal(installedLinuxChrome(), exported + "com.google.Chrome");
  }
});

test("Linux uses connected browser's downloads over default browser and rejects symlinked ancestors", {
  skip: process.platform === "win32",
}, async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cf-flatpak-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const app = path.join(home, ".var/app/com.microsoft.Edge");
  const downloads = path.join(app, "Downloads");
  fs.mkdirSync(downloads, { recursive: true });
  const driver = createCdpFlowDriver({
    home,
    getBrowserBin: () => "/usr/bin/google-chrome-stable",
    detectTargets: () => [{
      wsUrl: "ws://127.0.0.1:9222/devtools/browser/edge",
      source: path.join(app, "config/microsoft-edge/DevToolsActivePort"),
    }],
    connect: async () => ({ send: async () => ({}), isOpen: () => true, close() {} }),
  });
  t.after(() => driver.close());
  const host = await driver.downloadsDirectory();
  assert.notEqual(host, downloads);
  await driver.attachExisting();
  assert.equal(await driver.downloadsDirectory(), downloads);
  fs.renameSync(app, app + "-other");
  fs.symlinkSync(app + "-other", app, "dir");
  assert.equal(await driver.downloadsDirectory(), host);
});

test("Naked-Eye 3D selects available Linux CJK fonts before Latin fallbacks for captions and badges", () => {
  execFileSync(getRuntimeHealth().pythonPath || "python3", ["-B", "-c", `
import runpy, sys
from unittest.mock import patch
pack = runpy.run_path(sys.argv[1])
latin = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
for cjk in ("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", "/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc"):
    with patch("os.path.exists", side_effect=lambda p: p in (latin, cjk)), patch("PIL.ImageFont.truetype", side_effect=lambda p, size: p):
        for text in ("破框 3D", "ひらがな", "한국어"):
            assert pack["load_font"](28, text) == cjk
        assert pack["load_font"](28, "POP!") == latin

# Both render paths must forward their text to the selector.
from PIL import Image
render = pack["render_popout_frame"]
class Selected(Exception):
    pass
def check_text(size, text=""):
    raise Selected(text)
bg = Image.new("RGBA", (320, 400))
with patch.dict(render.__globals__, {"load_font": check_text}):
    for badge, caption in [("漫画", ""), ("", "破框")]:
        try:
            render(320, 400, bg, bg, [], pack["STYLES"]["warm-comic"], 1.2, 5, 26, badge, caption)
        except Selected as selected:
            assert str(selected) == badge + caption
        else:
            raise AssertionError("No font selected")
`, "src/workflows/naked-eye-3d/run.py"]);
});
