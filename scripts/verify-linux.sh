#!/usr/bin/env bash
# Optional local diagnostics for Craft Flow on GNU/Linux (Ubuntu, Arch Linux, etc.).
# Standard user only. Never requests a login, opens a page, presses a control,
# or prints UI text, account identifiers, file paths, or URLs.
set -euo pipefail

MODE="basic"
for arg in "$@"; do
  case "$arg" in
    --flow)
      if [[ "$MODE" != "basic" && "$MODE" != "flow" ]]; then
        echo "Select only one of --flow, --music, or --cdp." >&2
        exit 2
      fi
      MODE="flow"
      ;;
    --music)
      if [[ "$MODE" != "basic" && "$MODE" != "music" ]]; then
        echo "Select only one of --flow, --music, or --cdp." >&2
        exit 2
      fi
      MODE="music"
      ;;
    --cdp)
      if [[ "$MODE" != "basic" && "$MODE" != "cdp" ]]; then
        echo "Select only one of --flow, --music, or --cdp." >&2
        exit 2
      fi
      MODE="cdp"
      ;;
    -h|--help)
      echo "Usage: bash ./verify-linux.sh [--flow | --music | --cdp]"
      echo "  (default)  Check AT-SPI2 Python bindings, browsers, picker, FFmpeg, Pillow, CDP ports, and flow-ui.py --self-test."
      echo "  --flow     Read-only AT-SPI2 check of the front Google Flow project window (Chrome, Chromium, Edge)."
      echo "  --music    Read-only AT-SPI2 check of the front Flow Music conversation window."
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

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HELPER=""
for candidate in \
  "${ROOT_DIR}/dist/linux/flow-ui.py" \
  "${ROOT_DIR}/../dist/linux/flow-ui.py" \
  "${ROOT_DIR}/../native/linux/flow-ui.py"; do
  if [[ -f "$candidate" ]]; then
    HELPER="$candidate"
    break
  fi
done

if [[ -z "$HELPER" ]]; then
  echo "Incomplete package: dist/linux/flow-ui.py not found." >&2
  exit 1
fi

DISTRO_ID="linux"
if [[ -r /etc/os-release ]]; then
  # shellcheck disable=SC1091
  DISTRO_ID="$(. /etc/os-release && printf '%s' "${ID:-linux}")"
fi
SESSION_TYPE="${XDG_SESSION_TYPE:-unknown}"
DESKTOP_ENV="${XDG_CURRENT_DESKTOP:-unknown}"
echo "Linux environment: distro=${DISTRO_ID} session=${SESSION_TYPE} desktop=${DESKTOP_ENV}"

PY_BIN="${CRAFT_FLOW_LINUX_PYTHON:-}"
if [[ -z "$PY_BIN" ]]; then
  if [[ -x "/usr/bin/python3" ]]; then
    PY_BIN="/usr/bin/python3"
  else
    PY_BIN="$(command -v python3 || true)"
  fi
fi

if [[ -z "$PY_BIN" || ! -x "$PY_BIN" ]]; then
  echo "FAIL: python3 not found." >&2
  exit 1
fi

SELF_OUT="$("$PY_BIN" "$HELPER" --self-test)"
"$PY_BIN" - "$SELF_OUT" "$DISTRO_ID" <<'PY'
import json, sys

data = json.loads(sys.argv[1])
distro = sys.argv[2].lower()
if not data.get("ok"):
    print("FAIL: flow-ui.py --self-test failed.", file=sys.stderr)
    raise SystemExit(1)

print("AT-SPI2 self-test OK")
print(f"AT-SPI2 bus ready: {'yes' if data.get('atspi') else 'no'}")
a11y = data.get("a11y_enabled")
print(f"AT-SPI2 session enabled (org.a11y.Status.IsEnabled): {'yes' if a11y is True else 'no' if a11y is False else 'unknown'}")
print(f"Detected browser kind: {data.get('browser') or 'none'} (edge={'yes' if data.get('edge') else 'no'})")
print(f"Browser frames visible on AT-SPI2: {data.get('atspi_browser_frames', 0)}")
print(f"Folder picker: {data.get('picker') or 'none'}")

if not data.get("atspi"):
    if distro in ("arch", "cachyos", "endeavouros", "manjaro", "garuda"):
        print("Hint (Arch Linux): sudo pacman -S python-gobject at-spi2-core", file=sys.stderr)
    elif distro in ("ubuntu", "debian", "pop", "linuxmint"):
        print("Hint (Ubuntu/Debian): sudo apt install python3-gi gir1.2-atspi-2.0 at-spi2-core", file=sys.stderr)
    else:
        print("Hint: install Python GObject Introspection bindings for Atspi 2.0 and ensure at-spi-bus-launcher is running.", file=sys.stderr)
    raise SystemExit(1)

if not data.get("browser"):
    if distro in ("arch", "cachyos", "endeavouros", "manjaro", "garuda"):
        print("Hint (Arch Linux): install chromium (sudo pacman -S chromium) or google-chrome / microsoft-edge-stable-bin from AUR.", file=sys.stderr)
    elif distro in ("ubuntu", "debian", "pop", "linuxmint"):
        print("Hint (Ubuntu/Debian): install Google Chrome (.deb) or chromium.", file=sys.stderr)
    raise SystemExit(1)
PY

if command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1; then
  echo "FFmpeg + FFprobe OK"
else
  echo "NOTE: ffmpeg/ffprobe not found (required for MP4 import & video rendering)."
fi

if "$PY_BIN" -c "import PIL; v=tuple(int(x) for x in PIL.__version__.split('.')[:2]); raise SystemExit(0 if v >= (9,1) else 1)" >/dev/null 2>&1; then
  echo "Python Pillow (>=9.1) OK"
else
  echo "NOTE: Pillow >= 9.1 not found in system python (Arch: python-pillow; Ubuntu: python3-pil)."
fi

CDP_PORTS=0
for cand in \
  "${HOME}/.gemini/antigravity/plugin_data/craft-flow/cdp-profile/DevToolsActivePort" \
  "${XDG_CONFIG_HOME:-${HOME}/.config}/google-chrome/DevToolsActivePort" \
  "${XDG_CONFIG_HOME:-${HOME}/.config}/chromium/DevToolsActivePort" \
  "${XDG_CONFIG_HOME:-${HOME}/.config}/microsoft-edge/DevToolsActivePort" \
  "${XDG_CONFIG_HOME:-${HOME}/.config}/microsoft-edge-beta/DevToolsActivePort" \
  "${XDG_CONFIG_HOME:-${HOME}/.config}/microsoft-edge-dev/DevToolsActivePort" \
  "${XDG_CONFIG_HOME:-${HOME}/.config}/google-chrome-beta/DevToolsActivePort" \
  "${XDG_CONFIG_HOME:-${HOME}/.config}/google-chrome-unstable/DevToolsActivePort"; do
  if [[ -f "$cand" ]]; then
    CDP_PORTS=$((CDP_PORTS + 1))
  fi
done
echo "CDP DevToolsActivePort files detected: ${CDP_PORTS} (CRAFT_FLOW_LINUX_DRIVER=${CRAFT_FLOW_LINUX_DRIVER:-auto})"

if [[ "$MODE" == "basic" ]]; then
  exit 0
fi

if [[ "$MODE" == "cdp" ]]; then
  if ! command -v node >/dev/null 2>&1; then
    echo "FAIL: node (>=20) is required for --cdp diagnostics." >&2
    exit 1
  fi
  node - <<'JS'
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PROJECT_RE = /^https:\/\/flow\.google\.com\/(?:u\/(?:0|[1-9]\d?)\/)?project\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\/?$/;
const HOME_RE = /^https:\/\/flow\.google\.com\/(?:u\/(?:0|[1-9]\d?)\/)?$/;
const MUSIC_RE = /^https:\/\/www\.flowmusic\.app\/session\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/?(?:\?t=true)?$/i;
const MUSIC_LOOSE_RE = /^https:\/\/www\.flowmusic\.app\/session\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/?\?.+$/i;

const home = os.homedir();
const xdg = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
const targets = [];
const envRaw = (process.env.CRAFT_FLOW_CHROME_CDP || process.env.CRAFT_FLOW_CDP || "").trim();
if (envRaw) {
  if (/^\d+$/.test(envRaw)) targets.push({ label: "env", port: Number(envRaw), wsUrl: null });
  else if (/^ws:\/\/(?:127\.0\.0\.1|localhost):\d+\/devtools\/browser\/[\w-]+$/i.test(envRaw)) {
    const u = new URL(envRaw);
    targets.push({ label: "env", port: Number(u.port), wsUrl: `ws://127.0.0.1:${u.port}${u.pathname}` });
  } else {
    console.error("FAIL: CRAFT_FLOW_CHROME_CDP must be a localhost port or ws://127.0.0.1:<port>/devtools/browser/<id>.");
    process.exit(1);
  }
} else {
  const files = [
    ["craft-flow-cdp-profile", path.join(home, ".gemini/antigravity/plugin_data/craft-flow/cdp-profile/DevToolsActivePort")],
    ["google-chrome", path.join(xdg, "google-chrome/DevToolsActivePort")],
    ["chromium", path.join(xdg, "chromium/DevToolsActivePort")],
    ["microsoft-edge", path.join(xdg, "microsoft-edge/DevToolsActivePort")],
    ["microsoft-edge-beta", path.join(xdg, "microsoft-edge-beta/DevToolsActivePort")],
    ["microsoft-edge-dev", path.join(xdg, "microsoft-edge-dev/DevToolsActivePort")],
    ["google-chrome-beta", path.join(xdg, "google-chrome-beta/DevToolsActivePort")],
    ["google-chrome-unstable", path.join(xdg, "google-chrome-unstable/DevToolsActivePort")],
  ];
  for (const [label, file] of files) {
    try {
      const st = fs.lstatSync(file);
      if (!st.isFile() || st.size <= 0 || st.size > 4096) continue;
      const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/);
      const port = Number(lines[0]);
      const wsPath = (lines[1] || "").trim();
      if (Number.isInteger(port) && port > 0 && port < 65536) {
        targets.push({
          label,
          port,
          wsUrl: wsPath.startsWith("/devtools/browser/") ? `ws://127.0.0.1:${port}${wsPath}` : null,
        });
      }
    } catch {}
  }
}

if (!targets.length) {
  console.log("CDP status: no active DevToolsActivePort file or CRAFT_FLOW_CHROME_CDP configured.");
  console.log("To use native CDP with your regular Chrome/Edge, enable chrome://inspect/#remote-debugging (or click Sign in to Google Flow inside Craft Flow to launch its managed profile).");
  process.exit(0);
}

async function resolveWs(t) {
  if (t.wsUrl) return t.wsUrl;
  try {
    const res = await fetch(`http://127.0.0.1:${t.port}/json/version`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return null;
    const info = await res.json();
    const u = String(info?.webSocketDebuggerUrl || "");
    return /^ws:\/\/(?:127\.0\.0\.1|localhost):\d+\/devtools\/browser\/[\w-]+$/i.test(u) ? u : null;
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

"$PY_BIN" - "$PY_BIN" "$HELPER" "$MODE" "$SELF_OUT" "$DISTRO_ID" <<'PY'
import json, re, subprocess, sys

py_bin, helper, mode, self_raw, distro = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5].lower()
diag = json.loads(self_raw)

def fail(msg):
    print(f"FAIL: {msg}", file=sys.stderr)
    raise SystemExit(1)

def print_a11y_exposure_hint():
    arch_like = distro in ("arch", "cachyos", "endeavouros", "manjaro", "garuda")
    print(
        "Browser is not exposing windows on AT-SPI2"
        + (" (a browser process is running, and org.a11y.Status.IsEnabled is false)." if diag.get("browser_running") and diag.get("a11y_enabled") is False
           else " (a browser process is running without AT-SPI2 enabled)." if diag.get("browser_running")
           else "."),
        file=sys.stderr,
    )
    print("To expose Chrome/Chromium/Edge on AT-SPI2 (especially on KDE Plasma / Wayland):", file=sys.stderr)
    print("  1. Enable session AT-SPI2: busctl --user set-property org.a11y.Bus /org/a11y/bus org.a11y.Status IsEnabled b true", file=sys.stderr)
    if arch_like:
        print("  2. Add --force-renderer-accessibility to ~/.config/chrome-flags.conf (or ~/.config/chromium-flags.conf)", file=sys.stderr)
    else:
        print("  2. Launch Chrome/Chromium with --force-renderer-accessibility and ACCESSIBILITY_ENABLED=1", file=sys.stderr)
    print("  3. Fully quit existing browser windows first (Chrome ignores accessibility flags when attaching to an already-running process), then reopen your Flow page.", file=sys.stderr)

proc = subprocess.Popen(
    [py_bin, helper, "--stdio"],
    stdin=subprocess.PIPE,
    stdout=subprocess.PIPE,
    stderr=subprocess.DEVNULL,
    text=True,
)

def call(cmd, *fields):
    line = "\t".join([cmd, *[str(f).encode("utf-8").hex() for f in fields]])
    proc.stdin.write(line + "\n")
    proc.stdin.flush()
    raw = proc.stdout.readline()
    if not raw:
        fail("Linux AT-SPI2 helper disconnected.")
    reply = json.loads(raw)
    if reply.get("error"):
        return reply
    return reply

try:
    if mode == "music":
        w = call("musicFront")
        if w.get("error"):
            if diag.get("atspi_browser_frames", 0) == 0:
                print_a11y_exposure_hint()
            fail(
                "Could not select a unique Flow Music conversation on AT-SPI2. "
                "Open a clean https://www.flowmusic.app/session/<id> tab (without extra query params like ?gclid=...), "
                "and leave only one unminimized Flow Music browser window open in Chrome, Chromium, or Edge."
            )
        if w.get("browser") in ("chrome", "edge"):
            print("Browser", w["browser"])
        page = call("snapshot", w["pid"], w["window"], w["doc"], w["url"])
        if page.get("error"):
            fail(f"Could not read Flow Music controls ({page['error']}).")
        nodes = page.get("nodes", [])
        checks = {
            "Profile": sum(1 for n in nodes if re.match(r"^(Profile|个人资料|個人資料)$", n.get("name", "")) and n.get("url")),
            "Composer": sum(1 for n in nodes if re.match(r"^(Chat message|聊天消息|聊天訊息)$", n.get("name", "")) and n.get("value") is not None),
            "Producer": sum(1 for n in nodes if re.match(r"^(Producer settings|制作人设置|製作人設定)$", n.get("name", ""))),
            "Settings": sum(1 for n in nodes if re.match(r"^(Settings menu|设置菜单|設定選單)$", n.get("name", ""))),
        }
        for k, v in checks.items():
            print(k, v)
        if any(v != 1 for v in checks.values()):
            fail("Music controls incomplete. No action was taken.")
        print("Music controls visible. No model, account balance, generation or download was tested.")
    else:
        res = call("windows")
        if res.get("error"):
            fail(f"Could not enumerate Flow windows ({res['error']}).")
        all_rows = res.get("windows", [])
        project_re = re.compile(r"^https://flow\.google\.com/(?:u/[0-9]+/)?project/[0-9a-f-]{36}/?$")
        home_rows = [w for w in all_rows if not project_re.match(w.get("url", ""))]
        project_rows = [w for w in all_rows if project_re.match(w.get("url", ""))]
        selected = [w for w in project_rows if w.get("front") and not w.get("minimized")]
        if len(selected) != 1:
            if diag.get("atspi_browser_frames", 0) == 0:
                print_a11y_exposure_hint()
                fail("No accessible browser windows visible on AT-SPI2.")
            counts_by_browser = {}
            for w in project_rows:
                b = w.get("browser") or "unknown"
                counts_by_browser[b] = counts_by_browser.get(b, 0) + 1
            b_str = ",".join(f"{k}:{v}" for k, v in sorted(counts_by_browser.items())) or "none"
            print(
                f"Detected Flow windows: total={len(all_rows)} projects={len(project_rows)} home={len(home_rows)} "
                f"front_unminimized_projects={len(selected)} browsers={b_str}",
                file=sys.stderr,
            )
            if len(project_rows) > 1:
                fail("Multiple unminimized Google Flow project windows are open. Leave only one unminimized Flow project window open and retry.")
            if len(home_rows) >= 1 and len(project_rows) == 0:
                fail("Flow home page is visible, but no Flow project is open. Open a project (All media) and retry.")
            fail("Select one unminimized Google Flow project window in Chrome, Chromium, or Edge and retry.")
        w = selected[0]
        if w.get("browser") in ("chrome", "edge"):
            print("Browser", w["browser"])
        page = call("snapshot", w["pid"], w["window"], w["doc"], w["url"])
        if page.get("error"):
            fail(f"Could not snapshot the selected Flow project ({page['error']}).")
        nodes = page.get("nodes", [])
        doc_title = str(page.get("documentTitle") or "")
        headings = [n for n in nodes if n.get("heading") or n.get("aria") == "heading"]
        titles = [n for n in headings if n.get("headingLevel") == 1]
        if not titles and len(headings) == 1 and headings[0].get("headingLevel") is None:
            titles = headings
        edits = [n for n in nodes if n.get("role") == "Edit" or n.get("aria") == "textbox"]
        chat_re = re.compile(
            r"^(?:Describe your goal, @ to add media, / for direct prompting"
            r"|請說明目標[，,]\s*輸入\s*@\s*可新增媒體[，,]\s*輸入\s*/\s*可直接輸入提示詞"
            r"|描述(?:你|您)?的?目标[，,]\s*(?:输入|使用)?\s*@\s*添加(?:媒体|素材)[，,]\s*(?:输入|使用)?\s*/\s*(?:以)?直接(?:输入提示词|撰写提示词|提示|生成|输入提示))$"
        )
        direct_re = re.compile(
            r"^(?:Describe the (?:image|video)"
            r"|请描述(?:图片|视频)内容"
            r"|(?:描述|請說明)(?:你|您)?(?:想要生成的|想生成的|要生成的)?(?:图片|图像|视频|圖片|圖像|影片))$"
        )
        prompt_re = re.compile(r"^(?:What do you want to create\?|[你您](?:想|希望)(?:创作什么|創作什麼)[？?])$", re.I)
        chat = [n for n in edits if chat_re.match(n.get("name", ""))]
        direct = [n for n in edits if direct_re.match(n.get("name", ""))]
        links = [n for n in nodes if n.get("role") == "Hyperlink" or n.get("aria") == "link"]
        chats = [n for n in links if re.match(r"^(?:Chats|聊天|对话|對話)$", n.get("name", ""))]
        modern = (len(chats) + len(chat) + len(direct)) > 0
        buttons = [n for n in nodes if n.get("role") in ("Button", "ComboBox") or n.get("aria") in ("button", "combobox")]
        toggles = [
            n for n in nodes
            if (n.get("role") in ("CheckBox", "Button") or n.get("aria") in ("checkbox", "button"))
            and re.match(r"^Flow (?:Agent|智能体|智慧代理|智能體)$", n.get("name", ""), re.I)
        ]
        agent_settings = [
            n for n in buttons
            if re.match(
                r"^(?:Agent settings|(?:智能体|Agent|代理)设置|智慧代理設定|智能體設定)(?:[，,：:]\s*(?:Standard|Deep thinking|标准|標準|深入思考|深度思考|深度思维|深度思維))?$",
                n.get("name", ""),
                re.I,
            )
        ]
        direct_settings = [
            n for n in buttons
            if re.match(r"^(?:Settings trigger|生成设置|生成設定|设置触发器|設定觸發器|設定觸發條件)$", n.get("name", ""), re.I)
        ]
        start_btns = [
            n for n in buttons
            if (n.get("role") == "Button" or n.get("aria") == "button")
            and re.match(r"^(?:Start generation|开始生成|開始生成)$", n.get("name", ""), re.I)
        ]
        checks = {
            "Heading": len(titles),
            "DateOrOtherHeadings": len(headings) - len(titles),
            "Prompt": sum(1 for n in edits if n.get("value") is not None),
            "Buttons": sum(1 for n in nodes if n.get("role") == "Button"),
            "AgentSettings": len(agent_settings),
            "DirectSettings": len(direct_settings),
            "Start": len(start_btns),
        }
        media_re = re.compile(r"^(?:All media|所有媒体|全部媒体|所有媒體|全部媒體|所有素材|全部素材)$")
        if modern:
            checks["DocumentTitle"] = int(bool(re.match(r"^Google Flow(?: - |： *)(?=.{1,160}$).*\S.*$", doc_title)))
            checks["MediaHeading"] = sum(1 for n in headings if n.get("headingLevel") == 2 and media_re.match(n.get("name", "")))
            checks["MediaLink"] = sum(1 for n in links if media_re.match(n.get("name", "")))
            checks["ChatsLink"] = len(chats)
            checks["ChatBox"] = len(chat)
            checks["DirectBox"] = len(direct)
            chat_settings = [
                n for n in agent_settings
                if re.match(
                    r"^(?:Agent settings, (?:Standard|Deep thinking)|(?:智慧代理設定|智能體設定)(?:[，,：:]\s*(?:標準|深入思考|深度思考|深度思維))?|(?:智能体|Agent|代理)设置[，,：:]\s*(?:标准|標準|深入思考|深度思考|深度思维|深度思維))$",
                    n.get("name", ""),
                )
            ]
            checks["RemoveCommand"] = sum(
                1 for n in buttons
                if re.match(r"^(?:Remove command|移除命令|移除指令|删除命令|删除指令|刪除命令|刪除指令)$", n.get("name", ""))
            )
        for k, v in checks.items():
            print(k, v)
        if modern:
            m = re.match(r"^Google Flow(?: - |： *)(.{1,160})$", doc_title)
            title_text = m.group(1).strip() if m else ""
            heading_ok = checks["Heading"] == 0 or (
                checks["Heading"] == 1
                and bool(title_text)
                and titles[0].get("name", "").replace("\u200b", "").replace("\ufeff", "").strip() == title_text
            )
            if (
                heading_ok
                and checks["DocumentTitle"] == 1
                and checks["MediaHeading"] == 1
                and checks["MediaLink"] == 1
                and checks["ChatsLink"] == 1
                and checks["Start"] == 1
                and len(edits) == 1
                and len(chat) + len(direct) == 1
                and checks["AgentSettings"] == len(chat)
                and checks["RemoveCommand"] == len(direct)
                and checks["DirectSettings"] == len(direct)
                and len(toggles) == 0
                and len(chat_settings) == len(chat)
                and checks["Prompt"] == len(direct)
            ):
                print("Chats layout detected. Project visibility does not confirm a direct generation mode or price.")
            else:
                fail("Project controls incomplete. No action was taken.")
        else:
            if checks["Heading"] != 1 or not re.match(r"^.{1,160}$", titles[0].get("name", "").strip()) or checks["Start"] != 1:
                fail("Project controls incomplete. No action was taken.")
            prompts = [n for n in edits if prompt_re.match(n.get("name", ""))]
            if checks["AgentSettings"] > 0:
                active = len(toggles) == 1 and isinstance(toggles[0].get("selected"), bool) and toggles[0]["selected"]
                if (
                    checks["AgentSettings"] != 1
                    or checks["DirectSettings"] != 0
                    or len(toggles) > 1
                    or len(prompts) > 1
                    or (len(prompts) == 0 and not active)
                ):
                    fail("Project controls incomplete. No action was taken.")
                print("Project visible. Turn off Flow Agent before checking prices or generating.")
            else:
                if checks["DirectSettings"] != 1 or len(prompts) != 1 or checks["Prompt"] != 1 or prompts[0].get("value") is None:
                    fail("Project controls incomplete. No action was taken.")
                print("Selected project controls visible. Check account and cost separately inside Craft Flow.")
finally:
    if proc.stdin:
        proc.stdin.close()
    try:
        proc.wait(timeout=2)
    except subprocess.TimeoutExpired:
        proc.kill()
PY
