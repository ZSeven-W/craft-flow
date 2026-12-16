import {execFile, spawn} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {promisify} from "node:util";
import {installedLinuxChrome} from "./runtime-env.mjs";

function helperPath() {
  const base = typeof __dirname === "string"
    ? __dirname
    : path.dirname(path.resolve(process.argv[1] || "dist/server.cjs"));
  return path.join(base, "linux", "flow-ui.py");
}

function pythonBin() {
  return fs.existsSync("/usr/bin/python3") ? "/usr/bin/python3" : "python3";
}

function helperEnv() {
  const env = {};
  for (const name of [
    "HOME", "USER", "LOGNAME", "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR",
    "XDG_CURRENT_DESKTOP", "XDG_SESSION_TYPE", "DBUS_SESSION_BUS_ADDRESS",
    "AT_SPI_BUS_ADDRESS", "PATH", "LANG", "LC_ALL", "CRAFT_FLOW_CHROME_PATH",
  ]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return env;
}

export async function openLinuxChrome(url, {chrome = installedLinuxChrome(), start = spawn} = {}) {
  if (!chrome) throw new Error("Chrome unavailable");
  await new Promise((resolve, reject) => {
    const child = start(chrome, ["--force-renderer-accessibility", url], {
      env: helperEnv(),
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

export async function pickLinuxDownloads(signal, {helper = helperPath(), python = pythonBin()} = {}) {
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

export function linuxClient({helper = helperPath(), python = pythonBin(), start = spawn, timeout = 35_000} = {}) {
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
      if (ended || pending || !["support", "windows", "musicFront", "open", "show", "exists", "snapshot", "action"].includes(command)) {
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
