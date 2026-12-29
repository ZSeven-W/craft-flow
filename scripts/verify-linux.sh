#!/usr/bin/env bash
# Optional local diagnostics for Craft Flow on GNU/Linux (Ubuntu, Arch Linux, etc.).
# Standard user only. Never requests a login, opens a page, presses a control,
# or prints UI text, account identifiers, file paths, or URLs.
set -euo pipefail

MODE="basic"
for arg in "$@"; do
  case "$arg" in
    --cdp) MODE="cdp" ;;
    -h|--help)
      echo "Usage: bash ./verify-linux.sh [--cdp]"
      echo "  (default)  Check Node.js WebSocket, Chrome/Chromium/Edge, folder picker, FFmpeg, Pillow, and CDP ports."
      echo "  --cdp      Read-only Chrome DevTools Protocol (CDP) check for Flow & Flow Music tabs on 127.0.0.1."
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 2
      ;;
  esac
done

if [[ "$(uname -s)" != "Linux" ]]; then
  echo "verify-linux.sh must be run on GNU/Linux." >&2
  exit 1
fi

DISTRO_ID="linux"
if [[ -r /etc/os-release ]]; then
  # shellcheck disable=SC1091
  DISTRO_ID="$(. /etc/os-release && printf '%s' "${ID:-linux}")"
fi
echo "Linux environment: distro=${DISTRO_ID} session=${XDG_SESSION_TYPE:-unknown} desktop=${XDG_CURRENT_DESKTOP:-unknown}"

if ! command -v node >/dev/null 2>&1; then
  echo "FAIL: node (>=22 with built-in WebSocket) not found." >&2
  exit 1
fi
NODE_VER="$(node -v)"
if ! NODE_OPTIONS= node -e 'process.exit(typeof globalThis.WebSocket === "function" ? 0 : 1)' >/dev/null 2>&1; then
  echo "FAIL: Node.js ${NODE_VER} lacks built-in WebSocket (Node >= 22 required)." >&2
  exit 1
fi
echo "Node.js + WebSocket OK (${NODE_VER})"

USER_DATA_DIR="${XDG_DATA_HOME:-}"
[[ "$USER_DATA_DIR" == /* ]] || USER_DATA_DIR="$HOME/.local/share"
USER_FLATPAK_BIN="$USER_DATA_DIR/flatpak/exports/bin"
BROWSER_KIND="none"
for cand in \
  "${CRAFT_FLOW_CHROME_PATH:-}" \
  "/usr/bin/google-chrome-stable" "/usr/bin/google-chrome" "/opt/google/chrome/google-chrome" \
  "/usr/bin/chromium" "/usr/bin/chromium-browser" "/snap/bin/chromium" \
  "/var/lib/flatpak/exports/bin/com.google.Chrome" "/var/lib/flatpak/exports/bin/org.chromium.Chromium" \
  "$USER_FLATPAK_BIN/com.google.Chrome" "$USER_FLATPAK_BIN/org.chromium.Chromium"; do
  if [[ -f "$cand" && -x "$cand" ]]; then BROWSER_KIND="chrome"; break; fi
done
EDGE_FOUND="no"
for cand in \
  "${CRAFT_FLOW_EDGE_PATH:-}" \
  "/usr/bin/microsoft-edge-stable" "/usr/bin/microsoft-edge" "/opt/microsoft/msedge/msedge" \
  "/var/lib/flatpak/exports/bin/com.microsoft.Edge" "$USER_FLATPAK_BIN/com.microsoft.Edge"; do
  if [[ -f "$cand" && -x "$cand" ]]; then
    EDGE_FOUND="yes"
    [[ "$BROWSER_KIND" == "none" ]] && BROWSER_KIND="edge"
    break
  fi
done
echo "Detected browser kind: ${BROWSER_KIND} (edge=${EDGE_FOUND})"
if [[ "$BROWSER_KIND" == "none" ]]; then
  echo "FAIL: No Google Chrome, Chromium, or Microsoft Edge binary found." >&2
  exit 1
fi

PICKER="none"
DESKTOP_LOW="$(printf '%s:%s' "${XDG_CURRENT_DESKTOP:-}" "${DESKTOP_SESSION:-}" | tr '[:upper:]' '[:lower:]')"
PICKER_ORDER=(zenity kdialog)
if [[ "$DESKTOP_LOW" == *kde* || "$DESKTOP_LOW" == *plasma* ]]; then PICKER_ORDER=(kdialog zenity); fi
for tool in "${PICKER_ORDER[@]}"; do
  if command -v "$tool" >/dev/null 2>&1; then PICKER="$tool"; break; fi
done
echo "Folder picker: ${PICKER}"

if command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1; then
  echo "FFmpeg + FFprobe OK"
else
  echo "NOTE: ffmpeg/ffprobe not found (required for MP4 import & video rendering)."
fi

PY_BIN="${CRAFT_FLOW_PYTHON:-$([[ -x /usr/bin/python3 ]] && echo /usr/bin/python3 || command -v python3 || true)}"
if [[ -n "$PY_BIN" ]] && "$PY_BIN" -c "import PIL; v=tuple(int(x) for x in PIL.__version__.split('.')[:2]); raise SystemExit(0 if v >= (9,1) else 1)" >/dev/null 2>&1; then
  echo "Python Pillow (>=9.1) OK"
else
  echo "NOTE: Pillow >= 9.1 not found (Arch: python-pillow; Ubuntu: python3-pil; optional for image extraction & 3D)."
fi

CDP_PORTS=0
for cand in \
  "${HOME}/.gemini/antigravity/plugin_data/craft-flow/cdp-profile/DevToolsActivePort" \
  "${HOME}/snap/chromium/common/craft-flow-cdp-profile/DevToolsActivePort" \
  "${HOME}/.snap/data/chromium/common/craft-flow-cdp-profile/DevToolsActivePort" \
  "${HOME}/.var/app/com.google.Chrome/config/craft-flow-cdp-profile/DevToolsActivePort" \
  "${HOME}/.var/app/org.chromium.Chromium/config/craft-flow-cdp-profile/DevToolsActivePort" \
  "${HOME}/.var/app/com.microsoft.Edge/config/craft-flow-cdp-profile/DevToolsActivePort" \
  "${XDG_CONFIG_HOME:-${HOME}/.config}/google-chrome/DevToolsActivePort" \
  "${XDG_CONFIG_HOME:-${HOME}/.config}/chromium/DevToolsActivePort" \
  "${XDG_CONFIG_HOME:-${HOME}/.config}/microsoft-edge/DevToolsActivePort" \
  "${XDG_CONFIG_HOME:-${HOME}/.config}/microsoft-edge-beta/DevToolsActivePort" \
  "${XDG_CONFIG_HOME:-${HOME}/.config}/microsoft-edge-dev/DevToolsActivePort" \
  "${XDG_CONFIG_HOME:-${HOME}/.config}/google-chrome-beta/DevToolsActivePort" \
  "${XDG_CONFIG_HOME:-${HOME}/.config}/google-chrome-unstable/DevToolsActivePort" \
  "${HOME}/snap/chromium/common/chromium/DevToolsActivePort" \
  "${HOME}/.snap/data/chromium/common/chromium/DevToolsActivePort" \
  "${HOME}/.var/app/com.google.Chrome/config/google-chrome/DevToolsActivePort" \
  "${HOME}/.var/app/org.chromium.Chromium/config/chromium/DevToolsActivePort" \
  "${HOME}/.var/app/com.microsoft.Edge/config/microsoft-edge/DevToolsActivePort"; do
  if [[ -f "$cand" && ! -L "$cand" ]]; then
    CDP_PORTS=$((CDP_PORTS + 1))
  fi
done
echo "CDP DevToolsActivePort files detected: ${CDP_PORTS}"

if [[ "$MODE" == "basic" ]]; then
  exit 0
fi

if [[ "$MODE" == "cdp" ]]; then
  node - <<'JS'
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PROJECT_RE = /^https:\/\/flow\.google\.com\/(?:u\/(?:0|[1-9]\d?)\/)?project\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\/?$/;
const HOME_RE = /^https:\/\/flow\.google\.com\/(?:u\/(?:0|[1-9]\d?)\/)?$/;
const MUSIC_RE = /^https:\/\/www\.flowmusic\.app\/session\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/?(?:\?t=true)?$/i;
const MUSIC_LOOSE_RE = /^https:\/\/www\.flowmusic\.app\/session\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/?\?.+$/i;

const LOCAL_WS_RE = /^ws:\/\/(?:127\.0\.0\.1|localhost):([1-9]\d{0,4})(\/devtools\/browser\/[\w-]+)$/i;
const PORT_RE = /^([1-9]\d{0,4})$/;
const isValidPort = (p) => Number.isInteger(p) && p > 0 && p < 65536;
function parseCdpEndpoint(raw) {
  const value = String(raw || "").trim();
  if (!value) return null;
  const wsMatch = LOCAL_WS_RE.exec(value);
  if (wsMatch) {
    const port = Number(wsMatch[1]);
    return isValidPort(port) ? { port, wsUrl: `ws://127.0.0.1:${port}${wsMatch[2]}` } : null;
  }
  const portMatch = PORT_RE.exec(value);
  if (portMatch) {
    const port = Number(portMatch[1]);
    return isValidPort(port) ? { port, wsUrl: null } : null;
  }
  return null;
}

const home = os.homedir();
const xdg = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
const targets = [];
const envRaw = (process.env.CRAFT_FLOW_CHROME_CDP || process.env.CRAFT_FLOW_CDP || "").trim();
if (envRaw) {
  const parsed = parseCdpEndpoint(envRaw);
  if (!parsed) {
    console.error("FAIL: CRAFT_FLOW_CHROME_CDP must be a valid localhost port (1-65535) or ws://127.0.0.1:<port>/devtools/browser/<id>.");
    process.exit(1);
  }
  targets.push({ label: "env", ...parsed });
} else {
  const files = [
    ["craft-flow-cdp-profile", path.join(home, ".gemini/antigravity/plugin_data/craft-flow/cdp-profile/DevToolsActivePort")],
    ["craft-flow-snap-chromium", path.join(home, "snap/chromium/common/craft-flow-cdp-profile/DevToolsActivePort")],
    ["craft-flow-snap-chromium-hidden", path.join(home, ".snap/data/chromium/common/craft-flow-cdp-profile/DevToolsActivePort")],
    ["craft-flow-flatpak-chrome", path.join(home, ".var/app/com.google.Chrome/config/craft-flow-cdp-profile/DevToolsActivePort")],
    ["craft-flow-flatpak-chromium", path.join(home, ".var/app/org.chromium.Chromium/config/craft-flow-cdp-profile/DevToolsActivePort")],
    ["craft-flow-flatpak-edge", path.join(home, ".var/app/com.microsoft.Edge/config/craft-flow-cdp-profile/DevToolsActivePort")],
    ["google-chrome", path.join(xdg, "google-chrome/DevToolsActivePort")],
    ["chromium", path.join(xdg, "chromium/DevToolsActivePort")],
    ["microsoft-edge", path.join(xdg, "microsoft-edge/DevToolsActivePort")],
    ["microsoft-edge-beta", path.join(xdg, "microsoft-edge-beta/DevToolsActivePort")],
    ["microsoft-edge-dev", path.join(xdg, "microsoft-edge-dev/DevToolsActivePort")],
    ["google-chrome-beta", path.join(xdg, "google-chrome-beta/DevToolsActivePort")],
    ["google-chrome-unstable", path.join(xdg, "google-chrome-unstable/DevToolsActivePort")],
    ["snap-chromium", path.join(home, "snap/chromium/common/chromium/DevToolsActivePort")],
    ["snap-chromium-hidden", path.join(home, ".snap/data/chromium/common/chromium/DevToolsActivePort")],
    ["flatpak-chrome", path.join(home, ".var/app/com.google.Chrome/config/google-chrome/DevToolsActivePort")],
    ["flatpak-chromium", path.join(home, ".var/app/org.chromium.Chromium/config/chromium/DevToolsActivePort")],
    ["flatpak-edge", path.join(home, ".var/app/com.microsoft.Edge/config/microsoft-edge/DevToolsActivePort")],
  ];
  for (const [label, file] of files) {
    try {
      const st = fs.lstatSync(file);
      if (!st.isFile() || st.size <= 0 || st.size > 4096) continue;
      const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/);
      if (lines.length > 2) continue;
      const portParsed = parseCdpEndpoint(lines[0]);
      if (!portParsed || portParsed.wsUrl) continue;
      if (lines.length === 1) {
        targets.push({ label, port: portParsed.port, wsUrl: null });
        continue;
      }
      const wsPath = lines[1];
      if (/\s/.test(wsPath)) continue;
      const wsParsed = parseCdpEndpoint(`ws://127.0.0.1:${portParsed.port}${wsPath}`);
      if (!wsParsed?.wsUrl) continue;
      targets.push({ label, port: wsParsed.port, wsUrl: wsParsed.wsUrl });
    } catch {}
  }
}

if (!targets.length) {
  console.log("CDP status: no active DevToolsActivePort file or CRAFT_FLOW_CHROME_CDP configured.");
  console.log("To use native CDP with your regular Chrome/Edge, enable chrome://inspect/#remote-debugging (or click Sign in to Google Flow inside Craft Flow to launch its managed profile).");
  process.exit(0);
}

async function resolveWs(t) {
  if (t.wsUrl) {
    const parsed = parseCdpEndpoint(t.wsUrl);
    return parsed?.wsUrl || null;
  }
  if (!isValidPort(t.port)) return null;
  try {
    const res = await fetch(`http://127.0.0.1:${t.port}/json/version`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return null;
    const info = await res.json();
    const parsed = parseCdpEndpoint(info?.webSocketDebuggerUrl);
    return parsed?.wsUrl || null;
  } catch {
    return null;
  }
}

async function probeWs(wsUrl) {
  if (typeof globalThis.WebSocket !== "function") return { state: "no-websocket" };
  return await new Promise((resolve) => {
    const ws = new WebSocket(wsUrl);
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      resolve(val);
    };
    const timer = setTimeout(() => done({ state: "waiting-allow" }), 4500);
    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ id: 1, method: "Target.getTargets", params: {} }));
    });
    ws.addEventListener("message", (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg?.id !== 1) return;
        const pages = (msg.result?.targetInfos || []).filter((x) => x && x.type === "page");
        const projects = pages.filter((p) => PROJECT_RE.test(String(p.url || ""))).length;
        const homes = pages.filter((p) => HOME_RE.test(String(p.url || ""))).length;
        const music = pages.filter((p) => {
          const u = String(p.url || "");
          return MUSIC_RE.test(u) && (!u.includes("?") || u.endsWith("?t=true"));
        }).length;
        const musicDirty = pages.filter((p) => {
          const u = String(p.url || "");
          return MUSIC_LOOSE_RE.test(u) && !u.endsWith("?t=true");
        }).length;
        done({ state: "connected", pages: pages.length, projects, homes, music, musicDirty });
      } catch {}
    });
    ws.addEventListener("error", () => done({ state: "error" }));
    ws.addEventListener("close", () => done({ state: "closed" }));
  });
}

(async () => {
  let anyConnected = false;
  let anyWaiting = false;
  for (const t of targets) {
    const wsUrl = await resolveWs(t);
    if (!wsUrl) {
      console.log(`CDP [${t.label}] port=${t.port}: endpoint unreachable or stale DevToolsActivePort.`);
      continue;
    }
    const res = await probeWs(wsUrl);
    if (res.state === "connected") {
      anyConnected = true;
      const dirtyNote = res.musicDirty ? `, flow_music_extra_query=${res.musicDirty}` : "";
      console.log(`CDP [${t.label}] port=${t.port}: CONNECTED (pages=${res.pages}, flow_projects=${res.projects}, flow_home=${res.homes}, flow_music=${res.music}${dirtyNote})`);
      if (res.musicDirty) {
        console.log("  Note: A Flow Music tab has extra URL query parameters (such as ?gclid=...); remove extra query params or open https://www.flowmusic.app/session cleanly.");
      }
    } else if (res.state === "waiting-allow") {
      anyWaiting = true;
      console.log(`CDP [${t.label}] port=${t.port}: WAITING_FOR_ALLOW (Chrome accepted TCP and is awaiting the one-time Allow remote debugging click in Chrome).`);
    } else {
      console.log(`CDP [${t.label}] port=${t.port}: ${res.state} (stale port file or connection refused).`);
    }
  }
  if (!anyConnected && anyWaiting) {
    console.log("Note: Click Allow in Chrome's remote debugging prompt once; Craft Flow keeps one persistent WebSocket open after approval.");
  }
  process.exit(anyConnected || anyWaiting ? 0 : 1);
})();
JS
  exit $?
fi
