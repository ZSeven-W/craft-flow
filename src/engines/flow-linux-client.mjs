import {execFile, spawn} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {promisify} from "node:util";
import {installedLinuxChrome} from "./runtime-env.mjs";

// One short-lived AT-SPI2 process per operation. The renderer has no
// generic action/selector endpoint. Only this module talks to the local helper.
function helperPath() {
  if (typeof __dirname === "string") {
    return path.join(__dirname, "linux", "flow-ui.py");
  }
  const entryDir = path.dirname(path.resolve(process.argv[1] || "dist/server.cjs"));
  for (const candidate of [
    path.join(entryDir, "linux", "flow-ui.py"),
    path.resolve(entryDir, "..", "dist", "linux", "flow-ui.py"),
    path.resolve(entryDir, "..", "native", "linux", "flow-ui.py"),
  ]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.join(entryDir, "linux", "flow-ui.py");
}

export function linuxPythonBin() {
  const override = process.env.CRAFT_FLOW_LINUX_PYTHON;
  if (override && fs.existsSync(override)) return override;
  // Prefer system Python on Arch/Ubuntu where python-gobject / python3-gi live,
  // avoiding uv/pyenv/virtualenv interpreters earlier in PATH.
  return fs.existsSync("/usr/bin/python3") ? "/usr/bin/python3" : "python3";
}

function helperEnv() {
  const env = {};
  for (const name of [
    "HOME", "USER", "LOGNAME", "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR",
    "XDG_CURRENT_DESKTOP", "XDG_SESSION_TYPE", "XDG_SESSION_DESKTOP",
    "XDG_CONFIG_HOME", "XDG_DATA_HOME", "DESKTOP_SESSION",
    "DBUS_SESSION_BUS_ADDRESS", "AT_SPI_BUS_ADDRESS", "PATH", "LANG", "LC_ALL",
    "CRAFT_FLOW_CHROME_PATH", "CRAFT_FLOW_EDGE_PATH",
  ]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return env;
}

export async function openLinuxChrome(url, {chrome = installedLinuxChrome(), start = spawn} = {}) {
  if (!chrome) throw new Error("Chrome or Chromium unavailable");
  await new Promise((resolve, reject) => {
    const child = start(chrome, ["--new-window", "--force-renderer-accessibility", url], {
      env: {
        ...helperEnv(),
        ACCESSIBILITY_ENABLED: "1",
        GNOME_ACCESSIBILITY: "1",
        QT_ACCESSIBILITY: "1",
      },
      stdio: "ignore",
      detached: true,
      shell: false,
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

// Flow and Music share the same allowlisted native browser selection.
// No executable, profile, URL or sign-in details cross the UI boundary.
export async function openLinuxMusic(url, withClient = linuxClient()) {
  if (url !== "https://www.flowmusic.app/session") throw new Error("Unexpected music URL");
  const result = await withClient(client => client.call("openMusic"));
  if (result?.opened !== true) throw new Error("Chrome, Chromium or Edge unavailable");
}

export async function pickLinuxDownloads(signal, {helper = helperPath(), python = linuxPythonBin()} = {}) {
  const {stdout} = await promisify(execFile)(python, [helper, "--pick-downloads"], {
    env: helperEnv(),
    signal,
    timeout: 120_000,
    maxBuffer: 128 * 1024,
    encoding: "utf8",
  });
  const result = JSON.parse(stdout);
  if (result?.cancelled === true) return null;
  if (typeof result?.directory !== "string") throw new Error("Folder selection failed");
  return result.directory;
}

export function linuxClient({helper = helperPath(), python = linuxPythonBin(), start = spawn, timeout = 35_000} = {}) {
  return async function withClient(operation, signal) {
    signal?.throwIfAborted();
    const env = helperEnv();
    const child = start(python, [helper, "--stdio"], {stdio: ["pipe", "pipe", "ignore"], env});
    let buffer = "", pending, ended = false;
    function finish() {
      if (ended) return;
      ended = true;
      const task = pending;
      pending = undefined;
      task?.reject(signal?.reason || new Error("Linux Flow helper unavailable"));
      child.stdin.destroy();
      if (child.exitCode === null) child.kill();
    }
    const timer = setTimeout(finish, timeout);
    signal?.addEventListener("abort", finish, {once: true});
    child.on("error", finish);
    child.once("close", finish);
    child.stdin.on("error", finish);
    child.stdout.on("error", finish);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", part => {
      buffer += part;
      if (!pending || buffer.length > 2 * 1024 * 1024) return finish();
      const line = buffer.indexOf("\n");
      if (line < 0) return;
      if (line !== buffer.length - 1) return finish();
      try {
        const value = JSON.parse(buffer);
        if (!value || typeof value !== "object" || Array.isArray(value)) return finish();
        buffer = "";
        pending.resolve(value);
        pending = undefined;
      } catch {
        finish();
      }
    });
    function call(command, ...args) {
      signal?.throwIfAborted();
      if (ended || pending || !["support", "windows", "musicFront", "openMusic", "open", "show", "exists", "snapshot", "action"].includes(command)) {
        throw new Error("Invalid Linux Flow request");
      }
      const line = [command, ...args.map(v => Buffer.from(String(v), "utf8").toString("hex"))].join("\t");
      if (line.length > 65536) throw new Error("Linux Flow request too large");
      return new Promise((resolve, reject) => {
        pending = {resolve, reject};
        child.stdin.write(line + "\n");
      });
    }
    try {
      return await operation({call});
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      finish();
    }
  };
}
