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
const SEND_LABEL_RE = /^(?:Send message|发送消息|傳送訊息)$/i;

function isValidMusicUrl(url) {
  return typeof url === "string" && MUSIC_SESSION_RE.test(url) && (!url.includes("?") || url.endsWith("?t=true"));
}

function reject(code) {
  throw Object.assign(new Error(code), { code });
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

export async function collectMusicDomMarkers(conn, sessionId, signal) {
  const songDomIds = new Map();
  const announcerDomIds = new Set();
  try {
    const docRes = await conn.send("DOM.getDocument", { depth: 0 }, { sessionId, timeoutMs: 5_000, signal });
    const rootId = docRes?.root?.nodeId;
    if (!rootId) return { songDomIds, announcerDomIds };
    const [songRes, announcerRes] = await Promise.all([
      conn.send(
        "DOM.querySelectorAll",
        { nodeId: rootId, selector: '[id^="song-"]' },
        { sessionId, timeoutMs: 5_000, signal }
      ),
      conn.send(
        "DOM.querySelectorAll",
        { nodeId: rootId, selector: "#__next-route-announcer__" },
        { sessionId, timeoutMs: 5_000, signal }
      ),
    ]);
    const songNodeIds = Array.isArray(songRes?.nodeIds) ? songRes.nodeIds.slice(-200) : [];
    const announcerNodeIds = Array.isArray(announcerRes?.nodeIds) ? announcerRes.nodeIds.slice(0, 10) : [];
    for (const nodeId of new Set([...announcerNodeIds, ...songNodeIds])) {
      const desc = await conn.send("DOM.describeNode", { nodeId, depth: 0 }, { sessionId, timeoutMs: 3_000, signal }).catch(() => null);
      const node = desc?.node;
      const backendId = node?.backendNodeId;
      if (!Number.isInteger(backendId) || backendId <= 0 || !Array.isArray(node?.attributes)) continue;
      for (let i = 0; i + 1 < node.attributes.length; i += 2) {
        if (node.attributes[i] !== "id") continue;
        const val = String(node.attributes[i + 1] || "");
        if (val.startsWith("song-")) songDomIds.set(backendId, val);
        else if (val === "__next-route-announcer__") announcerDomIds.add(backendId);
        break;
      }
    }
  } catch {
    signal?.throwIfAborted();
  }
  return { songDomIds, announcerDomIds };
}

async function resolveClickPoint(conn, sessionId, backendNodeId, signal) {
  const resolved = await conn.send("DOM.resolveNode", { backendNodeId }, { sessionId, timeoutMs: 5_000, signal });
  const objectId = resolved?.object?.objectId;
  if (!objectId) return null;
  try {
    const reply = await conn.send(
      "Runtime.callFunctionOn",
      {
        objectId,
        functionDeclaration: `function() {
          if (!this || !this.isConnected || this.disabled || this.getAttribute?.("aria-disabled") === "true") return null;
          this.scrollIntoView?.({ block: "center", inline: "center" });
          const r = this.getBoundingClientRect?.();
          if (!r || r.width <= 0 || r.height <= 0) return null;
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        }`,
        returnByValue: true,
      },
      { sessionId, timeoutMs: 5_000, signal }
    );
    const pt = reply?.result?.value;
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null;
    return pt;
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

        async function refresh() {
          signal?.throwIfAborted();
          const liveTabs = await cdp.listTabs(conn, signal);
          const current = liveTabs.find((t) => t.id === tab.id);
          const currentUrl = current?.url || "";
          if (!current || currentUrl !== ref.url) reject("CHANGED");

          const [axRes, markers] = await Promise.all([
            conn.send("Accessibility.getFullAXTree", {}, { sessionId, timeoutMs: 12_000, signal }),
            collectMusicDomMarkers(conn, sessionId, signal),
          ]);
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

        async function dispatchClick(pt, isSend) {
          try {
            if (typeof cdp.dispatchTrustedClick === "function") {
              await cdp.dispatchTrustedClick(conn, sessionId, pt, signal);
            } else {
              await conn.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y }, { sessionId, timeoutMs: 5_000, signal });
              await conn.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", buttons: 1, clickCount: 1 }, { sessionId, timeoutMs: 5_000, signal });
              await conn.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", buttons: 0, clickCount: 1 }, { sessionId, timeoutMs: 5_000, signal });
            }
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

        async function press(node) {
          const fresh = assertLiveTarget(node);
          const isSend = SEND_LABEL_RE.test(fresh.name);
          if (isSend) {
            if (attempted || q.op !== "confirmSend" || q.approvedOnce !== true || !(q.expiresAt > now())) {
              reject("APPROVAL");
            }
          }
          if (isMp3MenuTarget(fresh) && !armed) reject("DOWNLOAD");
          const pt = await resolveClickPoint(conn, sessionId, fresh.backendDOMNodeId, signal);
          if (!pt) reject(isSend ? "INPUT" : "CONTROL");
          if (isSend) attempted = true;
          await dispatchClick(pt, isSend);
          return true;
        }

        async function expand(node) {
          const fresh = assertLiveTarget(node);
          const pt = await resolveClickPoint(conn, sessionId, fresh.backendDOMNodeId, signal);
          if (!pt) reject("DOWNLOAD");
          await conn.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y }, { sessionId, timeoutMs: 5_000, signal });
          await sleep(60, undefined, { signal });
          await dispatchClick(pt, false);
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
