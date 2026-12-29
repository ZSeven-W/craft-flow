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

export const FLATPAK_BROWSER_IDS = ["com.google.Chrome", "org.chromium.Chromium", "com.microsoft.Edge"];
export const FLATPAK_EXPORT_RE = /(?:^|\/)flatpak\/exports\/bin\/(com\.google\.Chrome|org\.chromium\.Chromium|com\.microsoft\.Edge)$/;

export function isSnapChromium(browserBin, {
  realpath = fs.realpathSync,
  stat = fs.statSync,
  readFile = fs.readFileSync,
} = {}) {
  if (!browserBin || typeof browserBin !== "string") return false;
  if (browserBin.startsWith("/snap/")) return true;
  try {
    const real = realpath(browserBin);
    if (real.startsWith("/snap/") || real === "/usr/bin/snap") return true;
  } catch {}
  // Ubuntu's transitional /usr/bin/chromium-browser package is a small shell wrapper invoking Snap Chromium.
  if (path.basename(browserBin) === "chromium-browser") {
    try {
      const st = stat(browserBin);
      if (st.isFile() && st.size > 0 && st.size <= 8192) {
        const script = readFile(browserBin, "utf8");
        if (script.startsWith("#!") && /\/snap\/bin\/chromium|\bsnap\s+run\s+chromium\b/.test(script)) return true;
      }
    } catch {}
  }
  return false;
}

export function flatpakBrowserId(browserBin) {
  if (!browserBin || typeof browserBin !== "string") return null;
  return FLATPAK_EXPORT_RE.exec(browserBin)?.[1] || null;
}

export function detectLinuxBrowserSandbox(browserBin, options = {}) {
  // A live profile is stronger evidence than the first installed browser.
  // Never derive a directory or an app ID from an arbitrary debugger URL.
  const { home, portFile } = options;
  if (home && path.posix.isAbsolute(home) && portFile && path.posix.isAbsolute(portFile)) {
    const profile = path.posix.relative(home, portFile);
    if (/^(?:snap|\.snap\/data)\/chromium\/common\//.test(profile)) {
      return { sandbox: "snap", browserId: "chromium" };
    }
    for (const browserId of FLATPAK_BROWSER_IDS) {
      if (profile.startsWith(`.var/app/${browserId}/config/`)) return { sandbox: "flatpak", browserId };
    }
    return { sandbox: "none", browserId: null };
  }
  if (!browserBin || typeof browserBin !== "string") {
    return { sandbox: "none", browserId: null };
  }
  if (isSnapChromium(browserBin, options)) {
    return { sandbox: "snap", browserId: "chromium" };
  }
  const flatpakId = flatpakBrowserId(browserBin);
  if (flatpakId) {
    return { sandbox: "flatpak", browserId: flatpakId };
  }
  return { sandbox: "none", browserId: null };
}

export function inspectLinuxDownloads({
  home = os.homedir(),
  configHome = process.env.XDG_CONFIG_HOME || path.join(home, ".config"),
  browserBin = null,
  portFile = null,
  exists = null,
  lstat = fs.lstatSync,
  realpath = fs.realpathSync,
  stat = fs.statSync,
  readFile = fs.readFileSync,
} = {}) {
  let baseDirectory = "";
  const xdgBin = findExecutable("xdg-user-dir");
  if (xdgBin) {
    try {
      const out = execFileSync(xdgBin, ["DOWNLOAD"], {
        encoding: "utf8",
        timeout: 2_000,
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...dialogEnv(), HOME: home, XDG_CONFIG_HOME: configHome },
      }).trim();
      baseDirectory = normalizeLinuxDir(out);
    } catch {}
  }
  if (!baseDirectory) {
    baseDirectory = parseXdgUserDirs(configHome, home) || normalizeLinuxDir(path.posix.join(home, "Downloads"));
  }

  const { sandbox, browserId } = detectLinuxBrowserSandbox(browserBin, { home, portFile, realpath, stat, readFile });
  const candidates = [];
  const pushCandidate = (raw) => {
    const cleaned = normalizeLinuxDir(raw);
    if (cleaned && !candidates.includes(cleaned)) candidates.push(cleaned);
  };
  if (sandbox === "snap" && home && path.isAbsolute(home)) {
    pushCandidate(path.posix.join(home, "snap", "chromium", "common", "Downloads"));
    pushCandidate(path.posix.join(home, ".snap", "data", "chromium", "common", "Downloads"));
  } else if (sandbox === "flatpak" && browserId && home && path.isAbsolute(home)) {
    pushCandidate(path.posix.join(home, ".var", "app", browserId, "Downloads"));
  }
  pushCandidate(baseDirectory);

  const isRealDirectory = exists ?? ((dir) => {
    try {
      const st = lstat(dir);
      return !st.isSymbolicLink() && st.isDirectory() &&
        realpath(dir) === path.posix.join(realpath(home), path.posix.relative(home, dir));
    } catch {
      return false;
    }
  });
  const existingSandboxDir = sandbox !== "none"
    ? candidates.find((dir) => dir !== baseDirectory && isRealDirectory(dir))
    : null;
  const directory = existingSandboxDir || baseDirectory;
  const note = sandbox === "snap"
    ? `Snap Chromium is sandboxed. If downloads are not detected in ${directory}, check ${path.posix.join(home, "snap", "chromium", "common", "Downloads")} or choose your browser download folder manually.`
    : sandbox === "flatpak"
      ? `Flatpak browser (${browserId}) is sandboxed. If downloads are not detected in ${directory}, check ${path.posix.join(home, ".var", "app", browserId, "Downloads")} or choose your browser download folder manually.`
      : "";

  return { directory, baseDirectory, sandbox, browserId, candidates, note };
}

export function defaultLinuxDownloads(options = {}) {
  return inspectLinuxDownloads(options).directory;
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
      if (err?.code === "ENOENT") continue;
      // Non-zero exit from kdialog/zenity indicates user cancelled the dialog.
      if (typeof err?.code === "number") return null;
      throw err;
    }
  }
  const err = new Error(
    "未检测到系统文件夹选择器（zenity 或 kdialog）。请安装 zenity（Ubuntu/GNOME: sudo apt install zenity）或 kdialog（Arch/KDE: sudo pacman -S kdialog）后重试。\nNo native folder picker found (zenity or kdialog). Install zenity (Ubuntu/GNOME: sudo apt install zenity) or kdialog (Arch/KDE: sudo pacman -S kdialog) and try again."
  );
  err.code = "DOWNLOAD_PICKER_MISSING";
  err.downloadPickerMissing = true;
  throw err;
}
