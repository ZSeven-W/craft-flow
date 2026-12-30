import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const windows=process.platform==="win32";
const PREFERRED_BIN_DIRS = windows ? [] :
  process.platform === "darwin"
    ? ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", path.join(os.homedir(), ".local", "bin")]
    : ["/usr/local/bin", path.join(os.homedir(), ".local", "bin")];
const SYSTEM_FALLBACK_BIN_DIRS = windows ? [] : ["/usr/bin", "/bin"];

let macCltInstalledCache = null;
function isMacCltInstalled() {
  if (process.platform !== "darwin") return true;
  if (macCltInstalledCache !== null) return macCltInstalledCache;
  try {
    execFileSync("/usr/bin/xcode-select", ["-p"], { stdio: "ignore", timeout: 1500 });
    macCltInstalledCache = true;
  } catch {
    macCltInstalledCache = false;
  }
  return macCltInstalledCache;
}

// Rendering candidates only. Interactive sessions use the native allowlist.
const windowsChrome = windows ? [process.env.ProgramFiles,process.env["ProgramFiles(x86)"],process.env.LOCALAPPDATA]
  .filter(dir => dir && path.isAbsolute(dir))
  .map(dir => path.join(dir,"Google","Chrome","Application","chrome.exe")) : [];

const windowsEdge = windows ? [process.env.ProgramFiles,process.env["ProgramFiles(x86)"],process.env.LOCALAPPDATA]
  .filter(dir => dir && path.isAbsolute(dir))
  .map(dir => path.join(dir,"Microsoft","Edge","Application","msedge.exe")) : [];

const flatpakUserBin = path.join(
  path.isAbsolute(process.env.XDG_DATA_HOME || "") ? process.env.XDG_DATA_HOME : path.join(os.homedir(), ".local", "share"),
  "flatpak", "exports", "bin"
);

const linuxChrome = process.platform === "linux" ? [
  process.env.CRAFT_FLOW_CHROME_PATH,
  "/usr/bin/google-chrome-stable",
  "/usr/bin/google-chrome",
  "/opt/google/chrome/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/snap/bin/chromium",
  "/var/lib/flatpak/exports/bin/com.google.Chrome",
  "/var/lib/flatpak/exports/bin/org.chromium.Chromium",
  path.join(flatpakUserBin, "com.google.Chrome"),
  path.join(flatpakUserBin, "org.chromium.Chromium"),
].filter(Boolean) : [];

const linuxEdge = process.platform === "linux" ? [
  process.env.CRAFT_FLOW_EDGE_PATH,
  "/usr/bin/microsoft-edge-stable",
  "/usr/bin/microsoft-edge",
  "/opt/microsoft/msedge/msedge",
  "/var/lib/flatpak/exports/bin/com.microsoft.Edge",
  path.join(flatpakUserBin, "com.microsoft.Edge"),
].filter(Boolean) : [];

export function installedLinuxChrome() {
  return linuxChrome.find(p => isExecutableFile(p)) || null;
}

export function installedLinuxEdge() {
  return linuxEdge.find(p => isExecutableFile(p)) || null;
}

const CHROME_CANDIDATES = [
  process.env.CRAFT_FLOW_CHROME_PATH,
  ...windowsChrome,
  ...windowsEdge,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  ...linuxChrome,
  ...linuxEdge,
  "/usr/bin/google-chrome-stable",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

let cachedHealth = null;

function isExecutableFile(p) {
  if (!p || typeof p !== "string") return false;
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function collectCandidatePaths(envOverride, binName) {
  const seen = new Set();
  const list = [];
  const push = (p) => {
    if (!p) return;
    const resolved = path.resolve(p);
    if (!seen.has(resolved) && isExecutableFile(resolved)) {
      seen.add(resolved);
      list.push(resolved);
    }
  };

  if (envOverride) push(envOverride);
  if(windows){
    for(const raw of (process.env.PATH||"").split(path.delimiter)){
      const dir=raw.replace(/^"|"$/g,"");
      if(!path.isAbsolute(dir) || /[\\/]WindowsApps[\\/]?$/i.test(dir))continue;
      push(path.join(dir,binName+".exe"));
      if(binName==="python3")push(path.join(dir,"python.exe"));
    }
    return list;
  }

  // Explicit Homebrew / standard dirs first (essential when Antigravity launches from macOS Dock!)
  for (const dir of PREFERRED_BIN_DIRS) {
    push(path.join(dir, binName));
  }

  // Also inspect PATH entries (e.g. pyenv, conda, nvm, custom toolchains)
  for (const dir of String(process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    // Defer /usr/bin on macOS until last so /usr/bin/python3 stub never preempts Homebrew/pyenv
    if (process.platform === "darwin" && path.resolve(dir) === "/usr/bin") continue;
    push(path.join(dir, binName));
  }

  // System fallback dirs last; skip /usr/bin/python3 on macOS if CLT isn't installed (prevents GUI popup)
  for (const dir of SYSTEM_FALLBACK_BIN_DIRS) {
    if (process.platform === "darwin" && dir === "/usr/bin" && binName === "python3" && !isMacCltInstalled()) {
      continue;
    }
    push(path.join(dir, binName));
  }

  return list;
}

function parseSemverPair(ver) {
  const m = String(ver || "").match(/(\d+)\.(\d+)/);
  if (!m) return [0, 0];
  return [Number(m[1]), Number(m[2])];
}

function probePythonCandidate(pyPath) {
  try {
    const out = execFileSync(
      pyPath,
      [
        "-c",
        "import sys, json\ntry:\n import PIL\n v = getattr(PIL, '__version__', '0.0')\nexcept Exception:\n v = ''\nprint(json.dumps({'py': f'{sys.version_info[0]}.{sys.version_info[1]}.{sys.version_info[2]}', 'pil': v}))",
      ],
      { encoding: "utf8", timeout: 4000, windowsHide:true, stdio: ["ignore", "pipe", "ignore"] }
    );
    const parsed = JSON.parse(out.trim());
    const [maj, min] = parseSemverPair(parsed.pil);
    const pillowSupported = Boolean(parsed.pil && (maj > 9 || (maj === 9 && min >= 1)));
    return {
      path: pyPath,
      version: parsed.py || "",
      hasPillow: Boolean(parsed.pil),
      pillowVersion: parsed.pil || "",
      pillowSupported,
    };
  } catch {
    return null;
  }
}

function resolvePython() {
  const candidates = collectCandidatePaths(process.env.CRAFT_FLOW_PYTHON, "python3");
  let fallback = null;
  for (const c of candidates) {
    const info = probePythonCandidate(c);
    if (!info) continue;
    if (info.pillowSupported) return info;
    if (!fallback || (info.hasPillow && !fallback.hasPillow)) {
      fallback = info;
    }
  }
  return (
    fallback || {
      path: null,
      version: "",
      hasPillow: false,
      pillowVersion: "",
      pillowSupported: false,
    }
  );
}

function resolveFfmpeg() {
  const candidates = collectCandidatePaths(process.env.CRAFT_FLOW_FFMPEG, "ffmpeg");
  return candidates[0] || null;
}

function resolveFfprobe(ffmpegPath) {
  if (process.env.CRAFT_FLOW_FFPROBE && isExecutableFile(process.env.CRAFT_FLOW_FFPROBE)) {
    return path.resolve(process.env.CRAFT_FLOW_FFPROBE);
  }
  if (ffmpegPath) {
    const sibling = path.join(path.dirname(ffmpegPath), windows ? "ffprobe.exe" : "ffprobe");
    if (isExecutableFile(sibling)) return sibling;
  }
  const candidates = collectCandidatePaths(null, "ffprobe");
  return candidates[0] || null;
}

function resolveChrome() {
  for (const c of CHROME_CANDIDATES) {
    if (isExecutableFile(c)) return c;
  }
  return null;
}

function resolveEdge() {
  const candidates = [
    process.env.CRAFT_FLOW_EDGE_PATH,
    ...windowsEdge,
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ...linuxEdge,
    "/usr/bin/microsoft-edge-stable",
    "/usr/bin/microsoft-edge",
  ].filter(Boolean);
  for (const c of candidates) {
    if (isExecutableFile(c)) return c;
  }
  return null;
}

function resolveCliBinary(envOverride, name, extra = []) {
  const candidates = [
    envOverride,
    ...collectCandidatePaths(null, name),
    ...extra,
  ].filter(Boolean);
  for (const c of candidates) {
    if (isExecutableFile(c)) return c;
  }
  return null;
}

export function refreshRuntimeHealth() {
  macCltInstalledCache = null;
  return getRuntimeHealth(true);
}

export function isNodeVersionSupported(options = {}) {
  const platform = "platform" in options ? options.platform : process.platform;
  const nodeVersion = "nodeVersion" in options ? options.nodeVersion : process.versions.node;
  const hasWebSocket = "hasWebSocket" in options ? options.hasWebSocket : typeof globalThis.WebSocket === "function";
  const match = /^\s*v?(\d+)(?:\.\d+)*(?:[-+].*)?\s*$/i.exec(String(nodeVersion ?? ""));
  const nodeMajor = match ? Number(match[1]) : 0;
  if (platform === "linux") {
    return nodeMajor >= 22 && Boolean(hasWebSocket);
  }
  return nodeMajor >= 20;
}

export function getRuntimeHealth(forceRefresh = false) {
  if (cachedHealth && !forceRefresh) return cachedHealth;
  const py = resolvePython();
  const ffmpegPath = resolveFfmpeg();
  const ffprobePath = resolveFfprobe(ffmpegPath);
  const chromePath = resolveChrome();
  const edgePath = resolveEdge();
  const agentBrowserPath = resolveCliBinary(process.env.CRAFT_FLOW_AGENT_BROWSER, "agent-browser", ["/opt/homebrew/bin/agent-browser", "/usr/local/bin/agent-browser"]);
  const egoBrowserPath = resolveCliBinary(process.env.CRAFT_FLOW_EGO_BROWSER, "ego-browser", [path.join(os.homedir(), ".local", "bin", "ego-browser")]);

  cachedHealth = {
    platform: process.platform, arch: process.arch,
    musicSession: ["darwin","win32","linux"].includes(process.platform),
    backgroundMusic: ["darwin","win32","linux"].includes(process.platform),
    nodeVersion: process.versions.node,
    nodeSupported: isNodeVersionSupported(),
    pythonPath: py.path,
    pythonVersion: py.version,
    hasPillow: py.hasPillow,
    pillowVersion: py.pillowVersion,
    pillowSupported: py.pillowSupported,
    ffmpegPath,
    ffprobePath,
    chromePath,
    edgePath,
    agentBrowserPath,
    egoBrowserPath,
  };
  return cachedHealth;
}

export function requirePythonWithPillow(featureLabel = "图像处理") {
  const h = getRuntimeHealth();
  const linuxHint = process.platform === "linux"
    ? "（Arch: pacman -S python-pillow；Ubuntu: apt install python3-pil；或 pip install pillow）"
    : "并执行 pip3 install pillow";
  if (!h.pythonPath) {
    throw new Error(
      `${featureLabel}需要本机 Python 3 与 Pillow (>=9.1)，但未检测到 python3。请安装 Python 3 ${linuxHint}（也可设置环境变量 CRAFT_FLOW_PYTHON）。`
    );
  }
  if (!h.pillowSupported) {
    throw new Error(
      h.hasPillow
        ? `${featureLabel}需要 Pillow >= 9.1（当前检测到 ${h.pillowVersion} @ ${h.pythonPath}），请升级：${h.pythonPath} -m pip install -U pillow`
        : `${featureLabel}需要 Pillow 库（当前 ${h.pythonPath} 未安装 Pillow），请执行：${h.pythonPath} -m pip install pillow`
    );
  }
  return h.pythonPath;
}

export function requireFfmpeg(featureLabel = "视频渲染") {
  const h = getRuntimeHealth();
  if (!h.ffmpegPath) {
    const installHint = process.platform === "linux"
      ? "请安装 FFmpeg（Arch: sudo pacman -S ffmpeg；Ubuntu: sudo apt install ffmpeg）或设置环境变量 CRAFT_FLOW_FFMPEG。"
      : "请执行 brew install ffmpeg 或设置环境变量 CRAFT_FLOW_FFMPEG。";
    throw new Error(
      `${featureLabel}需要本机 FFmpeg，但未检测到 ffmpeg（已检查 PATH、/opt/homebrew/bin、/usr/local/bin、/opt/local/bin、~/.local/bin）。${installHint}`
    );
  }
  return h.ffmpegPath;
}

export function getFfprobePath() {
  return getRuntimeHealth().ffprobePath || null;
}

export function getChromeBinaryPath() {
  return getRuntimeHealth().chromePath || null;
}

export function getEnhancedPath() {
  const h = getRuntimeHealth();
  const dirs = [];
  const add = (d) => {
    if (d && !dirs.includes(d)) dirs.push(d);
  };
  if (h.pythonPath) add(path.dirname(h.pythonPath));
  if (h.ffmpegPath) add(path.dirname(h.ffmpegPath));
  for (const d of PREFERRED_BIN_DIRS) add(d);
  for (const d of String(process.env.PATH || "").split(path.delimiter)) add(d);
  for (const d of SYSTEM_FALLBACK_BIN_DIRS) add(d);
  return dirs.join(path.delimiter);
}

/**
 * Minimal safe environment whitelist for Level 2 external workflow scripts.
 * Explicitly EXCLUDES GEMINI_API_KEY, GOOGLE_API_KEY, OPENAI_API_KEY, VEO_API_KEY,
 * cloud/SSH/GitHub credentials, etc.
 */
export function buildMinimalScriptEnv(extra = {}) {
  const h = getRuntimeHealth();
  const env = {
    PATH: getEnhancedPath(),
    HOME: process.env.HOME || os.homedir(),
    TMPDIR: process.env.TMPDIR || os.tmpdir(),
    LANG: process.env.LANG || "en_US.UTF-8",
    LC_ALL: process.env.LC_ALL || process.env.LANG || "en_US.UTF-8",
    PYTHONIOENCODING: "utf-8",
  };
  if (process.platform === "win32") {
    for (const key of ["SystemRoot", "WINDIR", "USERPROFILE", "TEMP", "TMP"]) {
      if (process.env[key]) env[key] = process.env[key];
    }
    env.PYTHONUTF8 = "1";
  }
  if (process.env.USER) env.USER = process.env.USER;
  if (h.ffmpegPath) env.CRAFT_FLOW_FFMPEG = h.ffmpegPath;
  if (h.ffprobePath) env.CRAFT_FLOW_FFPROBE = h.ffprobePath;
  if (h.pythonPath) env.CRAFT_FLOW_PYTHON = h.pythonPath;
  for (const [k, v] of Object.entries(extra || {})) {
    if (k.startsWith("CRAFT_FLOW_") && typeof v === "string") {
      env[k] = v;
    }
  }
  return env;
}
