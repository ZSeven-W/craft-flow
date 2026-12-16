#!/usr/bin/env python3
"""AT-SPI2 bridge for Craft Flow on GNU/Linux (Ubuntu).

Implements the same --stdio hex-tab JSON protocol and --pick-downloads mode
as the Windows UI Automation helper so flow-windows.mjs and flow-music-windows.mjs
can drive Google Chrome on Linux without modifying their state machines.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.parse

try:
    import gi
    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi
    ATSPI_AVAILABLE = True
except Exception:
    Atspi = None
    ATSPI_AVAILABLE = False

PROJECT_RE = re.compile(
    r"^https://flow\.google\.com/(?:u/(?:0|[1-9]\d?)/)?project/"
    r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$"
)
HOME_RE = re.compile(r"^https://flow\.google\.com/(?:u/(?:0|[1-9]\d?)/)?$")
MUSIC_RE = re.compile(
    r"^https://www\.flowmusic\.app/session/"
    r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/?$",
    re.IGNORECASE,
)

CHROME_CANDIDATES = [
    os.environ.get("CRAFT_FLOW_CHROME_PATH", ""),
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
]


class FlowError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def require(cond: bool, code: str = "PAGE") -> None:
    if not cond:
        raise FlowError(code)


def find_chrome() -> str:
    for candidate in CHROME_CANDIDATES:
        if candidate and os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    for name in ("google-chrome", "chromium", "chromium-browser"):
        found = shutil.which(name)
        if found:
            return found
    return ""


def default_downloads_dir() -> str:
    xdg = shutil.which("xdg-user-dir")
    if xdg:
        try:
            out = subprocess.check_output([xdg, "DOWNLOAD"], text=True, timeout=2).strip()
            if out and os.path.isabs(out):
                return out
        except Exception:
            pass
    return os.path.join(os.path.expanduser("~"), "Downloads")


def pick_downloads_dialog() -> dict:
    zenity = shutil.which("zenity")
    if zenity:
        proc = subprocess.run(
            [
                zenity,
                "--file-selection",
                "--directory",
                "--title=Craft Flow · Choose Chrome downloads folder",
            ],
            capture_output=True,
            text=True,
            timeout=120,
        )
        if proc.returncode == 0:
            chosen = proc.stdout.strip()
            if chosen:
                return {"directory": chosen}
        return {"cancelled": True}

    kdialog = shutil.which("kdialog")
    if kdialog:
        proc = subprocess.run(
            [
                kdialog,
                "--getexistingdirectory",
                default_downloads_dir(),
                "--title",
                "Craft Flow · Choose Chrome downloads folder",
            ],
            capture_output=True,
            text=True,
            timeout=120,
        )
        if proc.returncode == 0:
            chosen = proc.stdout.strip()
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


def is_chrome_app(app) -> bool:
    name = safe_name(app).lower()
    return "chrome" in name or "chromium" in name


def doc_url(doc_acc) -> str:
    try:
        doc = doc_acc.get_document_iface()
        if doc:
            u = doc.get_attribute_value("DocURL")
            if u:
                return str(u)
    except Exception:
        pass
    attrs = safe_attrs(doc_acc)
    return str(attrs.get("DocURL") or attrs.get("url") or "")


def window_id(frame, idx: int) -> str:
    try:
        comp = frame.get_component_iface()
        if comp:
            ext = comp.get_extents(Atspi.CoordType.SCREEN)
            return f"w-{idx}-{ext.width}x{ext.height}"
    except Exception:
        pass
    return f"w-{idx}"


def accessible_id(acc, path_tokens: tuple[int, ...]) -> str:
    attrs = safe_attrs(acc)
    dom_id = attrs.get("id")
    if dom_id and re.match(r"^[A-Za-z0-9_.:-]{1,64}$", dom_id):
        return f"dom-{dom_id}"
    return "n-" + ".".join(str(x) for x in path_tokens)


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
        Atspi.Role.LIST_ITEM: "ListItem",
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


def read_text_value(acc) -> str | None:
    try:
        ti = acc.get_text_iface()
        if ti:
            count = ti.get_character_count()
            if 0 <= count <= 10000:
                return ti.get_text(0, count)
    except Exception:
        pass
    return None


def find_document(frame, max_nodes: int = 300):
    queue: list[tuple[object, int]] = [(frame, 0)]
    seen = 0
    while queue and seen < max_nodes:
        node, depth = queue.pop(0)
        seen += 1
        try:
            role = node.get_role()
        except Exception:
            continue
        if role in (Atspi.Role.DOCUMENT_WEB, Atspi.Role.DOCUMENT_FRAME):
            u = doc_url(node)
            if route_of(u) != "other":
                return node, u
        if depth < 14:
            for i in range(safe_child_count(node)):
                ch = safe_child(node, i)
                if ch:
                    queue.append((ch, depth + 1))
    return None, ""


def list_chrome_frames():
    desktop = Atspi.get_desktop(0)
    frames = []
    for i in range(safe_child_count(desktop)):
        app = safe_child(desktop, i)
        if not app or not is_chrome_app(app):
            continue
        try:
            pid = app.get_process_id()
        except Exception:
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
            front = bool(st and st.contains(Atspi.StateType.ACTIVE))
            minimized = bool(st and st.contains(Atspi.StateType.ICONIFIED))
            frames.append((pid, f"f-{j}", win, front, minimized))
    # Sort active window first
    frames.sort(key=lambda item: (not item[3], item[4]))
    return frames


def prompt_label(name: str) -> bool:
    return name in (
        "What do you want to create?",
        "你想创作什么？",
        "你想创作什么?",
        "您想创作什么？",
        "您想创作什么?",
        "你希望创作什么？",
        "您希望创作什么？",
    ) or name.endswith(("image", "video", "图片", "视频"))


def chat_label(name: str) -> bool:
    return bool(re.match(r"^(?:Chat|聊天|对话|Message|消息)", name, re.IGNORECASE))


def music_field(name: str) -> bool:
    return bool(re.match(r"^(?:Chat message|聊天消息|聊天訊息)$", name, re.IGNORECASE))


class Provider:
    def __init__(self):
        self.last_nodes: dict[str, tuple[object, dict]] = {}
        self.last_doc_key: tuple[int, str, str] | None = None

    def cmd_support(self) -> dict:
        chrome = find_chrome()
        if not ATSPI_AVAILABLE:
            return {"mac": "permission", "downloads": default_downloads_dir()}
        if not chrome:
            return {"mac": "chrome", "downloads": default_downloads_dir()}
        return {"mac": "ready", "downloads": default_downloads_dir()}

    def cmd_windows(self) -> dict:
        require(ATSPI_AVAILABLE, "PERMISSION")
        rows = []
        incomplete = False
        visited = 0
        for pid, win_id, win, front, minimized in list_chrome_frames():
            visited += 1
            if visited > 32:
                incomplete = True
                break
            doc, url = find_document(win)
            if not doc or route_of(url) == "music":
                continue
            rows.append(
                {
                    "pid": pid,
                    "window": win_id,
                    "doc": "doc-0",
                    "url": url,
                    "front": front,
                    "minimized": minimized,
                }
            )
        return {"windows": rows, **({"incomplete": True} if incomplete else {})}

    def cmd_music_front(self) -> dict:
        require(ATSPI_AVAILABLE, "PERMISSION")
        for pid, win_id, win, front, minimized in list_chrome_frames():
            if not front or minimized:
                continue
            doc, url = find_document(win)
            if doc and route_of(url) == "music":
                return {"pid": pid, "window": win_id, "doc": "doc-0", "url": url}
        raise FlowError("CONNECT")

    def cmd_open(self, url: str) -> dict:
        require(ATSPI_AVAILABLE, "PERMISSION")
        require(route_of(url) != "other", "CHANGED")
        chrome = find_chrome()
        require(bool(chrome), "WINDOW")
        before = {(p, w) for p, w, _, _, _ in list_chrome_frames()}
        subprocess.Popen(
            [chrome, "--force-renderer-accessibility", url],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        deadline = time.monotonic() + 8.0
        while time.monotonic() < deadline:
            time.sleep(0.25)
            frames = list_chrome_frames()
            for pid, win_id, win, front, minimized in frames:
                if (pid, win_id) not in before and not minimized:
                    return {"target": {"pid": pid, "window": win_id}}
            for pid, win_id, win, front, minimized in frames:
                if front and not minimized:
                    return {"target": {"pid": pid, "window": win_id}}
        raise FlowError("WINDOW")

    def _find_frame(self, pid_str: str, win_id: str):
        try:
            pid = int(pid_str)
        except ValueError:
            raise FlowError("WINDOW")
        for p, wid, win, front, minimized in list_chrome_frames():
            if p == pid and wid == win_id:
                return p, wid, win, front, minimized
        return None

    def cmd_exists(self, pid_str: str, win_id: str) -> dict:
        require(ATSPI_AVAILABLE, "PERMISSION")
        return {"exists": self._find_frame(pid_str, win_id) is not None}

    def cmd_show(self, pid_str: str, win_id: str) -> dict:
        require(ATSPI_AVAILABLE, "PERMISSION")
        found = self._find_frame(pid_str, win_id)
        require(found is not None, "WINDOW")
        _, _, win, front, _ = found
        if front:
            return {"shown": True}
        shown = False
        try:
            comp = win.get_component_iface()
            if comp:
                shown = bool(comp.grab_focus())
        except Exception:
            shown = False
        return {"shown": shown}

    def _bind_doc(self, pid_str: str, win_id: str, doc_id: str, url: str):
        found = self._find_frame(pid_str, win_id)
        require(found is not None, "CLOSED")
        pid, wid, win, _, minimized = found
        require(not minimized, "WINDOW")
        doc, current_url = find_document(win)
        require(doc is not None and current_url == url and route_of(url) != "other", "CHANGED")
        return pid, wid, win, doc, current_url

    def _capture(self, pid_str: str, win_id: str, doc_id: str, url: str):
        pid, wid, _, doc, current_url = self._bind_doc(pid_str, win_id, doc_id, url)
        music = route_of(current_url) == "music"
        nodes_list = []
        nodes_map = {}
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

                if music:
                    if (role == "Edit" or aria == "textbox") and not music_field(name):
                        continue
                    if aria == "searchbox":
                        continue
                elif role == "Edit" or aria in ("textbox", "searchbox"):
                    if route_of(current_url) != "project":
                        continue
                    if not (prompt_label(name) or chat_label(name)):
                        continue

                budget[0] -= 1
                tokens = path_tokens + (idx,)
                nid = accessible_id(child, tokens)
                if nid in nodes_map:
                    nid = "n-" + ".".join(str(x) for x in tokens)

                obj = {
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
                if choice or role == "Button" or aria == "button":
                    if st:
                        if choice:
                            obj["selected"] = bool(
                                st.contains(Atspi.StateType.CHECKED)
                                or st.contains(Atspi.StateType.SELECTED)
                            )
                        elif st.contains(Atspi.StateType.PRESSED):
                            obj["selected"] = True

                if music:
                    if st and st.contains(Atspi.StateType.EXPANDABLE):
                        obj["expanded"] = bool(st.contains(Atspi.StateType.EXPANDED))
                    if (role == "Edit" or aria == "textbox") and music_field(name):
                        val = read_text_value(child)
                        if val is not None:
                            obj["value"] = val
                    dom_id = attrs.get("id", "")
                    if dom_id.startswith("song-"):
                        obj["automationId"] = dom_id
                else:
                    if role == "Edit" and prompt_label(name):
                        val = read_text_value(child)
                        if val is not None:
                            obj["value"] = val
                    elif role == "Edit" and chat_label(name):
                        val = read_text_value(child)
                        if val is not None:
                            obj["empty"] = not bool(val.strip("\r\n\u200b\ufeff"))
                            obj["slash"] = val == "/"

                nodes_list.append(obj)
                nodes_map[nid] = (child, obj)

                leaf_roles = ("Text", "Image", "Button", "RadioButton", "CheckBox", "MenuItem", "Hyperlink", "ComboBox", "Edit")
                if role not in leaf_roles:
                    walk(child, nid, depth + 1, tokens)

        walk(doc, "", 0, ())
        doc_title = safe_name(doc)
        payload = {"nodes": nodes_list}
        if route_of(current_url) == "project" and doc_title.startswith("Google Flow - "):
            payload["documentTitle"] = doc_title[:180]
        self.last_nodes = nodes_map
        self.last_doc_key = (pid, wid, current_url)
        return payload

    def cmd_snapshot(self, pid_str: str, win_id: str, doc_id: str, url: str) -> dict:
        require(ATSPI_AVAILABLE, "PERMISSION")
        return self._capture(pid_str, win_id, doc_id, url)

    def cmd_action(self, pid_str: str, win_id: str, doc_id: str, url: str, node_id: str, verb: str, text: str) -> dict:
        require(ATSPI_AVAILABLE, "PERMISSION")
        self._capture(pid_str, win_id, doc_id, url)
        require(node_id in self.last_nodes, "CHANGED")
        acc, obj = self.last_nodes[node_id]
        require(obj.get("enabled") is True, "CHANGED")

        if verb in ("set", "musicDraft", "commands", "resetCommands"):
            et = acc.get_editable_text_iface()
            require(et is not None, "INPUT" if verb in ("set", "musicDraft") else "CONTROL")
            new_val = "/" if verb == "commands" else ("" if verb == "resetCommands" else text)
            ok = et.set_text_contents(new_val)
            require(bool(ok), "INPUT" if verb in ("set", "musicDraft") else "CONTROL")
            return {"ok": True}

        if verb in ("press", "musicPress", "musicExpand", "musicSend", "musicClose", "chooseCommand", "removeCommand"):
            ai = acc.get_action_iface()
            if ai and ai.get_n_actions() > 0:
                if ai.do_action(0):
                    return {"ok": True}
            raise FlowError("CONTROL")

        if verb == "menu":
            ai = acc.get_action_iface()
            if ai:
                for i in range(ai.get_n_actions()):
                    aname = (ai.get_action_name(i) or "").lower()
                    if any(k in aname for k in ("menu", "context", "popup")):
                        if ai.do_action(i):
                            return {"ok": True}
            raise FlowError("CONTROL")

        raise FlowError("INPUT")

    def dispatch(self, line: str) -> dict:
        parts = line.split("\t")
        cmd = parts[0]
        args = [bytes.fromhex(p).decode("utf-8") for p in parts[1:]]
        if cmd == "support" and len(args) == 0:
            return self.cmd_support()
        if cmd == "windows" and len(args) == 0:
            return self.cmd_windows()
        if cmd == "musicFront" and len(args) == 0:
            return self.cmd_music_front()
        if cmd == "open" and len(args) == 1:
            return self.cmd_open(args[0])
        if cmd == "exists" and len(args) == 2:
            return self.cmd_exists(args[0], args[1])
        if cmd == "show" and len(args) in (2, 3):
            return self.cmd_show(args[0], args[1])
        if cmd == "snapshot" and len(args) == 4:
            return self.cmd_snapshot(args[0], args[1], args[2], args[3])
        if cmd == "action" and len(args) == 7:
            return self.cmd_action(*args)
        raise FlowError("INPUT")


def main() -> int:
    if len(sys.argv) == 2 and sys.argv[1] == "--pick-downloads":
        print(json.dumps(pick_downloads_dialog(), ensure_ascii=False), flush=True)
        return 0
    if len(sys.argv) != 2 or sys.argv[1] != "--stdio":
        return 2

    provider = Provider()
    for raw in sys.stdin:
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
