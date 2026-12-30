// Direct Flow Music driver for Chrome, Chromium, and Microsoft Edge on Linux
// using Chrome DevTools Protocol (CDP) Accessibility.getFullAXTree + trusted
// CDP mouse/keyboard input, sharing the exact musicSession() state machine
// from flow-music-mac.mjs.
//
// Solves Chromium Linux's missing AT-SPI2 EditableText on <textarea>, works
// backgrounded on Wayland and X11, and shares the persistent CDP WebSocket
// connection with flow-cdp-driver.mjs.
import { setTimeout as wait } from "node:timers/promises";
import { createCdpFlowDriver } from "./flow-cdp-driver.mjs";
import { musicDriver, musicSession } from "./flow-music-mac.mjs";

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

function reject(code) {
  throw Object.assign(new Error(code), { code });
}

function rejectBeforeSend(code) {
  throw Object.assign(new Error(code), { code, preflight: true, beforeSendPreflight: true });
}

function rejectDetailed(code, message) {
  throw Object.assign(new Error(message), { macCode: code, code, beforeSend: true, preflight: true, detailed: true });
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

// Convert Chromium's CDP Accessibility.getFullAXTree into the exact AX node
// structure consumed by musicSession(), pruning ignored wrappers and subtrees
// inside leaf controls while keeping Play/Pause song wrappers and song-* IDs.
export function buildMusicAxTree(axNodes, {
  docId = "doc",
  docUrl = "",
  songDomIds = new Map(),
  announcerDomIds = new Set(),
} = {}) {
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
      ? `dom-${axNode.backendDOMNodeId}`
      : `ax-${axNode.nodeId}`;
    if (!index.has(base)) return base;
    let suffix = 1;
    while (index.has(`${base}-${suffix}`)) suffix++;
    return `${base}-${suffix}`;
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

    // Never descend into nested web documents, iframes, or password fields.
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

  // Mirror flow-music-windows.mjs: normalize idle empty alert live regions and
  // Next.js's hidden #__next-route-announcer__ to AXStaticText, while never
  // dismissing real alerts with visible content or dialogs.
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

export async function collectMusicDomMarkers(
  conn,
  sessionId,
  signal,
  { timeoutMs = 5_000, includeSongs = true, remainingMs = null } = {}
) {
  const songDomIds = new Map();
  const announcerDomIds = new Set();
  const budget = (cap = timeoutMs) => {
    if (typeof remainingMs === "function") return Math.min(cap, remainingMs());
    return cap;
  };
  try {
    const docRes = await conn.send("DOM.getDocument", { depth: 0 }, { sessionId, timeoutMs: budget(), signal });
    const rootId = docRes?.root?.nodeId;
    if (!rootId) return { songDomIds, announcerDomIds };
    const [songRes, announcerRes] = await Promise.all([
      includeSongs
        ? conn.send(
            "DOM.querySelectorAll",
            { nodeId: rootId, selector: '[id^="song-"]' },
            { sessionId, timeoutMs: budget(), signal }
          )
        : Promise.resolve({ nodeIds: [] }),
      conn.send(
        "DOM.querySelectorAll",
        { nodeId: rootId, selector: "#__next-route-announcer__" },
        { sessionId, timeoutMs: budget(), signal }
      ),
    ]);
    const songNodeIds = includeSongs && Array.isArray(songRes?.nodeIds) ? songRes.nodeIds.slice(-200) : [];
    const announcerNodeIds = Array.isArray(announcerRes?.nodeIds) ? announcerRes.nodeIds.slice(0, 10) : [];
    for (const nodeId of new Set([...announcerNodeIds, ...songNodeIds])) {
      const desc = await conn.send(
        "DOM.describeNode",
        { nodeId, depth: 0 },
        { sessionId, timeoutMs: budget(Math.min(3_000, timeoutMs)), signal }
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
    signal?.throwIfAborted();
    if (err?.beforeSendPreflight) throw err;
  }
  return { songDomIds, announcerDomIds };
}

async function resolveClickPoint(conn, sessionId, backendNodeId, signal, { timeoutMs = 5_000, sendGuard = null } = {}) {
  const stepTimeout = () => {
    if (typeof sendGuard?.remainingMs === "function") {
      return Math.min(timeoutMs, sendGuard.remainingMs());
    }
    return timeoutMs;
  };
  const resolved = await conn.send("DOM.resolveNode", { backendNodeId }, { sessionId, timeoutMs: stepTimeout(), signal });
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
    const reply = await conn.send(
      "Runtime.callFunctionOn",
      {
        objectId,
        functionDeclaration: `function() {
          if (!this || !this.isConnected || this.disabled || this.getAttribute?.("aria-disabled") === "true") return null;
          ${guardCheck}
          const before = this.getBoundingClientRect?.();
          const inView = Boolean(
            before && before.width > 0 && before.height > 0 &&
            before.top >= 0 && before.left >= 0 &&
            before.bottom <= window.innerHeight && before.right <= window.innerWidth
          );
          let hitVisible = false;
          if (inView) {
            const cx = Math.round(before.left + before.width / 2);
            const cy = Math.round(before.top + before.height / 2);
            const hit = typeof document === "object" && document?.elementFromPoint?.(cx, cy);
            hitVisible = Boolean(hit && (hit === this || this.contains?.(hit)));
          }
          if (!inView || !hitVisible) this.scrollIntoView?.({ block: "center", inline: "center" });
          const r = inView && hitVisible ? before : this.getBoundingClientRect?.();
          if (!r || r.width <= 0 || r.height <= 0) return null;
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        }`,
        returnByValue: true,
      },
      { sessionId, timeoutMs: stepTimeout(), signal }
    );
    const val = reply?.result?.value;
    if (val && typeof val === "object" && typeof val.mismatch === "string") return val;
    if (!val || !Number.isFinite(val.x) || !Number.isFinite(val.y)) return null;
    return val;
  } finally {
    await conn.send("Runtime.releaseObject", { objectId }, { sessionId, timeoutMs: 2_000 }).catch(() => {});
  }
}

async function setTextareaDraft(conn, sessionId, backendNodeId, text, signal) {
  const resolved = await conn.send("DOM.resolveNode", { backendNodeId }, { sessionId, timeoutMs: 5_000, signal });
  const objectId = resolved?.object?.objectId;
  if (!objectId) return false;
  try {
    const reply = await conn.send(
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
      { sessionId, timeoutMs: 8_000, signal }
    );
    return reply?.result?.value === true;
  } finally {
    await conn.send("Runtime.releaseObject", { objectId }, { sessionId, timeoutMs: 2_000 }).catch(() => {});
  }
}

export function createMusicCdp({
  dataDir,
  cdp = createCdpFlowDriver({ dataDir }),
  sleep = wait,
  now = Date.now,
} = {}) {
  return musicDriver(async (q, signal, arm) => {
    let attempted = false;
    let armed = false;
    let conn = null;
    try {
      conn = await cdp?.attachExisting?.(signal);
      if (!conn) {
        if (cdp?.wasConsentTimeout?.()) {
          rejectDetailed(
            "CONNECT",
            "Chrome 正在等待「允许远程调试」确认。请在 Chrome 弹窗点击「允许」，或点「打开 Flow Music」启动无需确认的专用配置。"
          );
        }
        reject("CONNECT");
      }

      const tabs = await cdp.listTabs(conn, signal);
      let tab;
      if (q.ref) {
        if (q.ref.window !== "linux-cdp") reject("CHANGED");
        tab = tabs.find((t) => t.id === q.ref.doc);
        if (!tab || tab.url !== q.ref.url || !isValidMusicUrl(tab.url)) reject("CHANGED");
      } else {
        const matches = tabs.filter((t) => isValidMusicUrl(t.url));
        if (matches.length > 1) {
          rejectDetailed("CONNECT", "检测到多个 Flow Music 对话标签页。请只保留一个 Flow Music 对话标签页，再重新连接。");
        }
        if (matches.length === 0) {
          const hasDirtyQuery = tabs.some((t) => MUSIC_DIRTY_QUERY_RE.test(t.url) && !t.url.endsWith("?t=true"));
          if (hasDirtyQuery) {
            rejectDetailed(
              "CONNECT",
              "检测到 Flow Music 标签页带有额外链接参数（如 ?gclid=...）。请删除地址栏 ? 及之后的参数后按回车，或点「打开 Flow Music」打开干净会话，再重新连接。"
            );
          }
          reject("CONNECT");
        }
        tab = matches[0];
      }

      const ref = { pid: 1, window: "linux-cdp", doc: tab.id, url: tab.url };
      return await cdp.withPageSession(conn, tab.id, async (sessionId) => {
        let doc = null;
        let index = new Map();

        async function refresh({ timeoutMs = 12_000, includeSongs = true, remainingMs = null } = {}) {
          signal?.throwIfAborted();
          const budget = (cap = timeoutMs) => {
            if (typeof remainingMs === "function") return Math.min(cap, remainingMs());
            return cap;
          };
          // When confirming a send, resolve lightweight announcer markers BEFORE
          // reading live targets + AX tree so the AX snapshot is the freshest read.
          let markers;
          let axRes;
          let liveTabs;
          if (!includeSongs) {
            markers = await collectMusicDomMarkers(conn, sessionId, signal, {
              timeoutMs: Math.min(3_000, timeoutMs),
              includeSongs: false,
              remainingMs,
            });
            liveTabs = await cdp.listTabs(conn, signal, budget(Math.min(5_000, timeoutMs)));
            const current = liveTabs.find((t) => t.id === tab.id);
            const currentUrl = current?.url || "";
            if (!current || currentUrl !== ref.url) reject("CHANGED");
            axRes = await conn.send("Accessibility.getFullAXTree", {}, { sessionId, timeoutMs: budget(), signal });
          } else {
            liveTabs = await cdp.listTabs(conn, signal, budget(Math.min(8_000, timeoutMs)));
            const current = liveTabs.find((t) => t.id === tab.id);
            const currentUrl = current?.url || "";
            if (!current || currentUrl !== ref.url) reject("CHANGED");
            [axRes, markers] = await Promise.all([
              conn.send("Accessibility.getFullAXTree", {}, { sessionId, timeoutMs: budget(), signal }),
              collectMusicDomMarkers(conn, sessionId, signal, {
                timeoutMs: Math.min(5_000, timeoutMs),
                includeSongs: true,
                remainingMs,
              }),
            ]);
          }
          const currentUrl = liveTabs.find((t) => t.id === tab.id)?.url || "";
          const built = buildMusicAxTree(axRes?.nodes, {
            docId: ref.doc,
            docUrl: currentUrl,
            songDomIds: markers.songDomIds,
            announcerDomIds: markers.announcerDomIds,
          });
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

        // Re-verify the approved draft, composer layout (text-only, no attachments),
        // live target node, profile, and clean UI right before dispatching the click.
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

          // Mirror musicSession.editor() text-only composer & attachment invariants.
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
              await conn.send(
                "Input.dispatchMouseEvent",
                { type: "mousePressed", x: pt.x, y: pt.y, button: "left", buttons: 1, clickCount: 1 },
                { sessionId, timeoutMs: 5_000, signal }
              );
              await conn.send(
                "Input.dispatchMouseEvent",
                { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", buttons: 0, clickCount: 1 },
                { sessionId, timeoutMs: 5_000, signal }
              );
              return;
            }
            if (typeof cdp.dispatchTrustedClick === "function") {
              await cdp.dispatchTrustedClick(conn, sessionId, pt, signal);
            } else {
              await conn.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y }, { sessionId, timeoutMs: 5_000, signal });
              await conn.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", buttons: 1, clickCount: 1 }, { sessionId, timeoutMs: 5_000, signal });
              await conn.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", buttons: 0, clickCount: 1 }, { sessionId, timeoutMs: 5_000, signal });
            }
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
              const pt = await resolveClickPoint(conn, sessionId, fresh.backendDOMNodeId, signal, {
                timeoutMs: Math.min(5_000, remainingSendMs()),
                sendGuard: { url: ref.url, prompt: q.prompt, remainingMs: remainingSendMs },
              });
              remainingSendMs();
              if (pt?.mismatch) rejectBeforeSend(pt.mismatch);
              if (!pt) rejectBeforeSend("INPUT");
              // Hover may change the composer. Read and validate the live state after moving.
              await conn.send(
                "Input.dispatchMouseEvent",
                { type: "mouseMoved", x: pt.x, y: pt.y },
                { sessionId, timeoutMs: Math.min(5_000, remainingSendMs()), signal }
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
              if (signal?.aborted) throw err;
              if (err?.beforeSendPreflight) throw err;
              const msg = String(err?.message || "");
              if (/no node with given id/i.test(msg)) rejectBeforeSend("CHANGED");
              if (
                !Number.isSafeInteger(q.expiresAt) ||
                now() >= q.expiresAt ||
                (/CDP timeout/i.test(msg) && q.expiresAt - now() <= 50)
              ) {
                rejectBeforeSend("EXPIRED");
              }
              if (err?.code) rejectBeforeSend(err.code);
              rejectBeforeSend("PAGE");
            }
          }
          if (isMp3MenuTarget(fresh) && !armed) reject("DOWNLOAD");
          const pt = await resolveClickPoint(conn, sessionId, fresh.backendDOMNodeId, signal);
          if (!pt) reject("CONTROL");
          await dispatchClick(pt, false);
          return true;
        }

        async function expand(node) {
          const fresh = assertLiveTarget(node);
          const pt = await resolveClickPoint(conn, sessionId, fresh.backendDOMNodeId, signal);
          if (!pt) reject("DOWNLOAD");
          await conn.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y }, { sessionId, timeoutMs: 5_000, signal });
          await sleep(180, undefined, { signal });
          await refresh();
          if (live(node)?.AXExpanded === true) return true;
          const cur1 = assertLiveTarget(node);
          const pt1 = await resolveClickPoint(conn, sessionId, cur1.backendDOMNodeId, signal);
          if (!pt1) reject("DOWNLOAD");
          await dispatchClick(pt1, false);
          await sleep(180, undefined, { signal });
          await refresh();
          if (live(node)?.AXExpanded === true) return true;
          const cur2 = assertLiveTarget(node);
          signal?.throwIfAborted();
          try {
            await conn.send("DOM.focus", { backendNodeId: cur2.backendDOMNodeId }, { sessionId, timeoutMs: 5_000, signal });
          } catch (err) {
            if (signal?.aborted || err?.name === "AbortError") throw err;
          }
          signal?.throwIfAborted();
          await conn.send(
            "Input.dispatchKeyEvent",
            { type: "rawKeyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 },
            { sessionId, timeoutMs: 5_000, signal }
          );
          await conn.send(
            "Input.dispatchKeyEvent",
            { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 },
            { sessionId, timeoutMs: 5_000, signal }
          );
          await sleep(150, undefined, { signal });
          await refresh();
          return true;
        }

        async function cancelMenu() {
          await conn.send(
            "Input.dispatchKeyEvent",
            { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 },
            { sessionId, timeoutMs: 5_000, signal }
          );
          await conn.send(
            "Input.dispatchKeyEvent",
            { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 },
            { sessionId, timeoutMs: 5_000, signal }
          );
          return true;
        }

        async function setDraft(node, text) {
          const fresh = assertLiveTarget(node);
          if (fresh.AXRole !== "AXTextArea") reject("INPUT");
          return await setTextareaDraft(conn, sessionId, fresh.backendDOMNodeId, text, signal);
        }

        return musicSession(q, {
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
            await sleep(seconds * 1000, undefined, { signal });
            await refresh();
          },
          press,
          cancelMenu,
          expand,
          setDraft,
          beforeDownload: async () => {
            if (armed || q.op !== "download" || !arm) reject("DOWNLOAD");
            await arm();
            armed = true;
            await refresh();
            return true;
          },
        });
      }, signal);
    } catch (err) {
      if (
        (!err?.code && !err?.macCode && err?.name !== "AbortError") ||
        (conn && typeof conn.isOpen === "function" && !conn.isOpen())
      ) {
        try { cdp?.close?.(); } catch {}
      }
      if (attempted) return { error: "UNCERTAIN" };
      signal?.throwIfAborted();
      if (err?.detailed && err?.macCode) throw err;
      return { error: err?.code || err?.macCode || "PAGE", preflight: true };
    }
  });
}
