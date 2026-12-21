#!/usr/bin/env python3
"""AT-SPI2 bridge for Craft Flow on GNU/Linux (Ubuntu, Arch Linux, and derivatives).

Implements the same --stdio hex-tab JSON protocol, --pick-downloads dialog,
and --self-test mode as native/windows/flow-ui.cpp so flow-windows.mjs and
flow-music-windows.mjs can drive Google Chrome, Chromium, and Microsoft Edge
on Linux with the same safety invariants.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
from typing import NamedTuple
import warnings

warnings.filterwarnings("ignore", category=DeprecationWarning)

try:
    import gi

    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi, Gio, GLib

    ATSPI_IMPORTED = True
except Exception:
    Atspi = None
    Gio = None
    GLib = None
    ATSPI_IMPORTED = False


FLOW_HOME = "https://flow.google.com/"
FLOW_MUSIC_STUDIO = "https://www.flowmusic.app/session"

HOME_RE = re.compile(r"^https://flow\.google\.com/(?:u/(?:0|[1-9]\d?)/)?$")
PROJECT_RE = re.compile(
    r"^https://flow\.google\.com/(?:u/(?:0|[1-9]\d?)/)?"
    r"project/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/?$"
)
MUSIC_RE = re.compile(
    r"^https://www\.flowmusic\.app/session/"
    r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/?(?:\?t=true)?$"
)

CHAT_LABEL_RE = re.compile(
    r"^(?:Describe your goal, @ to add media, / for direct prompting"
    r"|請說明目標[，,]\s*輸入\s*@\s*可新增媒體[，,]\s*輸入\s*/\s*可直接輸入提示詞"
    r"|描述(?:你|您)?的?目标[，,]\s*(?:输入|使用)?\s*@\s*添加(?:媒体|素材)[，,]\s*(?:输入|使用)?\s*/\s*(?:以)?直接(?:输入提示词|撰写提示词|提示|生成|输入提示))$"
)
DIRECT_LABEL_RE = re.compile(
    r"^(?:Describe the (?:image|video)"
    r"|请描述(?:图片|视频)内容"
    r"|(?:描述|請說明)(?:你|您)?(?:想要生成的|想生成的|要生成的)?(?:图片|图像|视频|圖片|圖像|影片))$"
)
PROMPT_CLASSIC_RE = re.compile(
    r"^(?:What do you want to create\?|[你您](?:想|希望)(?:创作什么|創作什麼)[？?])$",
    re.IGNORECASE,
)

CHROME_STANDARD_PATHS = (
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/opt/google/chrome/google-chrome",
    "/opt/google/chrome/chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
    "/var/lib/flatpak/exports/bin/com.google.Chrome",
    "/var/lib/flatpak/exports/bin/org.chromium.Chromium",
)

EDGE_STANDARD_PATHS = (
    "/usr/bin/microsoft-edge-stable",
    "/usr/bin/microsoft-edge",
    "/opt/microsoft/msedge/msedge",
    "/var/lib/flatpak/exports/bin/com.microsoft.Edge",
)

CHROME_REAL_EXES = frozenset(
    {
        "/opt/google/chrome/chrome",
        "/opt/google/chrome-beta/chrome",
        "/opt/google/chrome-unstable/chrome",
        "/usr/lib/chromium/chromium",
        "/usr/lib/chromium-browser/chromium-browser",
        "/usr/lib64/chromium-browser/chromium-browser",
        "/usr/lib/chromium-dev/chromium",
        "/app/extra/chrome",
        "/app/lib/chromium/chrome",
        "/app/lib/chromium/chromium",
    }
)

EDGE_REAL_EXES = frozenset(
    {
        "/opt/microsoft/msedge/msedge",
        "/opt/microsoft/msedge-beta/msedge",
        "/opt/microsoft/msedge-dev/msedge",
        "/app/extra/msedge",
    }
)

DISALLOWED_PROC_MARKERS = (
    "steamwebhelper",
    "electron",
    "antigravity",
    "code",
    "discord",
    "slack",
    "obsidian",
    "spotify",
)


class BrowserSpec(NamedTuple):
    exe: str
    kind: str  # "chrome" or "edge"
    real_targets: tuple[str, ...] = ()


class FlowError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def require(cond: bool, code: str = "PAGE") -> None:
    if not cond:
        raise FlowError(code)


def is_executable_file(candidate: str) -> bool:
    return bool(candidate and os.path.isfile(candidate) and os.access(candidate, os.X_OK))


def parse_wrapper_target(path: str) -> str:
    """Resolve simple shell wrappers (such as Arch's /usr/bin/google-chrome-stable)."""
    try:
        st = os.stat(path)
        if st.st_size > 8192:
            return ""
        with open(path, "rb") as fh:
            head = fh.read(4096)
        if not head.startswith(b"#!"):
            return ""
        text = head.decode("utf-8", errors="ignore")
        m = re.search(r'^\s*exec\s+(?:-a\s+\S+\s+)?["\']?(/[^\s"\']+)["\']?', text, re.MULTILINE)
        if m:
            return os.path.realpath(m.group(1))
    except OSError:
        pass
    return ""


def expand_real_targets(exe: str, kind: str) -> tuple[str, ...]:
    targets: list[str] = []
    seen: set[str] = set()

    def add(p: str) -> None:
        if not p:
            return
        norm = os.path.normpath(p)
        if norm not in seen:
            seen.add(norm)
            targets.append(norm)

    real = os.path.realpath(exe)
    add(exe)
    add(real)
    wrapped = parse_wrapper_target(real)
    if wrapped:
        add(wrapped)
        inner_dir = os.path.dirname(wrapped)
        sibling = os.path.join(inner_dir, "msedge" if kind == "edge" else "chrome")
        add(sibling)
    if os.path.basename(real) in ("google-chrome", "google-chrome-stable"):
        add(os.path.join(os.path.dirname(real), "chrome"))
    if os.path.basename(real) in ("microsoft-edge", "microsoft-edge-stable"):
        add(os.path.join(os.path.dirname(real), "msedge"))
    return tuple(targets)


def installed_browsers() -> list[BrowserSpec]:
    specs: list[BrowserSpec] = []
    seen: set[str] = set()

    def add_candidates(kind: str, env_var: str, fixed: tuple[str, ...], which_names: tuple[str, ...]) -> None:
        raw: list[str] = []
        env_val = os.environ.get(env_var, "").strip()
        if env_val:
            raw.append(env_val)
        raw.extend(fixed)
        for name in which_names:
            found = shutil.which(name)
            if found:
                raw.append(found)
        for cand in raw:
            if not is_executable_file(cand):
                continue
            key = os.path.realpath(cand)
            if key in seen:
                continue
            seen.add(key)
            specs.append(BrowserSpec(exe=cand, kind=kind, real_targets=expand_real_targets(cand, kind)))

    # Keep Chrome/Chromium first if neither browser has a visible ordinary window.
    add_candidates(
        "chrome",
        "CRAFT_FLOW_CHROME_PATH",
        CHROME_STANDARD_PATHS,
        ("google-chrome-stable", "google-chrome", "chromium", "chromium-browser"),
    )
    add_candidates(
        "edge",
        "CRAFT_FLOW_EDGE_PATH",
        EDGE_STANDARD_PATHS,
        ("microsoft-edge-stable", "microsoft-edge"),
    )
    return specs


def read_proc_exe(pid: int) -> str | None:
    if pid <= 0:
        return None
    try:
        exe = os.readlink(f"/proc/{pid}/exe")
    except OSError:
        return None
    # Rolling-release Arch upgrades replace on-disk binaries while running.
    if exe.endswith(" (deleted)"):
        exe = exe[: -len(" (deleted)")]
    return exe


def match_browser_executable(exe: str, browsers: list[BrowserSpec]) -> BrowserSpec | None:
    if not exe:
        return None
    if exe.endswith(" (deleted)"):
        exe = exe[: -len(" (deleted)")]
    norm = os.path.normpath(exe)
    lower_base = os.path.basename(norm).lower()
    if any(marker in lower_base for marker in DISALLOWED_PROC_MARKERS):
        return None
    for spec in browsers:
        if norm in spec.real_targets:
            return spec
    has_chrome = next((b for b in browsers if b.kind == "chrome"), None)
    has_edge = next((b for b in browsers if b.kind == "edge"), None)
    if has_chrome:
        if norm in CHROME_REAL_EXES:
            return has_chrome
        if norm.startswith("/snap/chromium/") and lower_base in ("chrome", "chromium", "chromium-browser"):
            return has_chrome
    if has_edge and norm in EDGE_REAL_EXES:
        return has_edge
    return None


def classify_browser_app(
    pid: int,
    app_name: str,
    browsers: list[BrowserSpec],
    proc_exe_reader=read_proc_exe,
) -> BrowserSpec | None:
    if not browsers:
        return None
    exe = proc_exe_reader(pid)
    if exe is not None:
        return match_browser_executable(exe, browsers)
    # Sandboxed Flatpak/Snap processes may hide /proc/<pid>/exe from other contexts.
    low = app_name.strip().lower()
    if any(marker in low for marker in DISALLOWED_PROC_MARKERS):
        return None
    if low in ("microsoft edge", "microsoft-edge", "msedge"):
        return next((b for b in browsers if b.kind == "edge"), None)
    if low in ("google chrome", "google-chrome", "chromium", "chromium-browser", "chrome"):
        return next((b for b in browsers if b.kind == "chrome"), None)
    return None


def _can_connect_dbus_address(addr: str) -> bool:
    if not addr or Gio is None:
        return False
    try:
        flags = (
            Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT
            | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION
        )
        conn = Gio.DBusConnection.new_for_address_sync(addr, flags, None, None)
        conn.close_sync(None)
        return True
    except Exception:
        return False


def atspi_bus_reachable() -> bool:
    """Probe the AT-SPI2 bus safely via Gio before calling Atspi.get_desktop().

    In at-spi2-core >= 2.60, calling Atspi.get_desktop(0) without a live
    accessibility bus triggers g_error() / SIGABRT instead of raising a Python
    exception. Checking via Gio raises catchable GLib.Error instead.
    """
    if not ATSPI_IMPORTED or Gio is None or GLib is None:
        return False
    explicit = os.environ.get("AT_SPI_BUS_ADDRESS", "").strip()
    if explicit:
        return _can_connect_dbus_address(explicit)
    if not os.environ.get("DBUS_SESSION_BUS_ADDRESS") and not os.environ.get("XDG_RUNTIME_DIR"):
        return False
    try:
        bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        res = bus.call_sync(
            "org.a11y.Bus",
            "/org/a11y/bus",
            "org.a11y.Bus",
            "GetAddress",
            None,
            GLib.VariantType("(s)"),
            Gio.DBusCallFlags.NONE,
            1500,
            None,
        )
        addr = res.unpack()[0] if res else ""
        return _can_connect_dbus_address(str(addr))
    except Exception:
        return False


def atspi_ready() -> bool:
    if not atspi_bus_reachable() or Atspi is None:
        return False
    try:
        desktop = Atspi.get_desktop(0)
        return desktop is not None
    except Exception:
        return False


def parse_xdg_user_dirs(config_home: str, home: str) -> str:
    user_dirs = os.path.join(config_home, "user-dirs.dirs")
    try:
        with open(user_dirs, "r", encoding="utf-8", errors="ignore") as fh:
            for raw_line in fh:
                line = raw_line.strip()
                if not line or line.startswith("#") or not line.startswith("XDG_DOWNLOAD_DIR="):
                    continue
                val = line.split("=", 1)[1].strip()
                if len(val) >= 2 and val[0] == '"' and val[-1] == '"':
                    val = val[1:-1]
                val = val.replace("$HOME", home)
                if val and os.path.isabs(val):
                    return os.path.normpath(val)
    except OSError:
        pass
    return ""


def default_downloads_dir() -> str:
    xdg = shutil.which("xdg-user-dir")
    if xdg:
        try:
            out = subprocess.check_output([xdg, "DOWNLOAD"], text=True, timeout=2).strip()
            if out and os.path.isabs(out):
                return os.path.normpath(out)
        except Exception:
            pass
    home = os.path.expanduser("~")
    config_home = os.environ.get("XDG_CONFIG_HOME") or os.path.join(home, ".config")
    from_file = parse_xdg_user_dirs(config_home, home)
    if from_file:
        return from_file
    return os.path.join(home, "Downloads")


def preferred_dialog_order(desktop_env: str | None = None) -> tuple[str, str]:
    desktop = (
        desktop_env
        if desktop_env is not None
        else f"{os.environ.get('XDG_CURRENT_DESKTOP', '')}:{os.environ.get('DESKTOP_SESSION', '')}"
    ).lower()
    if "kde" in desktop or "plasma" in desktop:
        return ("kdialog", "zenity")
    return ("zenity", "kdialog")


def pick_downloads_dialog() -> dict:
    start_dir = default_downloads_dir()
    title = "Craft Flow · Choose browser download folder / 选择浏览器下载文件夹"
    for tool in preferred_dialog_order():
        binary = shutil.which(tool)
        if not binary:
            continue
        if tool == "kdialog":
            cmd = [binary, "--getexistingdirectory", start_dir, "--title", title]
        else:
            initial = start_dir.rstrip("/") + "/"
            cmd = [
                binary,
                "--file-selection",
                "--directory",
                f"--filename={initial}",
                f"--title={title}",
            ]
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        except Exception:
            continue
        if proc.returncode == 0:
            chosen = proc.stdout.strip()
            if len(chosen) > 1:
                chosen = chosen.rstrip("/")
            if chosen:
                return {"directory": chosen}
        return {"cancelled": True}
    return {"cancelled": True}


def route_of(url: str) -> str:
    if PROJECT_RE.match(url):
        return "project"
    if HOME_RE.match(url):
        return "home"
    if MUSIC_RE.match(url):
        return "music"
    return "other"


def internal_browser_url(url: str) -> bool:
    low = url.lower()
    return low.startswith(("chrome://", "chrome-untrusted://", "edge://", "edge-untrusted://"))


def ordinary_caption(caption: str) -> bool:
    if not caption:
        return False
    low = caption.lower()
    return not any(tok in low for tok in ("inprivate", "incognito", "无痕", "無痕"))


def possible_flow_caption(caption: str) -> bool:
    return ordinary_caption(caption) and (
        "Flow" in caption or "flow.google.com" in caption or "flowmusic.app" in caption
    )


def equal_any(value: str, choices: tuple[str, ...]) -> bool:
    low = value.lower()
    return any(low == c.lower() for c in choices)


def direct_label(label: str) -> bool:
    return bool(DIRECT_LABEL_RE.match(label))


def prompt_label(label: str) -> bool:
    return direct_label(label) or bool(PROMPT_CLASSIC_RE.match(label))


def chat_label(label: str) -> bool:
    return bool(CHAT_LABEL_RE.match(label))


def own_slash(value: str) -> bool:
    return value.strip("\r\n\u200b\ufeff") == "/"


def music_field(name: str) -> bool:
    return equal_any(name, ("Chat message", "聊天消息", "聊天訊息"))


def music_settings(name: str) -> bool:
    return equal_any(name, ("Settings menu", "设置菜单", "設定選單"))


def song_options(name: str) -> bool:
    return len(name) > 17 and name.startswith("More options for ")


def create_button(name: str) -> bool:
    return equal_any(name, ("New project", "新建项目", "创建项目", "新项目", "新建專案", "建立專案", "新專案"))


def generate_button(name: str) -> bool:
    return equal_any(name, ("Start generation", "开始生成", "開始生成"))


def permitted_press(role: str, aria: str, name: str, scope: str) -> bool:
    button = role == "Button" or aria == "button"
    if scope == "home":
        return button and create_button(name)
    if scope != "project":
        return False
    if button and generate_button(name):
        return True
    if (button or role == "ComboBox" or aria == "combobox") and equal_any(
        name,
        (
            "Account details",
            "账号详情",
            "帳號詳細資料",
            "帳戶詳細資料",
            "Close account panel",
            "关闭账号面板",
            "關閉帳號面板",
            "關閉帳戶面板",
            "選擇帳戶面板",
            "Settings trigger",
            "生成设置",
            "设置触发器",
            "生成設定",
            "設定觸發器",
            "設定觸發條件",
            "Select model family",
            "选择模型系列",
            "选择模型",
            "選擇模型系列",
            "選擇模型",
            "選取模型系列",
        ),
    ):
        return True
    if role == "RadioButton" or aria == "radio":
        compact = name.replace(" ", "")
        return equal_any(name, ("Video", "视频", "影片", "Image", "图片", "图像", "圖片", "圖像")) or equal_any(
            compact, ("x1", "×1")
        )
    if role in ("MenuItem", "ListItem") or aria in ("option", "menuitem", "menuitemradio", "menuitemcheckbox"):
        family = name
        if family.startswith("🍌"):
            family = family[1:].lstrip(" ")
        if equal_any(
            family,
            (
                "Nano Banana 3",
                "Nano Banana 2",
                "Nano Banana Pro",
                "Nano Banana",
                "Imagen 4",
                "Omni 1.2 Flash",
                "Omni 1.2",
                "Veo 3.1",
                "Veo 3.1 Fast",
                "Veo 3.1 Quality",
                "Veo 3.1 - Fast",
                "Veo 3.1 - Quality",
                "Veo 3.1 Lite",
            ),
        ) or equal_any(name, ("Download", "下载", "下載")):
            return True
        for label in ("Original size", "原始尺寸", "原始大小", "原始分辨率", "原始解析度"):
            idx = name.find(label)
            if idx < 0:
                continue
            rest = name[:idx] + name[idx + len(label) :]
            if all(ch in "0123456789kKpP()（） " for ch in rest):
                return True
    return False


def safe_name(acc) -> str:
    try:
        return (acc.get_name() or "").strip()
    except Exception:
        return ""


def safe_attrs(acc) -> dict[str, str]:
    try:
        attrs = acc.get_attributes()
        return dict(attrs) if attrs else {}
    except Exception:
        return {}


def safe_states(acc):
    try:
        return acc.get_state_set()
    except Exception:
        return None


def safe_child_count(acc) -> int:
    try:
        return max(0, acc.get_child_count())
    except Exception:
        return 0


def safe_child(acc, idx: int):
    try:
        return acc.get_child_at_index(idx)
    except Exception:
        return None


def stable_acc_id(acc, fallback: str) -> str:
    try:
        obj_path = getattr(acc, "path", "") or ""
        if isinstance(obj_path, str) and obj_path.startswith("/") and len(obj_path) <= 128:
            tail = obj_path.rsplit("/", 1)[-1]
            if re.match(r"^[A-Za-z0-9_.:-]{1,96}$", tail):
                return f"a-{tail}"
    except Exception:
        pass
    return fallback


def doc_url(doc_acc) -> str:
    try:
        doc = doc_acc.get_document_iface()
        if doc:
            get_all = getattr(Atspi.Document, "get_document_attributes", None)
            if callable(get_all):
                doc_attrs = get_all(doc) or {}
                for key in ("URI", "DocURL", "url"):
                    if doc_attrs.get(key):
                        return str(doc_attrs[key])
            get_val = getattr(Atspi.Document, "get_document_attribute_value", None)
            if callable(get_val):
                for key in ("URI", "DocURL", "url"):
                    u = get_val(doc, key)
                    if u:
                        return str(u)
    except Exception:
        pass
    attrs = safe_attrs(doc_acc)
    return str(attrs.get("URI") or attrs.get("DocURL") or attrs.get("url") or "")


def doc_title_text(doc_acc) -> str:
    title = safe_name(doc_acc)
    if not title:
        try:
            doc = doc_acc.get_document_iface()
            if doc:
                doc_attrs = Atspi.Document.get_document_attributes(doc) or {}
                title = str(doc_attrs.get("Title") or "").strip()
        except Exception:
            title = ""
    if title.startswith("Google Flow \u2013 "):
        return "Google Flow - " + title[len("Google Flow \u2013 ") :]
    return title


def read_link_url(acc, attrs: dict[str, str]) -> str:
    try:
        hl = acc.get_hyperlink()
        if hl and Atspi.Hyperlink.get_n_anchors(hl) > 0:
            uri = Atspi.Hyperlink.get_uri(hl, 0)
            if uri:
                return str(uri)
    except Exception:
        pass
    try:
        ht = acc.get_hypertext_iface()
        if ht and Atspi.Hypertext.get_n_links(ht) > 0:
            link = Atspi.Hypertext.get_link(ht, 0)
            if link and Atspi.Hyperlink.get_n_anchors(link) > 0:
                uri = Atspi.Hyperlink.get_uri(link, 0)
                if uri:
                    return str(uri)
    except Exception:
        pass
    return str(attrs.get("href") or attrs.get("url") or "")


def accessible_id(acc, attrs: dict[str, str], path_tokens: tuple[int, ...]) -> str:
    dom_id = attrs.get("id")
    if dom_id and re.match(r"^[A-Za-z0-9_.:-]{1,64}$", dom_id):
        return f"dom-{dom_id}"
    return stable_acc_id(acc, "n-" + ".".join(str(x) for x in path_tokens))


def map_role(acc, attrs: dict[str, str]) -> str:
    role = acc.get_role()
    aria = (attrs.get("xml-roles") or "").split()[0].lower() if attrs.get("xml-roles") else ""
    role_map = {
        Atspi.Role.PUSH_BUTTON: "Button",
        Atspi.Role.TOGGLE_BUTTON: "Button",
        Atspi.Role.RADIO_BUTTON: "RadioButton",
        Atspi.Role.CHECK_BOX: "CheckBox",
        Atspi.Role.COMBO_BOX: "ComboBox",
        Atspi.Role.ENTRY: "Edit",
        Atspi.Role.TEXT: "Edit",
        Atspi.Role.PASSWORD_TEXT: "Password",
        Atspi.Role.DOCUMENT_WEB: "Document",
        Atspi.Role.DOCUMENT_FRAME: "Document",
        Atspi.Role.LINK: "Hyperlink",
        Atspi.Role.HEADING: "Heading",
        Atspi.Role.IMAGE: "Image",
        Atspi.Role.MENU: "Menu",
        Atspi.Role.MENU_ITEM: "MenuItem",
        Atspi.Role.RADIO_MENU_ITEM: "MenuItem",
        Atspi.Role.CHECK_MENU_ITEM: "MenuItem",
        Atspi.Role.LIST: "List",
        Atspi.Role.LIST_BOX: "List",
        Atspi.Role.LIST_ITEM: "ListItem",
        Atspi.Role.PAGE_TAB: "TabItem",
        Atspi.Role.TOOL_BAR: "ToolBar",
        Atspi.Role.DIALOG: "Dialog",
        Atspi.Role.ALERT: "Dialog",
        Atspi.Role.PROGRESS_BAR: "ProgressBar",
        Atspi.Role.STATIC: "Text",
        Atspi.Role.LABEL: "Text",
        Atspi.Role.PANEL: "Group",
        Atspi.Role.SECTION: "Group",
        Atspi.Role.FILLER: "Group",
    }
    if role == Atspi.Role.STATIC and aria == "textbox":
        return "Edit"
    return role_map.get(role, "Custom")


def normalize_embedded_text(raw: str, child_texts: list[str]) -> str:
    """Resolve ATK/AT-SPI2 U+FFFC embedded-object placeholders (e.g. ProseMirror paragraphs)."""
    if "\ufffc" not in raw:
        return raw
    if not raw.replace("\ufffc", ""):
        if len(child_texts) == 1 and child_texts[0] in ("", "\n", "\r\n"):
            return ""
        return "\n".join(part.rstrip("\r\n") for part in child_texts)
    out: list[str] = []
    idx = 0
    for ch in raw:
        if ch == "\ufffc":
            if idx < len(child_texts):
                out.append(child_texts[idx].rstrip("\r\n"))
                idx += 1
        else:
            out.append(ch)
    return "".join(out)


def read_text_value(acc, _depth: int = 0) -> str | None:
    if _depth > 8:
        return ""
    raw = None
    try:
        ifaces = acc.get_interfaces() or []
        if "Text" in ifaces:
            count = Atspi.Text.get_character_count(acc)
            if 0 <= count <= 10000:
                raw = Atspi.Text.get_text(acc, 0, count)
    except Exception:
        raw = None
    if raw is None:
        return None
    if "\ufffc" not in raw:
        return raw
    child_texts: list[str] = []
    for i in range(safe_child_count(acc)):
        ch = safe_child(acc, i)
        if not ch:
            continue
        sub = read_text_value(ch, _depth + 1)
        if sub is not None:
            child_texts.append(sub)
    return normalize_embedded_text(raw, child_texts)


def find_flow_document(frame, max_nodes: int = 400):
    """Locate the single active non-internal web document in a browser frame."""
    queue: list[tuple[object, int]] = [(frame, 0)]
    seen = 0
    web_docs: list[tuple[object, str, str]] = []
    while queue and seen < max_nodes:
        node, depth = queue.pop(0)
        seen += 1
        try:
            role = node.get_role()
        except Exception:
            continue
        if role in (Atspi.Role.DOCUMENT_WEB, Atspi.Role.DOCUMENT_FRAME):
            u = doc_url(node)
            if not u or internal_browser_url(u):
                continue
            did = stable_acc_id(node, f"doc-{len(web_docs)}")
            web_docs.append((node, did, u))
            # Do not descend into top-level web documents (ignores nested iframes).
            continue
        if depth < 14:
            for i in range(safe_child_count(node)):
                ch = safe_child(node, i)
                if ch:
                    queue.append((ch, depth + 1))
    if not web_docs:
        return None, "", ""
    if len(web_docs) > 1:
        raise FlowError("MULTIPLE")
    node, did, u = web_docs[0]
    if route_of(u) == "other":
        return None, "", ""
    return node, did, u


def list_browser_frames(browsers: list[BrowserSpec]):
    desktop = Atspi.get_desktop(0)
    frames = []
    for i in range(safe_child_count(desktop)):
        app = safe_child(desktop, i)
        if not app:
            continue
        try:
            pid = app.get_process_id()
        except Exception:
            continue
        spec = classify_browser_app(pid, safe_name(app), browsers)
        if not spec:
            continue
        for j in range(safe_child_count(app)):
            win = safe_child(app, j)
            if not win:
                continue
            try:
                if win.get_role() != Atspi.Role.FRAME:
                    continue
            except Exception:
                continue
            st = safe_states(win)
            if st and st.contains(Atspi.StateType.DEFUNCT):
                continue
            front = bool(st and st.contains(Atspi.StateType.ACTIVE))
            minimized = bool(st and st.contains(Atspi.StateType.ICONIFIED))
            wid = stable_acc_id(win, f"f-{j}")
            caption = safe_name(win)
            frames.append((spec, pid, wid, win, front, minimized, caption))
    # Sort active unminimized windows first
    frames.sort(key=lambda item: (not item[4], item[5]))
    return frames


def invoke_accessible(acc, preferred_verbs: tuple[str, ...] = ()) -> bool:
    try:
        ai = acc.get_action_iface()
    except Exception:
        return False
    if not ai:
        return False
    try:
        n = Atspi.Action.get_n_actions(ai)
    except Exception:
        return False
    if n <= 0:
        return False
    if preferred_verbs:
        for idx in range(n):
            aname = (Atspi.Action.get_action_name(ai, idx) or "").lower()
            if any(k in aname for k in preferred_verbs):
                return bool(Atspi.Action.do_action(ai, idx))
        return False
    return bool(Atspi.Action.do_action(ai, 0))


def verify_live_node(acc, expected: dict) -> None:
    st = safe_states(acc)
    require(st is not None and not st.contains(Atspi.StateType.DEFUNCT), "CHANGED")
    enabled = bool(st.contains(Atspi.StateType.ENABLED))
    attrs = safe_attrs(acc)
    role = map_role(acc, attrs)
    aria = (attrs.get("xml-roles") or "").split()[0].lower() if attrs.get("xml-roles") else ""
    name = safe_name(acc)
    require(
        enabled
        and role != "Password"
        and role == expected["role"]
        and aria == expected["aria"]
        and name == expected["name"],
        "CHANGED",
    )


def atspi_status_enabled() -> bool | None:
    """Read org.a11y.Status.IsEnabled on the session D-Bus (False by default on KDE Plasma)."""
    if not ATSPI_IMPORTED or Gio is None or GLib is None:
        return None
    if not os.environ.get("DBUS_SESSION_BUS_ADDRESS") and not os.environ.get("XDG_RUNTIME_DIR"):
        return None
    try:
        bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        res = bus.call_sync(
            "org.a11y.Bus",
            "/org/a11y/bus",
            "org.freedesktop.DBus.Properties",
            "Get",
            GLib.Variant("(ss)", ("org.a11y.Status", "IsEnabled")),
            GLib.VariantType("(v)"),
            Gio.DBusCallFlags.NONE,
            1500,
            None,
        )
        return bool(res.unpack()[0])
    except Exception:
        return None


def any_browser_process_running(browsers: list[BrowserSpec]) -> bool:
    if not browsers:
        return False
    try:
        entries = os.listdir("/proc")
    except OSError:
        return False
    for name in entries:
        if not name.isdigit():
            continue
        exe = read_proc_exe(int(name))
        if exe and match_browser_executable(exe, browsers) is not None:
            return True
    return False


def resolve_front_windows(rows: list[dict]) -> list[dict]:
    """Promote the unique unminimized Flow window to front when another app (e.g. Antigravity or terminal) has focus.

    Wayland does not expose global window Z-order to clients, and clicking in
    Antigravity removes Atspi.StateType.ACTIVE from the browser. When multiple
    unminimized Flow windows are open and none is active, refuse to guess.
    """
    if any(r.get("front") and not r.get("minimized") for r in rows):
        return rows
    unminimized = [r for r in rows if not r.get("minimized")]
    if len(unminimized) == 1:
        unminimized[0]["front"] = True
    return rows


def browser_launch_env() -> dict[str, str]:
    env = dict(os.environ)
    env["ACCESSIBILITY_ENABLED"] = "1"
    env["GNOME_ACCESSIBILITY"] = "1"
    env["QT_ACCESSIBILITY"] = "1"
    return env


def browser_launch_args(spec: BrowserSpec, url: str) -> list[str]:
    return [spec.exe, "--new-window", "--force-renderer-accessibility", url]


class Provider:
    def __init__(self):
        self.browsers = installed_browsers()
        self.last_nodes: dict[str, tuple[object, dict]] = {}
        self.last_doc_key: tuple[int, str, str, str] | None = None
        self.music_snapshot: str = ""
        self.edited_doc: tuple[int, str, str, str] | None = None
        self.input_id: str = ""
        self.input_label: str = ""
        self.prompt: str = ""
        self.command_doc: tuple[int, str, str, str] | None = None
        self.command_input: str = ""
        self.command_attempted: bool = False
        self.music_toggle: tuple[object, dict] | None = None
        self.settings_doc: tuple[int, str, str, str] | None = None
        self.submitted: bool = False
        self.created: bool = False

    def _preferred_browser(self, frames) -> BrowserSpec:
        require(bool(self.browsers), "WINDOW")
        for spec, _pid, _wid, _win, front, minimized, caption in frames:
            if front and not minimized and ordinary_caption(caption):
                return spec
        return self.browsers[0]

    def cmd_support(self) -> dict:
        self.browsers = installed_browsers()
        edge = any(b.kind == "edge" for b in self.browsers)
        downloads = default_downloads_dir()
        if not atspi_ready():
            return {"mac": "permission", "edge": edge, "downloads": downloads}
        if not self.browsers:
            return {"mac": "chrome", "edge": False, "downloads": downloads}
        return {"mac": "ready", "edge": edge, "downloads": downloads}

    def cmd_windows(self) -> dict:
        require(atspi_ready(), "PERMISSION")
        rows = []
        incomplete = False
        visited = 0
        for spec, pid, win_id, win, front, minimized, caption in list_browser_frames(self.browsers):
            if not possible_flow_caption(caption):
                continue
            visited += 1
            if visited > 32:
                incomplete = True
                break
            try:
                doc, did, url = find_flow_document(win)
            except FlowError as err:
                if err.code == "PERMISSION":
                    raise
                incomplete = True
                continue
            if not doc or route_of(url) == "music":
                continue
            rows.append(
                {
                    "browser": spec.kind,
                    "pid": pid,
                    "window": win_id,
                    "doc": did,
                    "url": url,
                    "front": front,
                    "minimized": minimized,
                }
            )
        resolve_front_windows(rows)
        return {"windows": rows, **({"incomplete": True} if incomplete else {})}

    def cmd_music_front(self) -> dict:
        require(atspi_ready(), "PERMISSION")
        frames = list_browser_frames(self.browsers)
        require(bool(frames), "CONNECT")
        matches: list[tuple[bool, dict]] = []
        for spec, pid, win_id, win, front, minimized, caption in frames:
            if minimized or not possible_flow_caption(caption):
                continue
            try:
                doc, did, url = find_flow_document(win)
            except FlowError:
                continue
            if doc is not None and route_of(url) == "music":
                row = {"browser": spec.kind, "pid": pid, "window": win_id, "doc": did, "url": url}
                if front:
                    return row
                matches.append((front, row))
        if len(matches) == 1:
            return matches[0][1]
        raise FlowError("CONNECT")

    def cmd_open_music(self) -> dict:
        require(atspi_ready(), "PERMISSION")
        self.browsers = installed_browsers()
        frames = list_browser_frames(self.browsers)
        chosen = self._preferred_browser(frames)
        subprocess.Popen(
            browser_launch_args(chosen, FLOW_MUSIC_STUDIO),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env=browser_launch_env(),
            start_new_session=True,
        )
        return {"opened": True}

    def cmd_open(self, url: str) -> dict:
        require(atspi_ready(), "PERMISSION")
        require(url == FLOW_HOME or route_of(url) == "project", "WINDOW")
        self.browsers = installed_browsers()
        before_frames = list_browser_frames(self.browsers)
        chosen = self._preferred_browser(before_frames)
        before = {(p, w) for _, p, w, _, _, _, _ in before_frames}
        subprocess.Popen(
            browser_launch_args(chosen, url),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env=browser_launch_env(),
            start_new_session=True,
        )
        seen_key = None
        deadline = time.monotonic() + 8.0
        while time.monotonic() < deadline:
            time.sleep(0.15)
            frames = list_browser_frames(self.browsers)
            added = [f for f in frames if (f[1], f[2]) not in before]
            if len(added) > 1:
                raise FlowError("WINDOW")
            if len(added) == 1:
                spec, pid, win_id, _win, _front, minimized, caption = added[0]
                if spec.kind == chosen.kind and not minimized and ordinary_caption(caption):
                    key = (pid, win_id)
                    if seen_key == key:
                        return {"target": {"browser": spec.kind, "pid": pid, "window": win_id, "opened": True}}
                    seen_key = key
                else:
                    seen_key = None
        raise FlowError("WINDOW")

    def _find_frame(self, pid_str: str, win_id: str):
        try:
            pid = int(pid_str)
        except ValueError:
            raise FlowError("WINDOW")
        for item in list_browser_frames(self.browsers):
            if item[1] == pid and item[2] == win_id:
                return item
        return None

    def cmd_exists(self, pid_str: str, win_id: str) -> dict:
        require(atspi_ready(), "PERMISSION")
        return {"exists": self._find_frame(pid_str, win_id) is not None}

    def cmd_show(self, pid_str: str, win_id: str, marker: str = "") -> dict:
        require(atspi_ready(), "PERMISSION")
        found = self._find_frame(pid_str, win_id)
        require(found is not None, "WINDOW")
        _spec, _pid, _wid, win, front, _minimized, _caption = found
        if marker != "opened":
            doc, _did, url = find_flow_document(win)
            require(doc is not None and route_of(url) != "other", "CHANGED")
        if front:
            return {"shown": True}
        shown = False
        try:
            comp = win.get_component_iface()
            if comp:
                shown = bool(Atspi.Component.grab_focus(comp))
        except Exception:
            shown = False
        return {"shown": shown}

    def _bind_doc(self, pid_str: str, win_id: str, doc_id: str, url: str):
        found = self._find_frame(pid_str, win_id)
        require(found is not None, "CLOSED")
        _spec, pid, wid, win, _front, minimized, _caption = found
        require(not minimized, "WINDOW")
        if route_of(url) == "music":
            front = self.cmd_music_front()
            require(front["pid"] == pid and front["window"] == wid, "CHANGED")
        doc, current_did, current_url = find_flow_document(win)
        require(
            doc is not None
            and current_did == doc_id
            and current_url == url
            and route_of(url) != "other",
            "CHANGED",
        )
        return (pid, wid, current_did, current_url), doc

    def _capture(self, pid_str: str, win_id: str, doc_id: str, url: str):
        doc_key, doc = self._bind_doc(pid_str, win_id, doc_id, url)
        current_url = doc_key[3]
        music = route_of(current_url) == "music"
        nodes_list: list[dict] = []
        nodes_map: dict[str, tuple[object, dict]] = {}
        budget = [2400]

        def walk(acc, parent_id: str, depth: int, path_tokens: tuple[int, ...]):
            if depth > 64 or budget[0] <= 0:
                return
            count = safe_child_count(acc)
            for idx in range(count):
                if budget[0] <= 0:
                    return
                child = safe_child(acc, idx)
                if not child:
                    continue
                st = safe_states(child)
                if st and st.contains(Atspi.StateType.DEFUNCT):
                    continue
                attrs = safe_attrs(child)
                role = map_role(child, attrs)
                if role in ("Document", "Password"):
                    continue
                aria = (attrs.get("xml-roles") or "").split()[0].lower() if attrs.get("xml-roles") else ""
                name = safe_name(child)
                enabled = bool(st and st.contains(Atspi.StateType.ENABLED)) if st else True

                is_edit = role == "Edit" or aria == "textbox"
                is_prompt = is_edit and prompt_label(name)
                is_chat = is_edit and chat_label(name)

                if music:
                    if is_edit and not music_field(name):
                        continue
                    if aria == "searchbox" or role == "ToolBar":
                        continue
                elif is_prompt or is_chat:
                    if route_of(current_url) != "project":
                        continue
                elif is_edit or aria == "searchbox":
                    continue

                budget[0] -= 1
                tokens = path_tokens + (idx,)
                nid = accessible_id(child, attrs, tokens)
                if nid in nodes_map:
                    nid = "n-" + ".".join(str(x) for x in tokens)

                obj: dict = {
                    "id": nid,
                    "parent": parent_id,
                    "role": role,
                    "aria": aria,
                    "name": name,
                    "enabled": enabled,
                }
                if role == "Heading" or aria == "heading":
                    obj["heading"] = True
                    lvl = attrs.get("level")
                    if lvl and lvl.isdigit():
                        obj["headingLevel"] = int(lvl)

                choice = role in ("CheckBox", "RadioButton") or aria in ("checkbox", "radio")
                if choice and st:
                    obj["selected"] = bool(
                        st.contains(Atspi.StateType.CHECKED) or st.contains(Atspi.StateType.SELECTED)
                    )
                elif (role == "Button" or aria == "button") and st:
                    try:
                        raw_role = child.get_role()
                    except Exception:
                        raw_role = None
                    pressed_attr = attrs.get("aria-pressed", "").lower()
                    is_toggle = (
                        raw_role == Atspi.Role.TOGGLE_BUTTON
                        or st.contains(Atspi.StateType.CHECKABLE)
                        or st.contains(Atspi.StateType.PRESSED)
                        or pressed_attr in ("true", "false")
                        or attrs.get("checkable") == "true"
                    )
                    if is_toggle:
                        obj["selected"] = bool(
                            st.contains(Atspi.StateType.PRESSED)
                            or st.contains(Atspi.StateType.CHECKED)
                            or pressed_attr == "true"
                        )

                if music:
                    if st and st.contains(Atspi.StateType.EXPANDABLE):
                        obj["expanded"] = bool(st.contains(Atspi.StateType.EXPANDED))
                    if is_edit and music_field(name):
                        val = read_text_value(child)
                        if val is not None:
                            obj["value"] = val
                    if role in ("Group", "Custom") or aria == "group":
                        dom_id = attrs.get("id", "")
                        if dom_id.startswith("song-"):
                            obj["automationId"] = dom_id
                    if role == "Hyperlink" or aria == "link":
                        href = read_link_url(child, attrs)
                        host = "https://www.flowmusic.app/"
                        if (
                            href.startswith(host)
                            and len(href) <= 100
                            and "?" not in href
                            and "#" not in href
                            and (
                                href[len(host) :].startswith("song/")
                                or equal_any(name, ("Profile", "个人资料", "個人資料"))
                            )
                        ):
                            obj["url"] = href
                else:
                    if is_prompt:
                        val = read_text_value(child)
                        if val is not None:
                            obj["value"] = val
                    elif is_chat:
                        val = read_text_value(child)
                        if val is not None:
                            obj["empty"] = not bool(val.strip("\r\n\u200b\ufeff"))
                            obj["slash"] = own_slash(val)

                nodes_list.append(obj)
                nodes_map[nid] = (child, obj)

                if music:
                    if role not in ("Text", "Image", "Hyperlink", "Edit") and aria != "textbox":
                        if role != "Button" or name.startswith("Play ") or name.startswith("Pause "):
                            walk(child, nid, depth + 1, tokens)
                    continue

                if (
                    is_prompt
                    or is_chat
                    or role
                    in (
                        "Text",
                        "Image",
                        "Button",
                        "RadioButton",
                        "CheckBox",
                        "MenuItem",
                        "Hyperlink",
                        "ComboBox",
                    )
                ):
                    continue
                walk(child, nid, depth + 1, tokens)

        walk(doc, "", 0, ())
        # Reconfirm document binding after full walk
        recheck_key, _ = self._bind_doc(pid_str, win_id, doc_id, url)
        require(recheck_key == doc_key, "CHANGED")

        doc_title = doc_title_text(doc)
        payload: dict = {"nodes": nodes_list}
        if route_of(current_url) == "project" and len(doc_title) <= 340 and (
            doc_title.startswith("Google Flow - ") or doc_title.startswith("Google Flow：")
        ):
            payload["documentTitle"] = doc_title
        serialized = json.dumps(payload, ensure_ascii=False)
        require(len(serialized) < 2_000_000, "PAGE")
        return doc_key, nodes_map, payload, serialized

    def cmd_snapshot(self, pid_str: str, win_id: str, doc_id: str, url: str) -> dict:
        require(atspi_ready(), "PERMISSION")
        self.last_nodes = {}
        self.last_doc_key = None
        doc_key, nodes_map, payload, serialized = self._capture(pid_str, win_id, doc_id, url)
        self.last_nodes = nodes_map
        self.last_doc_key = doc_key
        self.music_snapshot = serialized if route_of(doc_key[3]) == "music" else ""
        return payload

    def _set_editable_text(self, acc, new_val: str, err_code: str) -> None:
        st = safe_states(acc)
        require(st is None or not st.contains(Atspi.StateType.READ_ONLY), err_code)
        if st is not None:
            try:
                raw_role = acc.get_role()
            except Exception:
                raw_role = None
            require(
                st.contains(Atspi.StateType.EDITABLE) or raw_role in (Atspi.Role.ENTRY, Atspi.Role.TEXT),
                err_code,
            )
        et = acc.get_editable_text_iface()
        if et is None:
            for i in range(safe_child_count(acc)):
                ch = safe_child(acc, i)
                if ch:
                    sub = ch.get_editable_text_iface()
                    if sub is not None:
                        et = sub
                        break
        require(et is not None, err_code)
        ok = Atspi.EditableText.set_text_contents(et, new_val)
        require(bool(ok), err_code)

    def _music_action(self, doc_key, fresh_nodes: dict[str, tuple[object, dict]], node_id: str, verb: str, text: str) -> None:
        acc, obj = fresh_nodes[node_id]
        role, aria, name = obj["role"], obj["aria"], obj["name"]
        button = role == "Button" or aria == "button"
        item = role == "MenuItem" or aria == "menuitem" or button

        if verb in ("musicDraft", "musicSend"):
            field_entry = None
            for nid, pair in fresh_nodes.items():
                nobj = pair[1]
                if (nobj["role"] == "Edit" or nobj["aria"] == "textbox") and music_field(nobj["name"]):
                    require(field_entry is None and nobj["enabled"] is True, "INPUT")
                    field_entry = (nid, pair[0], nobj)
            require(field_entry is not None and bool(text) and len(text) <= 4000, "INPUT")
            field_id, field_acc, field_obj = field_entry
            current = read_text_value(field_acc)
            require(current is not None, "INPUT")
            verify_live_node(field_acc, field_obj)

            if verb == "musicDraft":
                require(field_id == node_id and current == "" and not self.input_id, "DRAFT")
                self.input_id = node_id
                self._set_editable_text(acc, text, "INPUT")
                return

            sibling = field_obj["parent"] == obj["parent"]
            if not sibling and field_obj["parent"] in fresh_nodes and obj["parent"]:
                wrapper = fresh_nodes[field_obj["parent"]][1]
                if wrapper["parent"] == obj["parent"]:
                    only_child = sum(1 for _, p in fresh_nodes.values() if p["parent"] == field_obj["parent"]) == 1
                    sibling = (wrapper["role"] == "Group" or wrapper["aria"] == "group") and only_child
            require(
                not self.submitted
                and not self.input_id
                and current == text
                and button
                and bool(field_obj["parent"])
                and sibling
                and equal_any(name, ("Send message", "发送消息", "傳送訊息")),
                "INPUT",
            )
            verify_live_node(acc, obj)
            self.submitted = True
            try:
                require(invoke_accessible(acc), "UNCERTAIN")
            except Exception:
                raise FlowError("UNCERTAIN")
            return

        require(text == "", "INPUT")
        if verb == "musicClose" and music_settings(name) and (role == "Menu" or aria == "menu"):
            require(self.music_toggle is not None and self.settings_doc == doc_key, "MENU")
            toggle_acc, toggle_obj = self.music_toggle
            verify_live_node(toggle_acc, toggle_obj)
            require(invoke_accessible(toggle_acc), "MENU")
            return

        allowed = (verb == "musicExpand" and item and equal_any(name, ("Download", "下载", "下載"))) or (
            verb == "musicPress"
            and (
                (
                    button
                    and (
                        music_settings(name)
                        or song_options(name)
                        or equal_any(
                            name,
                            ("Producer settings", "制作人设置", "製作人設定", "Close", "关闭", "關閉"),
                        )
                    )
                )
                or (item and name == "MP3")
            )
        )
        require(allowed, "CONTROL")
        verify_live_node(acc, obj)
        if music_settings(name):
            self.music_toggle = (acc, obj)
            self.settings_doc = doc_key
        if verb == "musicExpand":
            ok = invoke_accessible(acc, ("expand", "open", "menu")) or invoke_accessible(acc)
            require(ok, "CONTROL")
        else:
            require(invoke_accessible(acc), "CONTROL")

    def cmd_action(self, pid_str: str, win_id: str, doc_id: str, url: str, node_id: str, verb: str, text: str) -> dict:
        require(atspi_ready(), "PERMISSION")
        prior_nodes = self.last_nodes
        prior_doc = self.last_doc_key
        self.last_nodes = {}
        self.last_doc_key = None

        require(node_id in prior_nodes and prior_nodes[node_id][1].get("enabled") is True, "CONTROL")
        require(verb in ("set", "musicDraft", "musicSend") or text == "", "INPUT")

        doc_key, fresh_nodes, _payload, serialized = self._capture(pid_str, win_id, doc_id, url)
        require(prior_doc == doc_key and node_id in fresh_nodes, "CHANGED")

        prior_obj = prior_nodes[node_id][1]
        acc, obj = fresh_nodes[node_id]
        require(
            obj["id"] == prior_obj["id"]
            and obj["parent"] == prior_obj["parent"]
            and obj["role"] == prior_obj["role"]
            and obj["aria"] == prior_obj["aria"]
            and obj["name"] == prior_obj["name"]
            and obj["enabled"] is True,
            "CHANGED",
        )

        scope = route_of(doc_key[3])
        if scope == "music":
            expected_music = self.music_snapshot
            self.music_snapshot = ""
            require(expected_music == serialized, "CHANGED")
            self._music_action(doc_key, fresh_nodes, node_id, verb, text)
            return {"ok": True}

        role, aria, name = obj["role"], obj["aria"], obj["name"]
        is_edit = role == "Edit" or aria == "textbox"
        is_prompt = is_edit and prompt_label(name)
        is_chat = is_edit and chat_label(name)

        if verb == "removeCommand":
            require(
                scope == "project"
                and not self.input_id
                and (role == "Button" or aria == "button")
                and equal_any(
                    name,
                    ("Remove command", "移除指令", "移除命令", "删除命令", "删除指令", "刪除命令", "刪除指令"),
                ),
                "CONTROL",
            )
            found_prompts = 0
            for _nid, (b_acc, b_obj) in fresh_nodes.items():
                b_edit = b_obj["role"] == "Edit" or b_obj["aria"] == "textbox"
                if (
                    (b_edit and chat_label(b_obj["name"]))
                    or equal_any(
                        b_obj["name"],
                        ("Clear prompt", "清空提示词", "清除提示词", "清除提示", "清空提示詞", "清除提示詞"),
                    )
                    or (generate_button(b_obj["name"]) and b_obj["enabled"])
                ):
                    raise FlowError("DRAFT")
                if not (b_edit and prompt_label(b_obj["name"])):
                    continue
                cur = read_text_value(b_acc)
                require(
                    direct_label(b_obj["name"]) and cur is not None and not cur.strip("\r\n\u200b\ufeff"),
                    "DRAFT",
                )
                found_prompts += 1
            require(found_prompts == 1, "CONTROL")
            verify_live_node(acc, obj)
            require(invoke_accessible(acc), "CONTROL")
            return {"ok": True}

        if verb in ("commands", "resetCommands"):
            opening = verb == "commands"
            require(scope == "project" and is_chat and not self.input_id, "CONTROL")
            if opening:
                require(not self.command_input and not self.command_attempted, "CHANGED")
            else:
                require(self.command_doc == doc_key and self.command_input == node_id, "CHANGED")
            prev = read_text_value(acc)
            require(
                prev is not None and (not prev.strip("\r\n\u200b\ufeff") if opening else own_slash(prev)),
                "DRAFT",
            )
            verify_live_node(acc, obj)
            self._set_editable_text(acc, "/" if opening else "", "CONTROL")
            self.command_input = node_id if opening else ""
            self.command_doc = doc_key
            return {"ok": True}

        if verb == "chooseCommand":
            parent_obj = fresh_nodes.get(obj["parent"], (None, None))[1]
            require(
                scope == "project"
                and not self.command_attempted
                and self.command_doc == doc_key
                and self.command_input in fresh_nodes
                and parent_obj is not None
                and equal_any(parent_obj["name"], ("Commands", "指令", "命令"))
                and (role == "ListItem" or aria == "option")
                and equal_any(
                    name,
                    (
                        "/image Generate an image directly",
                        "/video Generate a video directly",
                        "/image 直接生成图片",
                        "/image 直接生成图像",
                        "/image 直接生成一张图片",
                        "/image 直接生成一张图像",
                        "/video 直接生成视频",
                        "/video 直接生成一段视频",
                        "/image 直接生成圖片",
                        "/image 直接生成圖像",
                        "/image 直接生成一張圖片",
                        "/image 直接生成一張圖像",
                        "/video 直接生成影片",
                        "/video 直接生成一段影片",
                    ),
                ),
                "CONTROL",
            )
            box_acc, box_obj = fresh_nodes[self.command_input]
            cur = read_text_value(box_acc)
            require(
                (box_obj["role"] == "Edit" or box_obj["aria"] == "textbox")
                and chat_label(box_obj["name"])
                and cur is not None
                and own_slash(cur),
                "CHANGED",
            )
            verify_live_node(acc, obj)
            self.command_attempted = True
            require(invoke_accessible(acc), "CONTROL")
            return {"ok": True}

        if verb == "set":
            require(
                scope == "project" and is_prompt and not self.input_id and bool(text) and len(text) <= 5000,
                "INPUT",
            )
            prev = read_text_value(acc)
            require(prev is not None and not prev.strip(" \r\n\t\u200b\ufeff"), "INPUT")
            verify_live_node(acc, obj)
            self._set_editable_text(acc, text, "INPUT")
            self.edited_doc = doc_key
            self.input_id = node_id
            self.input_label = name
            self.prompt = text
            return {"ok": True}

        if verb == "menu":
            require(
                scope == "project"
                and bool(name)
                and (role in ("Group", "Pane", "Custom", "ListItem") or aria == "group"),
                "ITEM",
            )
            verify_live_node(acc, obj)
            ok = invoke_accessible(acc, ("showcontextmenu", "context", "show-menu", "menu", "popup"))
            require(ok, "CONTROL")
            return {"ok": True}

        require(verb == "press" and permitted_press(role, aria, name, scope), "CONTROL")
        if create_button(name):
            require(not self.created, "CHANGED")
            self.created = True
        submit = generate_button(name)
        if submit:
            require(
                not self.submitted
                and bool(self.input_id)
                and self.edited_doc == doc_key
                and self.input_id in fresh_nodes,
                "INPUT",
            )
            ed_acc, ed_obj = fresh_nodes[self.input_id]
            ed_val = read_text_value(ed_acc)
            require(
                (ed_obj["role"] == "Edit" or ed_obj["aria"] == "textbox")
                and prompt_label(ed_obj["name"])
                and ed_obj["name"] == self.input_label
                and ed_val == self.prompt,
                "INPUT",
            )
            self.submitted = True
        verify_live_node(acc, obj)
        try:
            require(invoke_accessible(acc), "CONTROL")
        except Exception:
            if submit:
                raise FlowError("UNCERTAIN")
            raise
        return {"ok": True}

    def dispatch(self, line: str) -> dict:
        parts = line.split("\t")
        cmd = parts[0]
        require(len(parts) - 1 <= 7, "INPUT")
        args: list[str] = []
        for field in parts[1:]:
            require(len(field) % 2 == 0 and len(field) <= 48000, "INPUT")
            try:
                raw = bytes.fromhex(field)
            except ValueError:
                raise FlowError("INPUT")
            require(b"\x00" not in raw, "INPUT")
            try:
                decoded = raw.decode("utf-8")
            except UnicodeDecodeError:
                raise FlowError("INPUT")
            require(len(decoded) <= 6000, "INPUT")
            args.append(decoded)

        if cmd == "support" and len(args) == 0:
            return self.cmd_support()
        if cmd == "windows" and len(args) == 0:
            return self.cmd_windows()
        if cmd == "musicFront" and len(args) == 0:
            return self.cmd_music_front()
        if cmd == "openMusic" and len(args) == 0:
            return self.cmd_open_music()
        if cmd == "open" and len(args) == 1:
            return self.cmd_open(args[0])
        if cmd == "exists" and len(args) == 2:
            return self.cmd_exists(args[0], args[1])
        if cmd == "show" and len(args) in (2, 3):
            return self.cmd_show(args[0], args[1], args[2] if len(args) == 3 else "")
        if cmd == "snapshot" and len(args) == 4:
            return self.cmd_snapshot(args[0], args[1], args[2], args[3])
        if cmd == "action" and len(args) == 7:
            return self.cmd_action(*args)
        raise FlowError("INPUT")


def run_self_test() -> dict:
    uid = "01234567-89ab-cdef-0123-456789abcdef"
    music = f"https://www.flowmusic.app/session/{uid}"
    require(
        route_of(music) == "music"
        and route_of(f"{music}?t=true") == "music"
        and route_of(f"{music}/?t=true") == "music"
        and route_of(f"{music}?T=TRUE") == "other"
        and route_of(f"{music}?t=true&x=1") == "other"
        and route_of(f"https://flow.google.com/project/{uid}") == "project"
        and route_of(f"https://flow.google.com/u/1/project/{uid}/") == "project"
        and route_of(f"https://flow.google.com/project/{uid}?t=true") == "other"
        and route_of("https://flow.google.com/") == "home"
        and route_of("https://flow.google.com/u/0/") == "home",
        "PAGE",
    )
    require(
        chat_label("Describe your goal, @ to add media, / for direct prompting")
        and chat_label("描述您的目标，输入 @ 添加媒体，输入 / 直接撰写提示词")
        and chat_label("描述您的目标，输入 @ 添加媒体，输入 / 以直接撰写提示词")
        and not chat_label("描述您的目标，输入 @ 添加媒体，输入 / 直接撰写提示词示例")
        and not prompt_label("描述您的目标，输入 @ 添加媒体，输入 / 直接撰写提示词")
        and chat_label("請說明目標，輸入 @ 可新增媒體，輸入 / 可直接輸入提示詞")
        and not prompt_label("請說明目標，輸入 @ 可新增媒體，輸入 / 可直接輸入提示詞")
        and direct_label("Describe the image")
        and direct_label("Describe the video")
        and direct_label("请描述图片内容")
        and direct_label("请描述视频内容")
        and not direct_label("请描述图片内容示例")
        and direct_label("描述影片")
        and prompt_label("請說明圖片")
        and prompt_label("您想創作什麼？")
        and generate_button("開始生成")
        and create_button("新建專案")
        and own_slash("/\n")
        and not own_slash("/draft"),
        "CONTROL",
    )
    require(
        permitted_press("Button", "", "設定觸發條件", "project")
        and not permitted_press("Button", "", "設定觸發條件", "home")
        and not permitted_press("Button", "", "設定", "project")
        and permitted_press("ComboBox", "", "選取模型系列", "project")
        and not permitted_press("ComboBox", "", "選取模型系列", "home"),
        "CONTROL",
    )
    arch_chrome = BrowserSpec("/usr/bin/google-chrome-stable", "chrome", ("/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome"))
    arch_chromium = BrowserSpec("/usr/bin/chromium", "chrome", ("/usr/bin/chromium", "/usr/lib/chromium/chromium"))
    arch_edge = BrowserSpec("/usr/bin/microsoft-edge-stable", "edge", ("/usr/bin/microsoft-edge-stable", "/opt/microsoft/msedge/msedge"))
    both = [arch_chrome, arch_chromium, arch_edge]
    require(
        classify_browser_app(10, "Google Chrome", both, lambda _p: "/opt/google/chrome/chrome") == arch_chrome
        and classify_browser_app(11, "Google Chrome", both, lambda _p: "/opt/google/chrome/chrome (deleted)") == arch_chrome
        and classify_browser_app(12, "Chromium", both, lambda _p: "/usr/lib/chromium/chromium") == arch_chromium
        and classify_browser_app(13, "Microsoft Edge", both, lambda _p: "/opt/microsoft/msedge/msedge") == arch_edge
        and classify_browser_app(14, "Chromium", both, lambda _p: "/home/user/.local/share/Steam/steamrt64/steamwebhelper") is None
        and classify_browser_app(15, "Chromium", both, lambda _p: "/usr/lib/electron/electron") is None
        and classify_browser_app(16, "Microsoft Edge", both, lambda _p: "/tmp/msedge") is None
        and not ordinary_caption("Flow - InPrivate - Microsoft Edge")
        and not ordinary_caption("Flow - Incognito")
        and ordinary_caption("Google Flow - Google Chrome")
        and internal_browser_url("edge://sidebar/")
        and internal_browser_url("EDGE-UNTRUSTED://copilot/")
        and internal_browser_url("chrome://newtab-footer/")
        and not internal_browser_url("https://example.org/edge://")
        and not internal_browser_url("https://flow.google.com/")
        and "--force-renderer-accessibility" in browser_launch_args(arch_chrome, FLOW_HOME)
        and preferred_dialog_order("KDE") == ("kdialog", "zenity")
        and preferred_dialog_order("GNOME") == ("zenity", "kdialog")
        and resolve_front_windows([{"front": False, "minimized": False}])[0]["front"] is True
        and resolve_front_windows([{"front": False, "minimized": True}])[0]["front"] is False
        and all(
            not r["front"]
            for r in resolve_front_windows(
                [{"front": False, "minimized": False}, {"front": False, "minimized": False}]
            )
        )
        and [
            r["front"]
            for r in resolve_front_windows(
                [{"front": True, "minimized": False}, {"front": False, "minimized": False}]
            )
        ]
        == [True, False]
        and normalize_embedded_text("\ufffc", ["\n"]) == ""
        and normalize_embedded_text("\ufffc", ["Blue boat\n"]) == "Blue boat"
        and normalize_embedded_text("\ufffc\ufffc", ["Line 1\n", "Line 2"]) == "Line 1\nLine 2"
        and normalize_embedded_text("plain", []) == "plain",
        "CONTROL",
    )
    browsers = installed_browsers()
    picker = next((tool for tool in preferred_dialog_order() if shutil.which(tool)), None)
    ready = atspi_ready()
    frame_count = len(list_browser_frames(browsers)) if (ready and browsers) else 0
    return {
        "ok": True,
        "atspi": ready,
        "a11y_enabled": atspi_status_enabled(),
        "browser": browsers[0].kind if browsers else None,
        "edge": any(b.kind == "edge" for b in browsers),
        "browser_running": any_browser_process_running(browsers),
        "atspi_browser_frames": frame_count,
        "picker": picker,
    }


def main() -> int:
    if len(sys.argv) == 2 and sys.argv[1] == "--self-test":
        try:
            print(json.dumps(run_self_test(), ensure_ascii=False), flush=True)
            return 0
        except FlowError as err:
            print(json.dumps({"ok": False, "error": err.code}, ensure_ascii=False), flush=True)
            return 1
        except Exception:
            print(json.dumps({"ok": False, "error": "PAGE"}, ensure_ascii=False), flush=True)
            return 1
    if len(sys.argv) == 2 and sys.argv[1] == "--pick-downloads":
        print(json.dumps(pick_downloads_dialog(), ensure_ascii=False), flush=True)
        return 0
    if len(sys.argv) != 2 or sys.argv[1] != "--stdio":
        return 2

    provider = Provider()
    for raw in sys.stdin:
        if not raw.endswith("\n"):
            return 2
        line = raw.rstrip("\r\n")
        if not line:
            continue
        try:
            reply = provider.dispatch(line)
        except FlowError as err:
            reply = {"error": err.code}
        except Exception:
            reply = {"error": "PAGE"}
        sys.stdout.write(json.dumps(reply, ensure_ascii=False) + "\n")
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
