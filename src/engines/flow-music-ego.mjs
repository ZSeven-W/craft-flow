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
  const CHAT_LABEL_RE = /^(?:Chat message|聊天消息|聊天訊息)$/i;
  const SEND_LABEL_RE = /^(?:Send message|发送消息|傳送訊息)$/i;
  const REPEAT_LABEL_RE = /^Make another with your last prompt$/i;
  const ADD_LABEL_RE = /^(?:Add audio or image|添加音频或图片|新增音訊或圖片)$/i;
  const VOICE_LABEL_RE = /^(?:Voice mode|语音模式|語音模式)$/i;
  const REMOVE_ATTACH_RE = /^(?:Remove (?:attachment|audio|image|file)|移除(?:附件|音频|图片|文件))/i;
  const GRANT_LABEL_RE = /^(?:Grant access|授予访问权限|授予存取權)$/i;
  const PENDING_BTN_RE = /^(?:Stop (?:generating|generation|response|streaming)|Cancel (?:generation|upload)|Generating[.…]*|Sending[.…]*|停止生成|取消生成|生成中[.…]*|发送中[.…]*)$/i;
  const PROFILE_HREF_RE = /^https:\/\/www\.flowmusic\.app\/([a-z0-9_][a-z0-9_.-]{0,63})\/?$/i;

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

  async function collectMusicDomMarkers(page, timeoutMs, includeSongs, remainingMs) {
    const songDomIds = new Map();
    const announcerDomIds = new Set();
    const budget = (cap) => {
      const limit = cap || timeoutMs;
      return typeof remainingMs === "function" ? Math.min(limit, remainingMs()) : limit;
    };
    try {
      const docRes = await page.cdp("DOM.getDocument", { depth: 0 }, cdpTimeout(budget(timeoutMs)));
      const rootId = docRes?.root?.nodeId;
      if (!rootId) return { songDomIds, announcerDomIds };
      const [songRes, announcerRes] = await Promise.all([
        includeSongs
          ? page.cdp("DOM.querySelectorAll", { nodeId: rootId, selector: '[id^="song-"]' }, cdpTimeout(budget(timeoutMs)))
          : Promise.resolve({ nodeIds: [] }),
        page.cdp("DOM.querySelectorAll", { nodeId: rootId, selector: "#__next-route-announcer__" }, cdpTimeout(budget(timeoutMs))),
      ]);
      const songNodeIds = includeSongs && Array.isArray(songRes?.nodeIds) ? songRes.nodeIds.slice(-200) : [];
      const announcerNodeIds = Array.isArray(announcerRes?.nodeIds) ? announcerRes.nodeIds.slice(0, 10) : [];
      for (const nodeId of new Set([...announcerNodeIds, ...songNodeIds])) {
        const desc = await page.cdp(
          "DOM.describeNode",
          { nodeId, depth: 0 },
          cdpTimeout(budget(Math.min(3_000, timeoutMs)))
        ).catch(() => null);
        const node = desc?.node;
        const backendId = node?.backendNodeId;
        if (!Number.isInteger(backendId) || backendId <= 0 || !Array.isArray(node?.attributes)) continue;
        for (let i = 0; i + 1 < node.attributes.length; i += 2) {
          if (node.attributes[i] !== "id") continue;
          const val = String(node.attributes[i + 1] || "");
          if (includeSongs && val.startsWith("song-")) songDomIds.set(backendId, val);
          else if (val === "__next-route-announcer__") announcerDomIds.add(backendId);
          break;
        }
      }
    } catch (err) {
      if (err?.beforeSendPreflight) throw err;
    }
    return { songDomIds, announcerDomIds };
  }

  async function resolveClickPoint(page, backendNodeId, timeoutMs, sendGuard) {
    const stepTimeout = () => {
      if (typeof sendGuard?.remainingMs === "function") {
        return Math.min(timeoutMs, sendGuard.remainingMs());
      }
      return timeoutMs;
    };
    const resolved = await page.cdp("DOM.resolveNode", { backendNodeId }, cdpTimeout(stepTimeout()));
    const objectId = resolved?.object?.objectId;
    if (!objectId) return null;
    const guardCheck = sendGuard
      ? `
        if (typeof location === "object" && location && location.href !== ${JSON.stringify(sendGuard.url)}) {
          return { mismatch: "CHANGED" };
        }
        if (typeof document === "object" && document && typeof document.querySelectorAll === "function") {
          const expectedPrompt = ${JSON.stringify(sendGuard.prompt)};
          const chatLabelRe = /^(?:Chat message|聊天消息|聊天訊息)$/i;
          const allAreas = Array.from(document.querySelectorAll("textarea")).filter(
            (el) => el && el.isConnected && el.getAttribute?.("aria-hidden") !== "true"
          );
          const editableAreas = allAreas.filter((el) => !el.disabled && !el.readOnly);
          const areas = editableAreas.length ? editableAreas : allAreas;
          let field = null;
          if (areas.length === 1) {
            field = areas[0];
          } else if (areas.length > 1) {
            const labeled = areas.filter((el) => chatLabelRe.test(String(el.getAttribute?.("aria-label") || el.getAttribute?.("placeholder") || "")));
            if (labeled.length === 1) field = labeled[0];
            else {
              const form = this.closest?.("form");
              const inForm = form ? areas.filter((el) => form.contains(el)) : [];
              if (inForm.length === 1) field = inForm[0];
            }
          }
          if (field) {
            if (field.disabled || field.readOnly || String(field.value || "") !== expectedPrompt) {
              return { mismatch: "INPUT" };
            }
          } else if (areas.length > 1) {
            return { mismatch: "INPUT" };
          } else {
            const editables = Array.from(document.querySelectorAll('[contenteditable="true"]')).filter(
              (el) => el && el.isConnected && el.getAttribute?.("aria-hidden") !== "true"
            );
            if (editables.length === 1 && String(editables[0].textContent || "") !== expectedPrompt) {
              return { mismatch: "INPUT" };
            }
          }
        }
      `
      : "";
    try {
      const reply = await page.cdp(
        "Runtime.callFunctionOn",
        {
          objectId,
          functionDeclaration: `function() {
            if (!this || !this.isConnected || this.disabled || this.getAttribute?.("aria-disabled") === "true") return null;
            ${guardCheck}
            this.scrollIntoView?.({ block: "center", inline: "center" });
            const r = this.getBoundingClientRect?.();
            if (!r || r.width <= 0 || r.height <= 0) return null;
            return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
          }`,
          returnByValue: true,
        },
        cdpTimeout(stepTimeout())
      );
      const val = reply?.result?.value;
      if (val && typeof val === "object" && typeof val.mismatch === "string") return val;
      if (!val || !Number.isFinite(val.x) || !Number.isFinite(val.y)) return null;
      return val;
    } finally {
      await page.cdp("Runtime.releaseObject", { objectId }, cdpTimeout(2_000)).catch(() => {});
    }
  }

  async function setTextareaDraft(page, backendNodeId, text) {
    const resolved = await page.cdp("DOM.resolveNode", { backendNodeId }, cdpTimeout(5_000));
    const objectId = resolved?.object?.objectId;
    if (!objectId) return false;
    try {
      const reply = await page.cdp(
        "Runtime.callFunctionOn",
        {
          objectId,
          arguments: [{ value: text }],
          functionDeclaration: `function(nextValue) {
            const el = this;
            if (!el || !el.isConnected || el.disabled || el.readOnly) return false;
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

  try {
    const spaces = await listTaskSpaces();
    const entry = spaces.find((s) => s && s.name === spaceName);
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
          : 0;
    const refPid = spaceId + 1;
    const refWindow = "ego-lite-" + spaceId;

    const tabs = await task.tabs();
    let tab;
    if (q.ref) {
      if (q.ref.window !== refWindow || q.ref.pid !== refPid) reject("CHANGED");
      tab = tabs.find((t) => (t.label || t.targetId) === q.ref.doc);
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
        const active = matches.find((t) => t.active);
        if (!active) {
          rejectDetailed(
            "CONNECT",
            "在 Ego-lite 的 Craft Flow 工作区检测到多个 Flow Music 对话标签页。请选中目标对话标签页或只保留一个，再重新连接。"
          );
        }
        tab = active;
      } else {
        tab = matches[0];
      }
    }

    const docId = tab.label || tab.targetId;
    if (!docId) reject(q.ref ? "CHANGED" : "CONNECT");
    const page = tab.page || (tab.label ? task.page(tab.label) : null);
    if (!page) reject(q.ref ? "CHANGED" : "CONNECT");

    const ref = { pid: refPid, window: refWindow, doc: docId, url: tab.url };
    let doc = null;
    let index = new Map();

    async function refresh(opts) {
      const timeoutMs = opts?.timeoutMs ?? 12_000;
      const includeSongs = opts?.includeSongs ?? true;
      const remainingMs = opts?.remainingMs ?? null;
      const budget = (cap) => (typeof remainingMs === "function" ? Math.min(cap, remainingMs()) : cap);

      let markers;
      let axRes;
      let liveTabs;
      if (!includeSongs) {
        markers = await collectMusicDomMarkers(page, Math.min(3_000, timeoutMs), false, remainingMs);
        liveTabs = await task.tabs();
        const current = liveTabs.find((t) => (t.label || t.targetId) === docId);
        if (!current || current.url !== ref.url) reject("CHANGED");
        axRes = await page.cdp("Accessibility.getFullAXTree", {}, cdpTimeout(budget(timeoutMs)));
      } else {
        liveTabs = await task.tabs();
        const current = liveTabs.find((t) => (t.label || t.targetId) === docId);
        if (!current || current.url !== ref.url) reject("CHANGED");
        [axRes, markers] = await Promise.all([
          page.cdp("Accessibility.getFullAXTree", {}, cdpTimeout(budget(timeoutMs))),
          collectMusicDomMarkers(page, Math.min(5_000, timeoutMs), true, remainingMs),
        ]);
      }

      const currentUrl = liveTabs.find((t) => (t.label || t.targetId) === docId)?.url || "";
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

    function verifyLiveSendState(expectedNode) {
      remainingSendMs();
      const fresh = live(expectedNode);
      if (
        !fresh ||
        fresh.AXEnabled !== true ||
        fresh.name !== expectedNode.name ||
        fresh.AXRole !== "AXButton" ||
        !SEND_LABEL_RE.test(fresh.name) ||
        fresh.backendDOMNodeId !== expectedNode.backendDOMNodeId
      ) {
        rejectBeforeSend("CHANGED");
      }
      if (doc?.url !== ref.url) rejectBeforeSend("CHANGED");
      if (doc?.AXBusy === true || doc?.AXElementBusy === true) rejectBeforeSend("PENDING");

      const rows = [];
      let count = 0;
      function walk(e, depth, parent, outer, trail) {
        if (++count > 2400 || depth > 54) rejectBeforeSend("PAGE");
        const role = e.AXRole;
        if (!role || role === "AXProgressIndicator" || role === "AXBusyIndicator") {
          rejectBeforeSend("PENDING");
        }
        if (["AXWebArea", "AXStaticText", "AXImage", "AXTextField", "AXToolbar"].includes(role)) return;
        if (e.AXElementBusy === true || e.AXBusy === true) rejectBeforeSend("PENDING");
        const panel =
          ["AXDialog", "AXSheet", "AXMenu", "AXPopover", "AXAlert"].includes(role) ||
          (role === "AXGroup" && (["AXApplicationDialog", "AXApplicationAlertDialog"].includes(e.AXSubrole) || e.AXModal === true));
        if (panel) rejectBeforeSend("MENU");
        if (["AXLink", "AXButton", "AXPopUpButton", "AXComboBox", "AXTextArea", "AXMenuItem"].includes(role)) {
          rows.push({ e, role, label: e.name || "", parent, outer, path: trail });
          if (role !== "AXMenuItem") return;
        }
        const next = trail.concat([e]);
        for (const c of e.children || []) walk(c, depth + 1, e, parent, next);
      }
      for (const c of doc.children || []) walk(c, 0, doc, null, [doc]);

      const findRows = (roles, re) => rows.filter((r) => roles.includes(r.role) && re.test(r.label));
      const buttons = (re) => findRows(["AXButton", "AXPopUpButton"], re);

      if (buttons(PENDING_BTN_RE).length) rejectBeforeSend("PENDING");
      const profiles = findRows(["AXLink"], PROFILE_LABEL_RE);
      if (profiles.length !== 1) rejectBeforeSend("CHANGED");
      const profileMatch = PROFILE_HREF_RE.exec(profiles[0].e.url || "");
      if (!profileMatch || profileMatch[1] !== q.profile) rejectBeforeSend("CHANGED");
      if (buttons(GRANT_LABEL_RE).length !== Number(q.grantPending)) rejectBeforeSend("CHANGED");
      if (buttons(REPEAT_LABEL_RE).length) rejectBeforeSend("INPUT");

      const chats = findRows(["AXTextArea"], CHAT_LABEL_RE);
      if (chats.length !== 1) rejectBeforeSend("INPUT");
      const field = chats[0];
      const input = field.e;
      if (input.AXEnabled !== true || input.AXValue !== q.prompt) rejectBeforeSend("INPUT");

      const sends = buttons(SEND_LABEL_RE);
      if (sends.length !== 1 || sends[0].e.id !== fresh.id || sends[0].e.backendDOMNodeId !== fresh.backendDOMNodeId) {
        rejectBeforeSend("CHANGED");
      }

      const wrapped =
        field.parent?.AXRole === "AXGroup" &&
        (field.parent.children || []).length === 1 &&
        field.parent.children[0].id === input.id &&
        field.outer?.AXRole === "AXGroup" &&
        (field.outer.children || []).some((e) => e.id === fresh.id);
      const box = wrapped ? field.outer : field.parent;
      const outer = wrapped ? field.path[field.path.length - 3] : field.outer;
      if (box?.AXRole !== "AXGroup") rejectBeforeSend("ATTACHMENT");
      if (outer && outer.AXRole === "AXGroup") {
        const other = (outer.children || []).filter((e) => e.id !== box.id);
        if (other.length > 1 || other.some((e) => e.AXRole !== "AXButton" || (e.name || ""))) {
          rejectBeforeSend("ATTACHMENT");
        }
      }
      const audios = findRows(["AXPopUpButton"], ADD_LABEL_RE);
      if (audios.length !== 1) rejectBeforeSend("ATTACHMENT");
      const audio = audios[0].e;
      const speech = findRows(["AXButton"], VOICE_LABEL_RE);
      if (speech.length > 1 || audio.AXExpanded !== false || buttons(REMOVE_ATTACH_RE).length) {
        rejectBeforeSend("ATTACHMENT");
      }
      const known = [wrapped ? field.parent : input, audio, fresh].concat(speech.map((r) => r.e)).map((e) => e.id);
      const actual = (box.children || []).map((e) => e.id);
      if (
        known.length !== actual.length ||
        known.some((k) => actual.filter((n) => n === k).length !== 1) ||
        (input.children || []).some((e) => e.AXRole !== "AXStaticText")
      ) {
        rejectBeforeSend("ATTACHMENT");
      }
      return fresh;
    }

    async function dispatchClick(pt, isSend) {
      try {
        if (isSend) {
          remainingSendMs();
          attempted = true;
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
          return;
        }
        await page.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y }, cdpTimeout(5_000));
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
      } catch (err) {
        if (isSend && !attempted) throw err;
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

    async function press(node) {
      const fresh = assertLiveTarget(node);
      const isSend = SEND_LABEL_RE.test(fresh.name);
      if (isSend) {
        if (attempted || q.op !== "confirmSend" || q.approvedOnce !== true) {
          rejectBeforeSend("APPROVAL");
        }
        verifyLiveSendState(fresh);
        try {
          const pt = await resolveClickPoint(
            page,
            fresh.backendDOMNodeId,
            Math.min(5_000, remainingSendMs()),
            { url: ref.url, prompt: q.prompt, remainingMs: remainingSendMs }
          );
          remainingSendMs();
          if (pt?.mismatch) rejectBeforeSend(pt.mismatch);
          if (!pt) rejectBeforeSend("INPUT");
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
          verifyLiveSendState(fresh);
          remainingSendMs();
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
      if (isMp3MenuTarget(fresh) && !armed) reject("DOWNLOAD");
      const pt = await resolveClickPoint(page, fresh.backendDOMNodeId, 5_000, null);
      if (!pt) reject("CONTROL");
      await dispatchClick(pt, false);
      return true;
    }

    async function expand(node) {
      const fresh = assertLiveTarget(node);
      const pt = await resolveClickPoint(page, fresh.backendDOMNodeId, 5_000, null);
      if (!pt) reject("DOWNLOAD");
      await page.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y }, cdpTimeout(5_000));
      await sleep(60);
      await dispatchClick(pt, false);
      return true;
    }

    async function cancelMenu() {
      await page.cdp(
        "Input.dispatchKeyEvent",
        { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 },
        cdpTimeout(5_000)
      );
      await page.cdp(
        "Input.dispatchKeyEvent",
        { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 },
        cdpTimeout(5_000)
      );
      return true;
    }

    async function setDraft(node, text) {
      const fresh = assertLiveTarget(node);
      if (fresh.AXRole !== "AXTextArea") reject("INPUT");
      return await setTextareaDraft(page, fresh.backendDOMNodeId, text);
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
        dlPromise = page.waitForEvent("download", { timeout: 60_000 });
        dlPromise.catch(() => {});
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
      const failure = dl && typeof dl.failure === "function" ? await dl.failure().catch(() => null) : null;
      if (failure) {
        try { await dl.delete?.(); } catch {}
        reject("DOWNLOAD");
      }
      const filename = String(dl?.suggestedFilename?.() || "");
      if (!matchesMusicFilename(q.candidate?.title, filename)) {
        try { await dl?.cancel?.(); } catch {}
        try { await dl?.delete?.(); } catch {}
        reject("DOWNLOAD");
      }
      await dl.saveAs(q.outputPath);
      return { ...sessionResult, downloaded: true, savedDirect: true, filename };
    }

    return sessionResult;
  } catch (err) {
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
