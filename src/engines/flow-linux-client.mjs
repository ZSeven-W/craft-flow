// Native GNU/Linux desktop utilities (zero Python / zero AT-SPI2):
// XDG downloads directory resolution and native kdialog/zenity folder picker.
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

function findExecutable(name) {
  const dirs = String(process.env.PATH || "/usr/local/bin:/usr/bin:/bin")
    .split(path.delimiter)
    .filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {}
  }
  return null;
}

function dialogEnv() {
  const env = {};
  for (const name of [
    "HOME", "USER", "LOGNAME", "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR",
    "XDG_CURRENT_DESKTOP", "XDG_SESSION_TYPE", "XDG_SESSION_DESKTOP",
    "XDG_CONFIG_HOME", "XDG_DATA_HOME", "DESKTOP_SESSION",
    "DBUS_SESSION_BUS_ADDRESS", "PATH", "LANG", "LC_ALL",
  ]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return env;
}

function normalizeLinuxDir(raw) {
  if (typeof raw !== "string" || !raw || /[\x00-\x1f\x7f]/.test(raw) || !path.posix.isAbsolute(raw)) {
    return "";
  }
  const normalized = path.posix.normalize(raw).replace(/\/+$/, "");
  if (!normalized || normalized === "/" || normalized.length > 4096) return "";
  return normalized;
}

export function parseXdgUserDirs(configHome, home) {
  const file = path.join(configHome, "user-dirs.dirs");
  try {
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#") || !line.startsWith("XDG_DOWNLOAD_DIR=")) continue;
      let val = line.slice("XDG_DOWNLOAD_DIR=".length).trim();
      if (val.length >= 2 && val.startsWith('"') && val.endsWith('"')) {
        val = val.slice(1, -1);
      }
      val = val.replace(/\$HOME/g, () => home);
      const cleaned = normalizeLinuxDir(val);
      if (cleaned) return cleaned;
    }
  } catch {}
  return "";
}

export function defaultLinuxDownloads({ home = os.homedir(), configHome = process.env.XDG_CONFIG_HOME || path.join(home, ".config") } = {}) {
  const xdgBin = findExecutable("xdg-user-dir");
  if (xdgBin) {
    try {
      const out = execFileSync(xdgBin, ["DOWNLOAD"], {
        encoding: "utf8",
        timeout: 2_000,
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...dialogEnv(), HOME: home, XDG_CONFIG_HOME: configHome },
      }).trim();
      const cleaned = normalizeLinuxDir(out);
      if (cleaned) return cleaned;
    } catch {}
  }
  return parseXdgUserDirs(configHome, home) || normalizeLinuxDir(path.posix.join(home, "Downloads"));
}

export function preferredLinuxDialogOrder(
  desktopEnv = `${process.env.XDG_CURRENT_DESKTOP || ""}:${process.env.DESKTOP_SESSION || ""}`
) {
  const low = String(desktopEnv || "").toLowerCase();
  if (low.includes("kde") || low.includes("plasma")) return ["kdialog", "zenity"];
  return ["zenity", "kdialog"];
}

export async function pickLinuxDownloads(
  signal,
  {
    startDir = defaultLinuxDownloads(),
    order = preferredLinuxDialogOrder(),
    findBin = findExecutable,
    run = execFileAsync,
  } = {}
) {
  const title = "Craft Flow · Choose browser download folder / 选择浏览器下载文件夹";
  for (const tool of order) {
    const bin = findBin(tool);
    if (!bin) continue;
    const args = tool === "kdialog"
      ? ["--getexistingdirectory", startDir, "--title", title]
      : ["--file-selection", "--directory", `--filename=${startDir.replace(/\/+$/, "")}/`, `--title=${title}`];
    try {
      const { stdout } = await run(bin, args, {
        env: dialogEnv(),
        signal,
        timeout: 120_000,
        maxBuffer: 128 * 1024,
        encoding: "utf8",
      });
      let chosen = String(stdout || "").trim();
      if (chosen.length > 1) chosen = chosen.replace(/\/+$/, "");
      return chosen || null;
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      // Non-zero exit from kdialog/zenity indicates user cancelled the dialog.
      if (typeof err?.code === "number") return null;
    }
  }
  return null;
}
