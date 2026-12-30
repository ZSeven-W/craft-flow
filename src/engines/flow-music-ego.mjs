// Direct Flow Music driver for Ego-lite on macOS using `ego-browser nodejs`
// (stdin), page.cdp() Accessibility.getFullAXTree + trusted CDP input, and
// page.waitForEvent("download") -> dl.saveAs(outputPath).
// Shares the exact musicSession() state machine from flow-music-mac.mjs and
// stays strictly scoped to the dedicated "Craft Flow" TaskSpace.
import { execFile } from "node:child_process";
import { musicDownloadName } from "./flow-download.mjs";
import { findEgoBrowser } from "./flow-ego-driver.mjs";
import { musicDriver, musicSession } from "./flow-music-mac.mjs";
import { buildMinimalScriptEnv } from "./runtime-env.mjs";

export const FLOW_MUSIC_STUDIO = "https://www.flowmusic.app/session";
const DEFAULT_SPACE_NAME = "Craft Flow";
const JSON_PREFIX = "__CF_JSON__:";

function parseEgoOutput(stdout) {
  const lines = String(stdout || "").trim().split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line.startsWith(JSON_PREFIX)) {
      return JSON.parse(line.slice(JSON_PREFIX.length));
    }
  }
  throw new Error("ego-browser returned no structured result");
}

export function defaultRunEgoMusicScript(
  script,
  signal,
  { timeoutMs = 45_000, egoBin = findEgoBrowser() } = {}
) {
  if (!egoBin) {
    throw Object.assign(
      new Error("未找到 ego-browser。请先安装 Ego-lite 并配置 ego-browser，或在 Google Flow 面板切换回 Chrome。"),
      { macCode: "CONNECT", code: "CONNECT", beforeSend: true, preflight: true, detailed: true }
    );
  }
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = execFile(
      egoBin,
      ["nodejs"],
      {
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        signal,
        env: buildMinimalScriptEnv(),
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(error);
          return;
        }
        try {
          // ego-browser nodejs can emit console.log on stdout or stderr, and
          // appends a space-status summary line at the end.
          resolve(parseEgoOutput(`${stdout || ""}\n${stderr || ""}`));
        } catch (parseErr) {
          reject(parseErr);
        }
      }
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(script);
  });
}

// Fully self-contained so it can be serialized via .toString() into an
// ego-browser nodejs script even after esbuild bundling into dist/server.cjs.
export async function runEgoMusicSession(q, env) {
  const {
    listTaskSpaces,
    useTaskSpace,
    claimTaskSpace,
    musicSession: runSession,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = Date.now,
  } = env;

  const spaceName = q?.spaceName || "Craft Flow";
  const MUSIC_SESSION_RE = /^https:\/\/www\.flowmusic\.app\/session\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/?(?:\?t=true)?$/i;
  const MUSIC_DIRTY_QUERY_RE = /^https:\/\/www\.flowmusic\.app\/session\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/?\?.+$/i;
  const MUSIC_HOST = "https://www.flowmusic.app/";
  const PROFILE_LABEL_RE = /^(?:Profile|个人资料|個人資料)$/i;
  const SEND_LABEL_RE = /^(?:Send message|发送消息|傳送訊息)$/i;
  const SETTINGS_LABEL_RE = /^(?:Settings menu|设置菜单|設定選單)$/i;
  const PRODUCER_LABEL_RE = /^(?:Producer settings|制作人设置|製作人設定)$/i;
  const CLOSE_LABEL_RE = /^(?:Close|关闭|關閉)$/i;

  function isValidMusicUrl(url) {
    return typeof url === "string" && MUSIC_SESSION_RE.test(url) && (!url.includes("?") || url.endsWith("?t=true"));
  }

  function matchesMusicFilename(title, name) {
    if (typeof title !== "string" || typeof name !== "string" || !name.endsWith(".mp3")) return false;
    const expected = title.normalize("NFC");
    const stem = name.slice(0, -4).normalize("NFC");
    return stem === expected || (stem.startsWith(expected) && /^ \([1-9]\d{0,5}\)$/.test(stem.slice(expected.length)));
  }

  function reject(code) {
    throw Object.assign(new Error(code), { code, preflight: code !== "UNCERTAIN" });
  }

  function rejectBeforeSend(code) {
    throw Object.assign(new Error(code), { code, preflight: true, beforeSendPreflight: true });
  }

  function rejectDetailed(code, message) {
    throw Object.assign(new Error(message), { code, preflight: true, detailed: true });
  }

  function hasFlowMusicInOtherSpaces(spaces) {
    for (const s of spaces || []) {
      if (!s || s.name === spaceName) continue;
      if (Array.isArray(s.recentTabTitles) && s.recentTabTitles.some((t) => /flow music/i.test(String(t || "")))) {
        return true;
      }
    }
    return false;
  }

  function axProp(node, name) {
    if (!Array.isArray(node?.properties)) return undefined;
    const entry = node.properties.find((p) => p && p.name === name);
    return entry?.value?.value;
  }

  function mapCdpRole(axNode, expanded) {
    const raw = String(axNode?.role?.value || "");
    switch (raw) {
      case "RootWebArea":
        return "AXWebArea";
      case "StaticText":
        return "AXStaticText";
      case "InlineTextBox":
      case "Iframe":
      case "IframePresentational":
        return null;
      case "button":
        return typeof expanded === "boolean" ? "AXPopUpButton" : "AXButton";
      case "combobox":
        return typeof expanded === "boolean" ? "AXPopUpButton" : "AXComboBox";
      case "link":
        return "AXLink";
      case "textbox":
      case "textarea": {
        const inputType = String(axProp(axNode, "inputType") || "").toLowerCase();
        if (inputType === "password") return "AXPassword";
        return "AXTextArea";
      }
      case "password":
        return "AXPassword";
      case "searchbox":
        return "AXTextField";
      case "menu":
        return "AXMenu";
      case "menuitem":
      case "menuitemradio":
      case "menuitemcheckbox":
        return "AXMenuItem";
      case "dialog":
        return "AXDialog";
      case "alertdialog":
        return "AXAlert";
      case "alert":
        return "AXAlert";
      case "progressbar":
        return "AXProgressIndicator";
      case "image":
      case "img":
        return "AXImage";
      case "toolbar":
        return "AXToolbar";
      case "checkbox":
        return "AXCheckBox";
      default:
        return "AXGroup";
    }
  }

  function sanitizeMusicLinkUrl(rawUrl, name) {
    const href = String(rawUrl || "");
    if (!href.startsWith(MUSIC_HOST) || href.length > 100 || href.includes("?") || href.includes("#")) return "";
    const rest = href.slice(MUSIC_HOST.length);
    if (rest.startsWith("song/") || PROFILE_LABEL_RE.test(name)) return href;
    return "";
  }

  function buildMusicAxTree(axNodes, docId, docUrl, songDomIds, announcerDomIds) {
    if (!Array.isArray(axNodes) || !axNodes.length) reject("PAGE");
    const byId = new Map();
    for (const n of axNodes) {
      if (n && typeof n.nodeId === "string") byId.set(n.nodeId, n);
    }
    const rootAx = axNodes.find((n) => n?.role?.value === "RootWebArea") || axNodes[0];
    if (!rootAx) reject("PAGE");

    const doc = {
      id: docId,
      url: docUrl,
      depth: 0,
      children: [],
      AXRole: "AXWebArea",
      AXBusy: axProp(rootAx, "busy") === true,
      AXElementBusy: axProp(rootAx, "busy") === true,
    };
    const index = new Map();
    const visited = new Set();
    if (typeof rootAx.nodeId === "string") visited.add(rootAx.nodeId);
    let count = 0;

    function allocateId(axNode) {
      const base = Number.isInteger(axNode.backendDOMNodeId) && axNode.backendDOMNodeId > 0
        ? "dom-" + axNode.backendDOMNodeId
        : "ax-" + axNode.nodeId;
      if (!index.has(base)) return base;
      let suffix = 1;
      while (index.has(base + "-" + suffix)) suffix++;
      return base + "-" + suffix;
    }

    function visit(axId, parent, depth) {
      if (visited.has(axId)) return;
      const axNode = byId.get(axId);
      if (!axNode) return;
      visited.add(axId);
      if (depth > 54) reject("PAGE");

      const backendId = Number.isInteger(axNode.backendDOMNodeId) && axNode.backendDOMNodeId > 0
        ? axNode.backendDOMNodeId
        : null;
      const domId = backendId ? songDomIds.get(backendId) : undefined;
      const isAnnouncer = Boolean(backendId && announcerDomIds.has(backendId));
      const expanded = axProp(axNode, "expanded");
      const mapped = mapCdpRole(axNode, expanded);

      if (mapped === null || mapped === "AXPassword") return;
      if (mapped === "AXWebArea" && axNode !== rootAx) return;

      const childIds = Array.isArray(axNode.childIds) ? axNode.childIds : [];
      if (axNode.ignored === true && !domId) {
        for (const cid of childIds) visit(cid, parent, depth);
        return;
      }

      if (++count > 2400) reject("PAGE");
      const id = allocateId(axNode);
      const name = String(axNode.name?.value ?? "").trim();
      const description = String(axNode.description?.value ?? "").trim();
      const rawValue = axNode.value?.value;
      const url = mapped === "AXLink" ? sanitizeMusicLinkUrl(axProp(axNode, "url"), name) : "";
      const busy = axProp(axNode, "busy") === true;
      const modal = axProp(axNode, "modal") === true;

      const item = {
        id,
        parent: parent === doc ? "" : parent.id,
        depth,
        children: [],
        backendDOMNodeId: backendId,
        AXRole: mapped,
        name,
        AXDescription: description || undefined,
        AXEnabled: axProp(axNode, "disabled") !== true,
        AXExpanded: typeof expanded === "boolean" ? expanded : undefined,
        AXDOMIdentifier: domId,
        AXModal: modal || undefined,
        AXBusy: busy || undefined,
        AXElementBusy: busy || undefined,
        AXValue: mapped === "AXStaticText" ? name : mapped === "AXTextArea" ? String(rawValue ?? "") : undefined,
        url,
        _announcer: isAnnouncer,
      };

      parent.children.push(item);
      index.set(id, item);

      const stopDescend =
        mapped === "AXStaticText" ||
        mapped === "AXImage" ||
        mapped === "AXLink" ||
        mapped === "AXTextArea" ||
        mapped === "AXTextField" ||
        mapped === "AXToolbar" ||
        ((mapped === "AXButton" || mapped === "AXPopUpButton") &&
          !(name.startsWith("Play ") || name.startsWith("Pause ")));

      if (!stopDescend) {
        for (const cid of childIds) visit(cid, item, depth + 1);
      }
    }

    for (const cid of Array.isArray(rootAx.childIds) ? rootAx.childIds : []) {
      visit(cid, doc, 1);
    }

    for (const item of index.values()) {
      if (
        item.AXRole === "AXAlert" &&
        (item._announcer || (item.name === "" && !item.AXValue && !item.children.length))
      ) {
        item.AXRole = "AXStaticText";
      }
      delete item._announcer;
    }

    return { doc, index };
  }

  function cdpTimeout(ms) {
    return { timeout: Math.max(50, Math.floor(ms)) };
  }

  async function sendCdpEscapeFor(targetPage) {
    await targetPage.cdp(
      "Input.dispatchKeyEvent",
      { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
      cdpTimeout(5_000)
    );
    await targetPage.cdp(
      "Input.dispatchKeyEvent",
      { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
      cdpTimeout(5_000)
    );
  }

  async function collectDomIdsBySelector(page, rootId, selector, limit, timeoutMs, remainingMs, attrFilter) {
    const budget = (cap) => {
      const lim = cap || timeoutMs;
      return typeof remainingMs === "function" ? Math.min(lim, remainingMs()) : lim;
    };
    const res = await page.cdp(
      "DOM.querySelectorAll",
      { nodeId: rootId, selector },
      cdpTimeout(budget(timeoutMs))
    );
    const nodeIds = Array.isArray(res?.nodeIds) ? (limit < 0 ? res.nodeIds.slice(limit) : res.nodeIds.slice(0, limit)) : [];
    const found = [];
    for (const nodeId of new Set(nodeIds)) {
      const desc = await page.cdp(
        "DOM.describeNode",
        { nodeId, depth: 0 },
        cdpTimeout(budget(Math.min(3_000, timeoutMs)))
      ).catch(err => {
        // The announcer lookup has its own bounded retry. Keep a stale song
        // node local to that card, without dropping the other song markers.
        if (err?.beforeSendPreflight || selector === "#__next-route-announcer__") throw err;
        return null;
      });
      const node = desc?.node;
      const backendId = node?.backendNodeId;
      if (!Number.isInteger(backendId) || backendId <= 0 || !Array.isArray(node?.attributes)) continue;
      for (let i = 0; i + 1 < node.attributes.length; i += 2) {
        if (node.attributes[i] !== "id") continue;
        const val = String(node.attributes[i + 1] || "");
        if (attrFilter(val)) found.push([backendId, val]);
        break;
      }
    }
    return found;
  }

  async function collectMusicDomMarkers(page, timeoutMs, includeSongs, remainingMs) {
    const songDomIds = new Map();
    const announcerDomIds = new Set();
    const budget = (cap) => {
      const limit = cap || timeoutMs;
      return typeof remainingMs === "function" ? Math.min(limit, remainingMs()) : limit;
    };
    let rootId = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const docRes = await page.cdp("DOM.getDocument", { depth: 0 }, cdpTimeout(budget(timeoutMs)));
        rootId = docRes?.root?.nodeId || null;
        if (rootId) break;
      } catch (err) {
        if (err?.beforeSendPreflight) throw err;
        if (attempt === 0) await sleep(50);
      }
    }
    if (!rootId) return { songDomIds, announcerDomIds };

    // Isolate #__next-route-announcer__ discovery (with 1 retry) so a failure in
    // [id^="song-"] can never leave the route announcer exposed as an AXAlert.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const hits = await collectDomIdsBySelector(
          page,
          rootId,
          "#__next-route-announcer__",
          10,
          timeoutMs,
          remainingMs,
          (val) => val === "__next-route-announcer__"
        );
        for (const [backendId] of hits) announcerDomIds.add(backendId);
        break;
      } catch (err) {
        if (err?.beforeSendPreflight) throw err;
        if (attempt === 0) await sleep(50);
      }
    }

    if (includeSongs) {
      try {
        const hits = await collectDomIdsBySelector(
          page,
          rootId,
          '[id^="song-"]',
          -200,
          timeoutMs,
          remainingMs,
          (val) => val.startsWith("song-")
        );
        for (const [backendId, val] of hits) songDomIds.set(backendId, val);
      } catch (err) {
        if (err?.beforeSendPreflight) throw err;
      }
    }

    return { songDomIds, announcerDomIds };
  }

  // Resolve the exact AX-selected input rather than guessing which textarea
  // belongs to the sender. Hit-test again after hover without scrolling.
  async function resolveClickPoint(page, node, url, expected, input, budget = () => 5000) {
    const objects = [];
    const stepTimeout = () => cdpTimeout(Math.min(5000, budget()));
    async function resolve(element) {
      const backendNodeId = element?.backendDOMNodeId;
      if (!Number.isInteger(backendNodeId)) reject("CHANGED");
      const resolved = await page.cdp("DOM.resolveNode", { backendNodeId }, stepTimeout());
      const objectId = resolved?.object?.objectId;
      if (!objectId) reject("CHANGED");
      objects.push(objectId);
      return objectId;
    }
    try {
      const objectId = await resolve(node);
      const args = [{value: url}, {value: expected || null}];
      if (input) args.push({objectId: await resolve(input)}, {value: q.prompt});
      const reply = await page.cdp(
        "Runtime.callFunctionOn",
        {
          objectId, arguments: args,
          functionDeclaration: `function(url, expected, input, prompt) {
            if (location.href !== url || !this.isConnected || this.disabled ||
                this.getAttribute("aria-disabled") === "true") return null;
            if (input) {
              const text = input.isContentEditable ? input.textContent : input.value;
              if (!input.isConnected || input.disabled || input.readOnly || text !== prompt)
                return { mismatch: "INPUT" };
            }
            if (!expected) this.scrollIntoView({ block: "center", inline: "center" });
            const r = this.getBoundingClientRect();
            if (!r || r.width <= 0 || r.height <= 0) return null;
            const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
            if (expected && (x !== expected.x || y !== expected.y)) return null;
            const target = document.elementFromPoint(x, y);
            if (!target || !this.contains(target)) return null;
            return {x, y};
          }`,
          returnByValue: true,
        },
        stepTimeout()
      );
      const val = reply?.result?.value;
      if (val?.mismatch === "INPUT") reject("INPUT");
      if (!Number.isFinite(val?.x) || !Number.isFinite(val?.y) ||
          (expected && (expected.x !== val.x || expected.y !== val.y))) reject("CHANGED");
      return val;
    } finally {
      // Do not wait on remote cleanup between the final hit test and click.
      for (const objectId of objects) {
        page.cdp("Runtime.releaseObject", { objectId }, cdpTimeout(2000)).catch(() => {});
      }
    }
  }

  async function setTextareaDraft(page, backendNodeId, text, url) {
    const resolved = await page.cdp("DOM.resolveNode", { backendNodeId }, cdpTimeout(5_000));
    const objectId = resolved?.object?.objectId;
    if (!objectId) return false;
    try {
      const reply = await page.cdp(
        "Runtime.callFunctionOn",
        {
          objectId,
          arguments: [{ value: text }, { value: url }],
          functionDeclaration: `function(nextValue, url) {
            const el = this;
            if (location.href !== url || !el || !el.isConnected || el.disabled || el.readOnly) return false;
            const tag = (el.tagName || "").toUpperCase();
            if (tag === "TEXTAREA" || tag === "INPUT") {
              if (String(el.value || "") !== "") return false;
              el.focus?.();
              const proto = tag === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
              const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
              if (setter) setter.call(el, nextValue);
              else el.value = nextValue;
              el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: nextValue }));
              el.dispatchEvent(new Event("change", { bubbles: true }));
              return el.value === nextValue;
            }
            if (el.isContentEditable) {
              if (String(el.textContent || "").trim() !== "") return false;
              el.focus?.();
              el.textContent = nextValue;
              el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: nextValue }));
              return String(el.textContent || "") === nextValue;
            }
            return false;
          }`,
          returnByValue: true,
        },
        cdpTimeout(8_000)
      );
      return reply?.result?.value === true;
    } finally {
      await page.cdp("Runtime.releaseObject", { objectId }, cdpTimeout(2_000)).catch(() => {});
    }
  }

  let attempted = false;
  let armed = false;
  let dlPromise = null;
  let downloadClicked = false;
  let downloadFailed = false;
  let cleanupPanel = null;

  try {
    const spaces = await listTaskSpaces();
    const selected = spaces.filter((s) => s && s.name === spaceName);
    if (selected.length > 1) reject("CHANGED");
    const entry = selected[0];
    if (!entry) {
      if (q.ref) reject("CHANGED");
      if (hasFlowMusicInOtherSpaces(spaces)) {
        rejectDetailed(
          "CONNECT",
          "在 Ego-lite 其他工作区发现 Flow Music 标签页。为保护隐私，插件只操作 Craft Flow 工作区。请点「打开 Flow Music ↗」在 Craft Flow 工作区打开对话，再重新连接。"
        );
      }
      rejectDetailed(
        "CONNECT",
        "未在 Ego-lite 的 Craft Flow 工作区找到 Flow Music 对话。请点「打开 Flow Music ↗」进入工作室并打开对话，再重新连接。"
      );
    }
    if (entry.ownership === "agentDelegatedToUser") {
      rejectDetailed(
        "CONNECT",
        "Ego-lite 的 Craft Flow 工作区正由你手动操作。请先完成页面操作并交回工作区，再重新连接。"
      );
    }

    const task = entry.ownership === "user"
      ? await claimTaskSpace(entry.name || entry.id)
      : await useTaskSpace(entry.name || entry.id);
    const spaceId = Number.isInteger(entry.id)
      ? entry.id
      : Number.isInteger(task?.spaceId)
        ? task.spaceId
        : Number.isInteger(task?.id)
          ? task.id
          : null;
    if (!Number.isSafeInteger(spaceId) || spaceId < 0 ||
        (task?.spaceId != null && task.spaceId !== spaceId)) reject("CHANGED");
    const refPid = spaceId + 1;
    const refWindow = "ego-lite-" + spaceId;

    const tabs = await task.tabs();
    let tab;
    if (q.ref) {
      if (q.ref.window !== refWindow || q.ref.pid !== refPid) reject("CHANGED");
      tab = tabs.find((t) => (t.targetId || t.label) === q.ref.doc);
      if (!tab || tab.url !== q.ref.url || !isValidMusicUrl(tab.url)) reject("CHANGED");
    } else {
      const matches = tabs.filter((t) => isValidMusicUrl(t.url));
      if (matches.length === 0) {
        const hasDirtyQuery = tabs.some((t) => MUSIC_DIRTY_QUERY_RE.test(String(t.url || "")) && !String(t.url || "").endsWith("?t=true"));
        if (hasDirtyQuery) {
          rejectDetailed(
            "CONNECT",
            "检测到 Flow Music 标签页带有额外链接参数（如 ?gclid=...）。请删除地址栏 ? 及之后的参数后按回车，或点「打开 Flow Music ↗」打开干净会话，再重新连接。"
          );
        }
        if (hasFlowMusicInOtherSpaces(spaces)) {
          rejectDetailed(
            "CONNECT",
            "在 Ego-lite 其他工作区发现 Flow Music 标签页。为保护隐私，插件只操作 Craft Flow 工作区。请点「打开 Flow Music ↗」在 Craft Flow 工作区打开对话，再重新连接。"
          );
        }
        rejectDetailed(
          "CONNECT",
          "未在 Ego-lite 的 Craft Flow 工作区找到 Flow Music 对话。请点「打开 Flow Music ↗」进入工作室并打开对话，再重新连接。"
        );
      }
      if (matches.length > 1) {
        const active = matches.filter((t) => t.active);
        if (active.length !== 1) {
          rejectDetailed(
            "CONNECT",
            "在 Ego-lite 的 Craft Flow 工作区检测到多个 Flow Music 对话标签页。请选中目标对话标签页或只保留一个，再重新连接。"
          );
        }
        tab = active[0];
      } else {
        tab = matches[0];
      }
    }

    const docId = tab.targetId || tab.label;
    if (!docId) reject(q.ref ? "CHANGED" : "CONNECT");
    const page = tab.page || (tab.label ? task.page(tab.label) : null);
    if (!page) reject(q.ref ? "CHANGED" : "CONNECT");

    const ref = { pid: refPid, window: refWindow, doc: docId, url: tab.url };
    let doc = null;
    let index = new Map();

    async function refresh(opts) {
      const timeoutMs = opts?.timeoutMs ?? 12_000;
      const includeSongs = opts?.includeSongs ?? (q.op === "find" || q.op === "download");
      const remainingMs = opts?.remainingMs ?? null;
      const budget = (cap) => (typeof remainingMs === "function" ? Math.min(cap, remainingMs()) : cap);

      let markers;
      let axRes;
      let liveTabs;
      if (!includeSongs) {
        markers = await collectMusicDomMarkers(page, Math.min(3_000, timeoutMs), false, remainingMs);
        liveTabs = await task.tabs();
        const current = liveTabs.find((t) => (t.targetId || t.label) === docId);
        if (!current || current.url !== ref.url) reject("CHANGED");
        axRes = await page.cdp("Accessibility.getFullAXTree", {}, cdpTimeout(budget(timeoutMs)));
      } else {
        liveTabs = await task.tabs();
        const current = liveTabs.find((t) => (t.targetId || t.label) === docId);
        if (!current || current.url !== ref.url) reject("CHANGED");
        [axRes, markers] = await Promise.all([
          page.cdp("Accessibility.getFullAXTree", {}, cdpTimeout(budget(timeoutMs))),
          collectMusicDomMarkers(page, Math.min(5_000, timeoutMs), true, remainingMs),
        ]);
      }

      const currentUrl = liveTabs.find((t) => (t.targetId || t.label) === docId)?.url || "";
      const built = buildMusicAxTree(axRes?.nodes, docId, currentUrl, markers.songDomIds, markers.announcerDomIds);
      if (!doc) {
        doc = built.doc;
      } else {
        doc.url = built.doc.url;
        doc.children = built.doc.children;
        doc.AXBusy = built.doc.AXBusy;
        doc.AXElementBusy = built.doc.AXElementBusy;
      }
      index = built.index;
    }

    await refresh();
    const live = (node) => (node === doc ? doc : index.get(node.id));

    function assertLiveTarget(node) {
      const fresh = live(node);
      if (
        !fresh ||
        !fresh.AXEnabled ||
        fresh.name !== node.name ||
        fresh.AXRole !== node.AXRole ||
        !Number.isInteger(fresh.backendDOMNodeId)
      ) {
        reject("CHANGED");
      }
      return fresh;
    }

    function remainingSendMs() {
      if (!Number.isSafeInteger(q.expiresAt)) rejectBeforeSend("EXPIRED");
      const remaining = q.expiresAt - now();
      if (remaining <= 0) rejectBeforeSend("EXPIRED");
      return remaining;
    }

    async function dispatchClick(pt, isSend, isDownload = false) {
      if (isSend) {
        remainingSendMs();
        attempted = true;
      }
      if (isDownload) {
        if (!armed || downloadFailed) reject("DOWNLOAD");
        downloadClicked = true;
      }
      try {
        await page.cdp(
          "Input.dispatchMouseEvent",
          { type: "mousePressed", x: pt.x, y: pt.y, button: "left", buttons: 1, clickCount: 1 },
          cdpTimeout(5_000)
        );
        await page.cdp(
          "Input.dispatchMouseEvent",
          { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", buttons: 0, clickCount: 1 },
          cdpTimeout(5_000)
        );
      } catch {
        reject(isSend ? "UNCERTAIN" : "CONTROL");
      }
    }

    function isMp3MenuTarget(fresh) {
      const labels = (fresh.children || [])
        .filter((c) => c.AXRole === "AXStaticText")
        .map((c) => (typeof c.AXValue === "string" && c.AXValue) || c.AXDescription || c.name || "");
      if (fresh.name !== "MP3" && !labels.includes("MP3")) return false;
      if ((fresh.name && fresh.name !== "MP3") || labels.length > 1 || labels.some((t) => t !== "MP3")) {
        reject("DOWNLOAD");
      }
      return true;
    }

    async function press(node, recheckSend) {
      const fresh = assertLiveTarget(node);
      const isSend = SEND_LABEL_RE.test(fresh.name);
      if (isSend) {
        if (attempted || q.op !== "confirmSend" || q.approvedOnce !== true) {
          rejectBeforeSend("APPROVAL");
        }
        if (typeof recheckSend !== "function") rejectBeforeSend("APPROVAL");
        try {
          const pt = await resolveClickPoint(page, fresh, ref.url, null, recheckSend(), remainingSendMs);
          await page.cdp(
            "Input.dispatchMouseEvent",
            { type: "mouseMoved", x: pt.x, y: pt.y },
            cdpTimeout(Math.min(5_000, remainingSendMs()))
          );
          remainingSendMs();
          await refresh({
            timeoutMs: Math.min(5_000, remainingSendMs()),
            includeSongs: false,
            remainingMs: remainingSendMs,
          });
          const input = recheckSend();
          await resolveClickPoint(page, assertLiveTarget(fresh), ref.url, pt, input, remainingSendMs);
          await dispatchClick(pt, true);
          return true;
        } catch (err) {
          if (attempted) throw err;
          if (err?.beforeSendPreflight) throw err;
          const msg = String(err?.message || "");
          if (/no node with given id/i.test(msg)) rejectBeforeSend("CHANGED");
          if (
            !Number.isSafeInteger(q.expiresAt) ||
            now() >= q.expiresAt ||
            (/timeout/i.test(msg) && q.expiresAt - now() <= 50)
          ) {
            rejectBeforeSend("EXPIRED");
          }
          if (err?.code) rejectBeforeSend(err.code);
          rejectBeforeSend("PAGE");
        }
      }
      const mp3 = isMp3MenuTarget(fresh);
      if (mp3 && !armed) reject("DOWNLOAD");
      return clickControl(fresh, false, mp3);
    }

    async function clickControl(fresh, expandMenu, mp3) {
      const pt = await resolveClickPoint(page, fresh, ref.url);
      await page.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y }, cdpTimeout(5_000));
      if (expandMenu) await sleep(60);
      await resolveClickPoint(page, fresh, ref.url, pt);
      await dispatchClick(pt, false, mp3);
      if (SETTINGS_LABEL_RE.test(fresh.name) || PRODUCER_LABEL_RE.test(fresh.name)) {
        cleanupPanel = async () => {
          // Escape is page-wide. A navigation or a different dialog must never
          // receive cleanup input intended for a panel we opened.
          await refresh({ includeSongs: false, timeoutMs: 2_000 });
          const settings = SETTINGS_LABEL_RE.test(fresh.name);
          const panels = [...index.values()].filter(item => settings
            ? item.AXRole === "AXMenu" && SETTINGS_LABEL_RE.test(item.name)
            : item.AXRole === "AXDialog" && PRODUCER_LABEL_RE.test(item.name));
          if (panels.length === 1) await cancelMenu(panels[0]);
        };
      } else if (CLOSE_LABEL_RE.test(fresh.name)) cleanupPanel = null;
      return true;
    }

    async function expand(node) {
      return clickControl(assertLiveTarget(node), true, false);
    }

    async function sendEscape(menu) {
      const fresh = menu ? live(menu) : null;
      if (Number.isInteger(fresh?.backendDOMNodeId)) {
        await page.cdp("DOM.focus", { backendNodeId: fresh.backendDOMNodeId }, cdpTimeout(2_000)).catch(() => {});
      }
      if (typeof page.keyboard?.press === "function") {
        await page.keyboard.press("Escape");
      } else {
        await sendCdpEscapeFor(page);
      }
    }

    async function cancelMenu(menu) {
      cleanupPanel = null;
      // A rejected keyboard request can still have dismissed the menu.
      // Re-read the original target before issuing a second Escape.
      await sendEscape(menu).catch(() => {});
      await sleep(120);
      await refresh({ includeSongs: false });
      const stillOpen = live(menu);
      if (stillOpen && stillOpen.AXRole === menu.AXRole && stillOpen.name === menu.name) {
        if (Number.isInteger(stillOpen.backendDOMNodeId)) {
          await page.cdp("DOM.focus", { backendNodeId: stillOpen.backendDOMNodeId }, cdpTimeout(2_000)).catch(() => {});
        }
        await sendCdpEscapeFor(page);
      }
      return true;
    }

    async function setDraft(node, text) {
      const fresh = assertLiveTarget(node);
      if (fresh.AXRole !== "AXTextArea") reject("INPUT");
      return await setTextareaDraft(page, fresh.backendDOMNodeId, text, ref.url);
    }

    const sessionResult = await runSession(q, {
      async runSteps(steps) {
        let step = steps.next();
        while (!step.done) {
          let value;
          try {
            value = await step.value;
          } catch (error) {
            if (error?.beforeSendPreflight === true && !attempted) throw error;
            step = steps.throw(error);
            continue;
          }
          step = steps.next(value);
        }
        return step.value;
      },
      front: () => ({ doc, ref }),
      children: (e) => live(e)?.children || [],
      attr: (e, k) => live(e)?.[k] ?? null,
      key: (e) => e.id,
      name: (e) => live(e)?.name || "",
      href: (e) => live(e)?.url || "",
      pause: async (seconds) => {
        await sleep(seconds * 1000);
        await refresh();
      },
      press,
      cancelMenu,
      expand,
      setDraft,
      beforeDownload: async () => {
        if (armed || q.op !== "download" || typeof q.outputPath !== "string" || !q.outputPath) reject("DOWNLOAD");
        dlPromise = page.waitForEvent("download", { timeout: 60_000 }).then(dl => {
          if (!downloadClicked) reject("DOWNLOAD");
          return dl;
        });
        dlPromise.catch(() => { downloadFailed = true; });
        armed = true;
        await refresh();
        return true;
      },
    });

    if (q.op === "download") {
      if (!dlPromise) reject("DOWNLOAD");
      let dl;
      try {
        dl = await dlPromise;
      } catch (err) {
        const msg = String(err?.message || "");
        if (/timeout/i.test(msg)) {
          rejectDetailed("DOWNLOAD", "60 秒内未收到配乐。请将下载的 MP3 或 WAV 导入音轨工坊，无需重新生成。");
        }
        reject("DOWNLOAD");
      }
      // A concurrent user download can satisfy a page-wide listener.
      // Never cancel or delete a download that may belong to the user.
      const filename = String(dl?.suggestedFilename?.() || "");
      if (!matchesMusicFilename(q.candidate?.title, filename)) reject("DOWNLOAD");
      if (typeof dl.failure === "function") {
        try {
          if (await dl.failure()) reject("DOWNLOAD");
        } catch { reject("DOWNLOAD"); }
      }
      await dl.saveAs(q.outputPath);
      return { ...sessionResult, downloaded: true, savedDirect: true, filename };
    }

    return sessionResult;
  } catch (err) {
    if (cleanupPanel && !attempted && !downloadClicked && err?.code !== "CHANGED") {
      await cleanupPanel().catch(() => {});
    }
    if (attempted) return { error: "UNCERTAIN" };
    if (err?.detailed && err?.code) {
      return { error: err.code, message: err.message, detailed: true, preflight: err.preflight !== false };
    }
    return { error: err?.code || "PAGE", preflight: true };
  }
}

export function buildEgoMusicScript(q, { spaceName = DEFAULT_SPACE_NAME } = {}) {
  const payload = { ...q, spaceName };
  // ego-browser nodejs rejects top-level `await (async () => ...)()`.
  // Bind top-level consts and use a plain try/await/catch block.
  return `const __q = ${JSON.stringify(payload)};
const __musicSession = ${musicSession.toString()};
const __runSession = ${runEgoMusicSession.toString()};
let __out;
try {
  __out = await __runSession(__q, {
    listTaskSpaces,
    useTaskSpace,
    claimTaskSpace,
    musicSession: __musicSession,
  });
} catch (err) {
  __out = { error: err?.code || "PAGE", preflight: true };
}
console.log(${JSON.stringify(JSON_PREFIX)} + JSON.stringify(__out));
`;
}

export function buildEgoOpenMusicScript(url, { spaceName = DEFAULT_SPACE_NAME } = {}) {
  return `const __url = ${JSON.stringify(url)};
const __spaceName = ${JSON.stringify(spaceName)};
async function __openMusic() {
  const spaces = await listTaskSpaces();
  const matches = spaces.filter((s) => s && s.name === __spaceName);
  if (matches.length > 1) return { error: "CONNECT", detailed: true, preflight: true, message: "Ego-lite 中有多个 Craft Flow 工作区，请只保留一个同名工作区后重试。" };
  const entry = matches[0];
  let task;
  if (!entry) task = await createTaskSpace(__spaceName);
  else if (entry.ownership === "user") task = await claimTaskSpace(entry.name || entry.id);
  else if (entry.ownership === "agentDelegatedToUser") {
    return { error: "CONNECT", detailed: true, preflight: true, message: "Ego-lite 的 Craft Flow 工作区正由你手动操作。请先完成页面操作并交回工作区，再试一次。" };
  } else task = await useTaskSpace(entry.name || entry.id);
  const tabs = await task.tabs();
  // Opening twice must never replace a draft or leave two competing sessions.
  const sessions = tabs.filter(t => typeof t?.url === "string" &&
    (t.url === __url || t.url === __url + "/" ||
     (t.url.startsWith(__url + "/") && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}[/]?([?]t=true)?$/i.test(t.url.slice(__url.length + 1)))));
  if (sessions.length > 1 && sessions.filter(t => t.active).length !== 1) {
    return { error: "CONNECT", detailed: true, preflight: true, message: "请在 Ego-lite 的 Craft Flow 工作区选中一个音乐对话，再点「连接当前音乐对话」。" };
  }
  if (sessions.length) return { opened: true, reused: true };
  const blank = tabs.find((t) => t.url === "about:blank" || t.url === "chrome://newtab/");
  const page = blank ? (blank.page || (blank.label ? task.page(blank.label) : await task.newPage())) : await task.newPage();
  await page.goto(__url);
  return { opened: true };
}
let __out;
try {
  __out = await __openMusic();
} catch {
  __out = { error: "CONNECT", preflight: true };
}
console.log(${JSON.stringify(JSON_PREFIX)} + JSON.stringify(__out));
`;
}

function throwDetailed(error, message, preflight = true) {
  throw Object.assign(new Error(message), {
    macCode: error,
    code: error,
    beforeSend: error !== "UNCERTAIN",
    preflight,
    detailed: true,
  });
}

export function createMusicEgo({
  execScript = defaultRunEgoMusicScript,
  getBinary = findEgoBrowser,
  spaceName = DEFAULT_SPACE_NAME,
} = {}) {
  async function execute(q, signal) {
    if (!getBinary()) {
      throwDetailed(
        "CONNECT",
        "未找到 ego-browser。请先安装 Ego-lite 并配置 ego-browser，或在 Google Flow 面板切换回 Chrome。",
        true
      );
    }
    const timeoutMs = q.op === "download"
      ? 90_000
      : q.op === "inspect" || q.op === "draft" || q.op === "confirmSend"
        ? 45_000
        : 30_000;
    try {
      const res = await execScript(buildEgoMusicScript(q, { spaceName }), signal, { timeoutMs });
      signal?.throwIfAborted();
      if (res?.detailed && res.error && res.message) {
        throwDetailed(res.error, res.message, res.preflight === true);
      }
      if (q.op === "download" && res && !res.error) {
        let validName = false;
        try { validName = res.savedDirect === true && musicDownloadName(q.candidate?.title, "mp3")(res.filename); } catch {}
        if (!validName) return { error: "DOWNLOAD", preflight: true };
      }
      return res;
    } catch (err) {
      if (err?.name === "AbortError" || err?.macCode) throw err;
      // Never leak CLI argv, scripts or prompts in errors.
      if (q.op === "confirmSend") return { error: "UNCERTAIN" };
      return { error: q.op === "download" ? "DOWNLOAD" : "CONNECT", preflight: true };
    }
  }

  const driver = musicDriver(execute, true);

  async function openMusic(url = FLOW_MUSIC_STUDIO, signal) {
    if (url !== FLOW_MUSIC_STUDIO) throw new Error("Unexpected music URL");
    if (!getBinary()) {
      throwDetailed(
        "CONNECT",
        "未找到 ego-browser。请先安装 Ego-lite 并配置 ego-browser，或在 Google Flow 面板切换回 Chrome。",
        true
      );
    }
    signal?.throwIfAborted();
    let res;
    try {
      res = await execScript(buildEgoOpenMusicScript(FLOW_MUSIC_STUDIO, { spaceName }), signal, { timeoutMs: 25_000 });
    } catch (err) {
      if (err?.name === "AbortError" || err?.macCode) throw err;
      throwDetailed("CONNECT", "无法在 Ego-lite 的 Craft Flow 工作区打开 Flow Music。", true);
    }
    signal?.throwIfAborted();
    if (res?.detailed && res.error && res.message) {
      throwDetailed(res.error, res.message, res.preflight === true);
    }
    if (!res?.opened) {
      throwDetailed("CONNECT", "无法在 Ego-lite 的 Craft Flow 工作区打开 Flow Music。", true);
    }
    return res.reused === true ? { opened: true, reused: true } : { opened: true };
  }

  driver.openMusic = openMusic;
  driver.supportsDirectDownload = true;
  return driver;
}
