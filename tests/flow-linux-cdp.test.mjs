import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import {
  createCdpFlowDriver,
  detectLinuxCdpTargets,
  isSnapChromium,
  openCdpConnection,
  parseCdpEndpoint,
  readDevToolsActivePort,
  resolveManagedProfileDir,
} from "../src/engines/flow-cdp-driver.mjs";
import { createMacFlow } from "../src/engines/flow-mac.mjs";
import { macProjectBookmark } from "../src/engines/flow-mac-start.mjs";
import { macReceipt } from "../src/engines/flow-receipt.mjs";
import { buildMusicAxTree, collectMusicDomMarkers, createMusicCdp } from "../src/engines/flow-music-cdp.mjs";

const REPO_ROOT = fileURLToPath(new URL("../", import.meta.url));

const PROJECT_URL = "https://flow.google.com/project/11111111-2222-3333-4444-555555555555";
const MUSIC_URL = "https://www.flowmusic.app/session/11111111-2222-3333-4444-555555555555";
const SONG_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

test("parseCdpEndpoint accepts only localhost WS URLs and valid numeric ports", () => {
  assert.deepEqual(
    parseCdpEndpoint("ws://127.0.0.1:9222/devtools/browser/abc-123"),
    { wsUrl: "ws://127.0.0.1:9222/devtools/browser/abc-123", port: 9222 }
  );
  assert.deepEqual(
    parseCdpEndpoint("ws://localhost:41234/devtools/browser/id_1"),
    { wsUrl: "ws://127.0.0.1:41234/devtools/browser/id_1", port: 41234 }
  );
  assert.deepEqual(parseCdpEndpoint("9222"), { port: 9222 });
  for (const bad of [
    "",
    "0",
    "99999",
    "ws://example.com:9222/devtools/browser/abc",
    "wss://127.0.0.1:9222/devtools/browser/abc",
    "http://127.0.0.1:9222",
    "ws://127.0.0.1:9222/devtools/page/abc",
  ]) {
    assert.equal(parseCdpEndpoint(bad), null, `expected rejection for ${bad}`);
  }
});

test("readDevToolsActivePort and detectLinuxCdpTargets parse port files and prefer Craft Flow profile", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-cdp-port-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const profileDir = path.join(tmp, "cdp-profile");
  fs.mkdirSync(profileDir, { recursive: true });
  const portFile = path.join(profileDir, "DevToolsActivePort");
  fs.writeFileSync(portFile, "43210\n/devtools/browser/test-uuid-1\n");

  const parsed = readDevToolsActivePort(portFile);
  assert.equal(parsed.port, 43210);
  assert.equal(parsed.wsUrl, "ws://127.0.0.1:43210/devtools/browser/test-uuid-1");

  // Reject bad paths (.., query strings, whitespace, non-browser path) and bad ports
  for (const [label, content] of [
    ["traversal", "43210\n/devtools/browser/abc/../page/1\n"],
    ["query", "43210\n/devtools/browser/abc?a=1\n"],
    ["space", "43210\n/devtools/browser/abc def\n"],
    ["leading-space", "43210\n /devtools/browser/abc\n"],
    ["wrong-prefix", "43210\n/devtools/page/abc\n"],
    ["bad-port", "99999\n/devtools/browser/abc\n"],
    ["extra-lines", "43210\n/devtools/browser/abc\nextra\n"],
  ]) {
    const badFile = path.join(tmp, `bad-${label}`);
    fs.writeFileSync(badFile, content);
    assert.equal(readDevToolsActivePort(badFile), null, `expected null for ${label}`);
  }

  // Port-only DevToolsActivePort still resolves port cleanly
  const portOnlyFile = path.join(tmp, "port-only");
  fs.writeFileSync(portOnlyFile, "43210\n");
  assert.deepEqual(readDevToolsActivePort(portOnlyFile), { port: 43210, source: portOnlyFile });

  const origCdp = process.env.CRAFT_FLOW_CHROME_CDP;
  const origAlt = process.env.CRAFT_FLOW_CDP;
  const origXdg = process.env.XDG_CONFIG_HOME;
  delete process.env.CRAFT_FLOW_CHROME_CDP;
  delete process.env.CRAFT_FLOW_CDP;
  const xdgTmp = path.join(tmp, "xdg");
  fs.mkdirSync(path.join(xdgTmp, "microsoft-edge-dev"), { recursive: true });
  fs.writeFileSync(path.join(xdgTmp, "microsoft-edge-dev", "DevToolsActivePort"), "43211\n/devtools/browser/edge-dev-1\n");
  process.env.XDG_CONFIG_HOME = xdgTmp;
  try {
    const found = detectLinuxCdpTargets(tmp);
    assert.equal(found.length, 2);
    assert.equal(found[0].wsUrl, "ws://127.0.0.1:43210/devtools/browser/test-uuid-1");
    assert.equal(found[1].wsUrl, "ws://127.0.0.1:43211/devtools/browser/edge-dev-1");
  } finally {
    if (origCdp === undefined) delete process.env.CRAFT_FLOW_CHROME_CDP;
    else process.env.CRAFT_FLOW_CHROME_CDP = origCdp;
    if (origAlt === undefined) delete process.env.CRAFT_FLOW_CDP;
    else process.env.CRAFT_FLOW_CDP = origAlt;
    if (origXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = origXdg;
  }
});

function createFakeWsClass(handler) {
  let instances = 0;
  class FakeWebSocket {
    constructor(url) {
      instances++;
      this.url = url;
      this.readyState = 0;
      this.listeners = new Map();
      queueMicrotask(() => {
        this.readyState = 1;
        this._emit("open", {});
      });
    }
    addEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    _emit(type, ev) {
      for (const fn of this.listeners.get(type) || []) fn(ev);
    }
    send(raw) {
      const req = JSON.parse(raw);
      Promise.resolve()
        .then(() => handler(req))
        .then(
          (result) => {
            if (this.readyState === 1) {
              this._emit("message", { data: JSON.stringify({ id: req.id, result }) });
            }
          },
          (err) => {
            if (this.readyState === 1) {
              this._emit("message", { data: JSON.stringify({ id: req.id, error: { message: err?.message || String(err) } }) });
            }
          }
        );
    }
    close() {
      this.readyState = 3;
      this._emit("close", {});
    }
  }
  return { FakeWebSocket, getInstances: () => instances };
}

test("openCdpConnection validates loopback endpoints, normalizes localhost, handles pre-aborted send, and guards late open", async () => {
  let constructed = 0;
  const { FakeWebSocket } = createFakeWsClass((req) => {
    if (req.method === "Target.getTargets") return { targetInfos: [] };
    throw new Error("unknown");
  });
  class CountingWs extends FakeWebSocket {
    constructor(url) {
      constructed++;
      super(url);
    }
  }

  for (const bad of [
    "ws://example.com:9222/devtools/browser/x",
    "wss://127.0.0.1:9222/devtools/browser/x",
    "ws://127.0.0.1:99999/devtools/browser/x",
    "ws://127.0.0.1:9222/devtools/browser/x?foo=1",
    "ws://127.0.0.1:9222/devtools/browser/../page/1",
    "http://127.0.0.1:9222/json/version",
  ]) {
    await assert.rejects(() => openCdpConnection(bad, { WebSocketImpl: CountingWs }), /Invalid CDP WebSocket endpoint/);
  }
  assert.equal(constructed, 0);

  const conn = await openCdpConnection("ws://localhost:9222/devtools/browser/x", { WebSocketImpl: CountingWs });
  assert.equal(conn.wsUrl, "ws://127.0.0.1:9222/devtools/browser/x");
  assert.equal(conn.isOpen(), true);
  assert.deepEqual(await conn.send("Target.getTargets"), { targetInfos: [] });

  // Pre-aborted reqSignal returns a rejected Promise (never throws synchronously)
  const ac = new AbortController();
  ac.abort(new Error("pre-aborted"));
  const sendPromise = conn.send("Target.getTargets", {}, { signal: ac.signal });
  assert.ok(sendPromise instanceof Promise);
  await assert.rejects(() => sendPromise, /pre-aborted/);

  conn.close();
  assert.equal(conn.isOpen(), false);
  await assert.rejects(() => conn.send("Target.getTargets"), /closed/);

  // Late "open" after connect abort closes the underlying socket cleanly
  let lateCloseCount = 0;
  let fireOpen;
  class DelayedWs {
    constructor() {
      this.readyState = 0;
      this.listeners = new Map();
      fireOpen = () => {
        this.readyState = 1;
        for (const fn of this.listeners.get("open") || []) fn({});
      };
    }
    addEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    close() {
      lateCloseCount++;
      this.readyState = 3;
    }
  }
  const connectAc = new AbortController();
  const pendingConn = openCdpConnection("ws://127.0.0.1:9222/devtools/browser/late", { WebSocketImpl: DelayedWs, signal: connectAc.signal });
  connectAc.abort(new Error("cancelled"));
  await assert.rejects(() => pendingConn, /cancelled/);
  const closesBeforeLateOpen = lateCloseCount;
  fireOpen();
  assert.equal(lateCloseCount, closesBeforeLateOpen + 1);
});

test("createCdpFlowDriver reuses one WebSocket, handles accounts/connect/submit trusted click, and stops on URL change", async () => {
  const calls = [];
  const tabs = [{ targetId: "t1", type: "page", url: PROJECT_URL, title: "Google Flow – Paper Boat", attached: false }];
  let pendingClickId = null;

  const { FakeWebSocket, getInstances } = createFakeWsClass((req) => {
    calls.push({ method: req.method, sessionId: req.sessionId, params: req.params });
    if (req.method === "Target.getTargets") return { targetInfos: tabs };
    if (req.method === "Target.attachToTarget") return { sessionId: "sess-1" };
    if (req.method === "Target.detachFromTarget") return {};
    if (req.method === "Target.activateTarget") return {};
    if (req.method === "Input.dispatchMouseEvent") return {};
    if (req.method === "Runtime.evaluate") {
      const expr = req.params.expression || "";
      if (expr.includes("data-craft-flow-confirm=")) {
        return { result: { value: { x: 420, y: 610 } } };
      }
      if (pendingClickId && expr.includes("__craftFlowClickAck_" + pendingClickId)) return { result: { value: "allowed" } };
      if (expr.includes('"op":"submit"')) {
        const m = expr.match(/"clickId":"([^"]+)"/);
        pendingClickId = m?.[1] || null;
        return {
          result: {
            value: {
              needsTrustedClick: true,
              clickId: pendingClickId,
              items: [{ title: "Boat", mode: "image" }],
            },
          },
        };
      }
      return {
        result: {
          value: {
            url: PROJECT_URL,
            layout: "classic",
            title: "Paper Boat",
            items: [{ title: "Boat", mode: "image" }],
            pending: 0,
          },
        },
      };
    }
    throw new Error("unexpected method: " + req.method);
  });

  const driver = createCdpFlowDriver({
    dataDir: os.tmpdir(),
    getBrowserBin: () => "/usr/bin/google-chrome-stable",
    detectTargets: () => [{ wsUrl: "ws://127.0.0.1:9222/devtools/browser/live", port: 9222 }],
    WebSocketImpl: FakeWebSocket,
    now: () => 1000,
  });

  assert.equal(await driver.support(), "ready");
  const acc = await driver.run({ op: "accounts" });
  assert.equal(acc.refs.length, 1);
  assert.equal(acc.refs[0].transport, "cdp");

  const conn = await driver.run({ op: "connect" });
  assert.equal(conn.ref.title, "Paper Boat");
  assert.equal(conn.ref.transport, "cdp");

  const sub = await driver.run({
    op: "submit",
    ref: conn.ref,
    mode: "image",
    prompt: "paper boat",
    expires: 5000,
    before: [{ title: "Boat", mode: "image" }],
  });
  assert.equal(sub.submitted, true);
  assert.ok(pendingClickId);

  const mouseEvents = calls.filter((c) => c.method === "Input.dispatchMouseEvent").map((c) => c.params.type);
  assert.deepEqual(mouseEvents, ["mouseMoved", "mousePressed", "mouseReleased"]);
  // Persistent connection: only ONE WebSocket opened across accounts + connect + submit.
  assert.equal(getInstances(), 1);

  // If tab URL changes before submit, refuse with CHANGED and never click.
  tabs[0].url = PROJECT_URL.replace("11111111", "99999999");
  await assert.rejects(
    driver.run({ op: "submit", ref: conn.ref, mode: "image", prompt: "x", expires: 5000 }),
    (err) => err.macCode === "CHANGED"
  );
  driver.close();
});

test("createCdpFlowDriver surfaces actionable errors for Chrome Allow consent timeout and multiple Flow project tabs", async () => {
  const consentDriver = createCdpFlowDriver({
    dataDir: os.tmpdir(),
    getBrowserBin: () => "/usr/bin/google-chrome-stable",
    detectTargets: () => [{ wsUrl: "ws://127.0.0.1:9222/devtools/browser/live", port: 9222, source: "/home/user/.config/google-chrome/DevToolsActivePort" }],
    connect: async () => {
      throw new Error("CDP connection timeout");
    },
  });
  await assert.rejects(consentDriver.run({ op: "connect" }), (err) => {
    assert.equal(err.macCode, "CONNECT");
    assert.match(err.message, /允许远程调试/);
    return true;
  });
  assert.equal(consentDriver.wasConsentTimeout(), true);

  const multiTabs = [
    { targetId: "t1", type: "page", url: PROJECT_URL, title: "Google Flow - A", attached: false },
    { targetId: "t2", type: "page", url: PROJECT_URL.replace("11111111", "22222222"), title: "Google Flow - B", attached: false },
  ];
  const { FakeWebSocket } = createFakeWsClass((req) => {
    if (req.method === "Target.getTargets") return { targetInfos: multiTabs };
    throw new Error("unexpected: " + req.method);
  });
  const multiDriver = createCdpFlowDriver({
    dataDir: os.tmpdir(),
    getBrowserBin: () => "/usr/bin/google-chrome-stable",
    detectTargets: () => [{ wsUrl: "ws://127.0.0.1:9222/devtools/browser/multi", port: 9222 }],
    WebSocketImpl: FakeWebSocket,
  });
  await assert.rejects(multiDriver.run({ op: "connect" }), (err) => {
    assert.equal(err.macCode, "CONNECT");
    assert.match(err.message, /多个 Google Flow/);
    return true;
  });
  multiDriver.close();
});

function ax(nodeId, role, { name = "", value, backendDOMNodeId, ignored = false, childIds = [], properties = [] } = {}) {
  return {
    nodeId,
    ignored,
    role: { type: "role", value: role },
    name: { type: "computedString", value: name },
    ...(value !== undefined ? { value: { type: "string", value } } : {}),
    ...(backendDOMNodeId ? { backendDOMNodeId } : {}),
    childIds,
    properties,
  };
}

function prop(name, value) {
  return { name, value: { value } };
}

test("buildMusicAxTree normalizes ignored wrappers, preserves song-* IDs, maps popups, and dismisses idle/announcer alerts only", () => {
  const nodes = [
    ax("1", "RootWebArea", { childIds: ["2", "3", "4", "5", "6", "7"] }),
    ax("2", "generic", { ignored: true, childIds: ["2a"] }),
    ax("2a", "link", { name: "Profile", backendDOMNodeId: 101, properties: [prop("url", "https://www.flowmusic.app/alice")] }),
    ax("3", "generic", { ignored: true, backendDOMNodeId: 202, childIds: ["3a"] }),
    ax("3a", "button", { name: "More options for Boat", backendDOMNodeId: 203, properties: [prop("expanded", false)] }),
    ax("4", "alert", { name: "", backendDOMNodeId: 301 }),
    ax("5", "alert", { name: "Google Flow Music", backendDOMNodeId: 302 }),
    ax("6", "alert", { name: "Billing paused", backendDOMNodeId: 303 }),
    ax("7", "textbox", { name: "Secret", backendDOMNodeId: 401, properties: [prop("inputType", "password")] }),
  ];

  const { doc, index } = buildMusicAxTree(nodes, {
    docId: "tab-1",
    docUrl: MUSIC_URL,
    songDomIds: new Map([[202, `song-${SONG_ID}`]]),
    announcerDomIds: new Set([302]),
  });

  assert.equal(doc.url, MUSIC_URL);
  assert.equal(index.get("dom-101").AXRole, "AXLink");
  assert.equal(index.get("dom-101").url, "https://www.flowmusic.app/alice");
  assert.equal(index.get("dom-202").AXDOMIdentifier, `song-${SONG_ID}`);
  assert.equal(index.get("dom-203").AXRole, "AXPopUpButton");
  assert.equal(index.get("dom-203").AXExpanded, false);
  // Idle empty alert & Next.js route announcer normalized to AXStaticText
  assert.equal(index.get("dom-301").AXRole, "AXStaticText");
  assert.equal(index.get("dom-302").AXRole, "AXStaticText");
  // Real alert with content MUST remain AXAlert
  assert.equal(index.get("dom-303").AXRole, "AXAlert");
  // Password input MUST be excluded
  assert.equal(index.has("dom-401"), false);
});

test("createMusicCdp drives inspect, draft, confirmSend trusted click, and armed MP3 download over one persistent WebSocket", async () => {
  const promptText = "Warm analog marimba in 6/8";
  const state = {
    draft: "",
    panel: null, // null | "settings" | "producer" | "song-menu" | "download-sub"
    sent: false,
    downloaded: false,
    url: MUSIC_URL,
  };
  const mouseEvents = [];
  const keyEvents = [];

  function buildCurrentAx() {
    const rootKids = ["prof", "prod", "sett", "composer-outer", "announcer"];
    const list = [
      ax("root", "RootWebArea", { childIds: rootKids }),
      ax("prof", "link", { name: "Profile", backendDOMNodeId: 10, properties: [prop("url", "https://www.flowmusic.app/alice")] }),
      ax("prod", "button", { name: "Producer settings", backendDOMNodeId: 11 }),
      ax("sett", "button", { name: "Settings menu", backendDOMNodeId: 12 }),
      ax("composer-outer", "generic", { backendDOMNodeId: 13, childIds: ["composer-box"] }),
      ax("composer-box", "generic", { backendDOMNodeId: 14, childIds: ["chat", "add-media", "send-btn"] }),
      ax("chat", "textbox", { name: "Chat message", value: state.draft, backendDOMNodeId: 15 }),
      ax("add-media", "button", { name: "Add audio or image", backendDOMNodeId: 16, properties: [prop("expanded", false)] }),
      ax("send-btn", "button", {
        name: "Send message",
        backendDOMNodeId: 17,
        properties: state.draft ? [] : [prop("disabled", true)],
      }),
      ax("announcer", "alert", { name: "", backendDOMNodeId: 18 }),
    ];

    if (state.sent) {
      rootKids.splice(3, 0, "msg-turn", "song-wrap", "disclaimer");
      list.push(
        ax("msg-turn", "generic", { backendDOMNodeId: 30, childIds: ["msg-txt", "msg-copy", "msg-more"] }),
        ax("msg-txt", "StaticText", { name: promptText, backendDOMNodeId: 31 }),
        ax("msg-copy", "button", { name: "Copy message", backendDOMNodeId: 32 }),
        ax("msg-more", "button", { name: "More actions", backendDOMNodeId: 33 }),
        ax("song-wrap", "generic", { backendDOMNodeId: 40, childIds: ["song-card", "react-btn", "reply-btn"] }),
        ax("song-card", "generic", { backendDOMNodeId: 41, childIds: ["play-btn"] }),
        ax("play-btn", "button", { name: "Play Paper Boat", backendDOMNodeId: 42, childIds: ["song-link", "song-dur", "remix-btn", "song-more"] }),
        ax("song-link", "link", { name: "Paper Boat", backendDOMNodeId: 43, properties: [prop("url", `https://www.flowmusic.app/song/${SONG_ID}`)] }),
        ax("song-dur", "StaticText", { name: "01:30 • Lyria 4", backendDOMNodeId: 44 }),
        ax("remix-btn", "button", { name: "Remix Paper Boat", backendDOMNodeId: 45 }),
        ax("song-more", "button", { name: "More options for Paper Boat", backendDOMNodeId: 46, properties: [prop("expanded", state.panel === "song-menu" || state.panel === "download-sub")] }),
        ax("react-btn", "button", { name: "React", backendDOMNodeId: 47 }),
        ax("reply-btn", "button", { name: "Reply to message", backendDOMNodeId: 48 }),
        ax("disclaimer", "StaticText", { name: "Producer is AI and can make mistakes.", backendDOMNodeId: 49 })
      );
    }

    if (state.panel === "settings") {
      rootKids.push("menu-settings");
      list.push(
        ax("menu-settings", "menu", { name: "Settings menu", backendDOMNodeId: 60, childIds: ["m-cred", "m-plan"] }),
        ax("m-cred", "menuitem", { name: "120 credits", backendDOMNodeId: 61 }),
        ax("m-plan", "menuitem", { name: "alice PLUS", backendDOMNodeId: 62 })
      );
    } else if (state.panel === "producer") {
      rootKids.push("dlg-prod");
      list.push(
        ax("dlg-prod", "dialog", { name: "Producer settings", backendDOMNodeId: 70, childIds: ["m-model", "m-close"] }),
        ax("m-model", "combobox", { name: "Music model, Lyria 4", backendDOMNodeId: 71 }),
        ax("m-close", "button", { name: "Close", backendDOMNodeId: 72 })
      );
    } else if (state.panel === "song-menu" || state.panel === "download-sub") {
      rootKids.push("menu-song");
      const menuKids = ["mi-dl"];
      if (state.panel === "download-sub") menuKids.push("sub-dl");
      list.push(
        ax("menu-song", "menu", { name: "More options for Paper Boat", backendDOMNodeId: 80, childIds: menuKids }),
        ax("mi-dl", "menuitem", { name: "Download", backendDOMNodeId: 81, properties: [prop("expanded", state.panel === "download-sub")] })
      );
      if (state.panel === "download-sub") {
        list.push(
          ax("sub-dl", "menu", { name: "Download", backendDOMNodeId: 82, childIds: ["mi-wav", "mi-mp3"] }),
          ax("mi-wav", "menuitem", { name: "WAV", backendDOMNodeId: 83 }),
          ax("mi-mp3", "menuitem", { name: "MP3", backendDOMNodeId: 84 })
        );
      }
    }
    return list;
  }

  const coordsByBackend = new Map([
    [11, { x: 110, y: 110 }],
    [12, { x: 120, y: 120 }],
    [17, { x: 170, y: 170 }],
    [46, { x: 460, y: 460 }],
    [72, { x: 720, y: 720 }],
    [81, { x: 810, y: 810 }],
    [84, { x: 840, y: 840 }],
  ]);

  const { FakeWebSocket, getInstances } = createFakeWsClass((req) => {
    const m = req.method;
    const p = req.params || {};
    if (m === "Target.getTargets") {
      return { targetInfos: [{ targetId: "mtab1", type: "page", url: state.url, title: "Google Flow Music", attached: false }] };
    }
    if (m === "Target.attachToTarget") return { sessionId: "msess-1" };
    if (m === "Target.detachFromTarget") return {};
    if (m === "Accessibility.getFullAXTree") return { nodes: buildCurrentAx() };
    if (m === "DOM.getDocument") return { root: { nodeId: 1 } };
    if (m === "DOM.querySelectorAll") return { nodeIds: state.sent ? [410, 180] : [180] };
    if (m === "DOM.describeNode") {
      if (p.nodeId === 410) return { node: { backendNodeId: 41, attributes: ["id", `song-${SONG_ID}`] } };
      return { node: { backendNodeId: 18, attributes: ["id", "__next-route-announcer__"] } };
    }
    if (m === "DOM.resolveNode") return { object: { objectId: `obj-${p.backendNodeId}` } };
    if (m === "Runtime.releaseObject") return {};
    if (m === "Runtime.callFunctionOn") {
      const bid = Number(String(p.objectId || "").replace("obj-", ""));
      if (Array.isArray(p.arguments) && p.arguments.length === 1) {
        if (bid === 15 && state.draft === "") {
          state.draft = p.arguments[0].value;
          return { result: { value: true } };
        }
        return { result: { value: false } };
      }
      const pt = coordsByBackend.get(bid);
      return { result: { value: pt || { x: 50, y: 50 } } };
    }
    if (m === "Input.dispatchMouseEvent") {
      mouseEvents.push({ type: p.type, x: p.x, y: p.y });
      if (p.type === "mouseReleased") {
        if (p.x === 120) state.panel = "settings";
        else if (p.x === 110) state.panel = "producer";
        else if (p.x === 720) state.panel = null;
        else if (p.x === 170) { state.sent = true; state.draft = ""; }
        else if (p.x === 460) state.panel = "song-menu";
        else if (p.x === 810) state.panel = "download-sub";
        else if (p.x === 840) { state.downloaded = true; state.panel = null; }
      }
      return {};
    }
    if (m === "Input.dispatchKeyEvent") {
      keyEvents.push({ type: p.type, key: p.key });
      if (p.key === "Escape" && p.type === "keyUp") state.panel = null;
      return {};
    }
    throw new Error("unexpected CDP music method: " + m);
  });

  const cdp = createCdpFlowDriver({
    dataDir: os.tmpdir(),
    getBrowserBin: () => "/usr/bin/google-chrome-stable",
    detectTargets: () => [{ wsUrl: "ws://127.0.0.1:9222/devtools/browser/music-live", port: 9222 }],
    WebSocketImpl: FakeWebSocket,
    now: () => 1000,
  });
  const music = createMusicCdp({ cdp, sleep: async () => {}, now: () => 1000 });

  const info = await music({ op: "inspect" });
  assert.equal(info.profile, "alice");
  assert.equal(info.model, "Lyria 4");
  assert.equal(info.credits, 120);
  assert.equal(info.plan, "PLUS");
  assert.equal(info.ref.window, "linux-cdp");
  assert.ok(keyEvents.some((e) => e.key === "Escape"));

  const drafted = await music({ ...info, op: "draft", prompt: promptText });
  assert.equal(drafted.drafted, true);
  assert.equal(state.draft, promptText);

  const sent = await music({
    ...drafted,
    op: "confirmSend",
    prompt: promptText,
    approvedOnce: true,
    expiresAt: Date.now() + 60_000,
  });
  assert.equal(sent.sent, true);
  assert.equal(state.sent, true);
  assert.ok(mouseEvents.some((e) => e.type === "mouseReleased" && e.x === 170));

  const review = await music({ ...info, op: "reviewExisting" });
  assert.deepEqual(review.candidate, { id: SONG_ID, title: "Paper Boat", durationSec: 90 });

  let armedCalls = 0;
  const dl = await music(
    { ...info, op: "download", promptHash: review.promptHash, candidate: review.candidate },
    undefined,
    async () => { armedCalls++; }
  );
  assert.equal(dl.downloaded, true);
  assert.equal(armedCalls, 1);
  assert.equal(state.downloaded, true);
  // Single persistent browser WebSocket reused across all Flow Music ops!
  assert.equal(getInstances(), 1);

  // URL change on a pinned op must fail closed with CHANGED.
  state.url = MUSIC_URL.replace("11111111", "99999999");
  await assert.rejects(music({ ...info, op: "reviewExisting" }), (err) => err.macCode === "CHANGED");
  cdp.close();
});

test("createMusicCdp surfaces actionable errors for tracking query params, multiple tabs, and Chrome Allow timeout", async () => {
  const dirtyUrl = `${MUSIC_URL}?gad_source=1&gclid=test123`;
  const mockTabs = [{ targetId: "t1", type: "page", url: dirtyUrl, title: "Google Flow Music", attached: false }];
  const fakeCdp = {
    attachExisting: async () => ({}),
    listTabs: async () => mockTabs,
    wasConsentTimeout: () => false,
  };
  const music = createMusicCdp({ cdp: fakeCdp });
  await assert.rejects(music({ op: "locate" }), (err) => {
    assert.equal(err.macCode, "CONNECT");
    assert.equal(err.beforeSend, true);
    assert.match(err.message, /gclid|额外链接参数/);
    return true;
  });

  // Multiple clean Flow Music tabs -> explicit multi-tab hint
  mockTabs.length = 0;
  mockTabs.push(
    { targetId: "t1", type: "page", url: MUSIC_URL, title: "Google Flow Music", attached: false },
    { targetId: "t2", type: "page", url: MUSIC_URL, title: "Google Flow Music", attached: false }
  );
  await assert.rejects(music({ op: "locate" }), (err) => {
    assert.equal(err.macCode, "CONNECT");
    assert.match(err.message, /多个 Flow Music/);
    return true;
  });

  // Chrome 144+ Allow consent timeout -> explicit Allow hint
  const consentMusic = createMusicCdp({
    cdp: {
      attachExisting: async () => null,
      wasConsentTimeout: () => true,
    },
  });
  await assert.rejects(consentMusic({ op: "locate" }), (err) => {
    assert.equal(err.macCode, "CONNECT");
    assert.match(err.message, /允许远程调试/);
    return true;
  });
});

test("createCdpFlowDriver closes sockets on Target.getTargets failure, guards openMusic, and cleans up exit listener", async (t) => {
  const baselineExitListeners = process.listenerCount("exit");

  // 1. attachExisting closes leaked socket when Target.getTargets rejects
  let attachClosed = 0;
  const attachDriver = createCdpFlowDriver({
    dataDir: os.tmpdir(),
    getBrowserBin: () => "/usr/bin/google-chrome-stable",
    detectTargets: () => [{ wsUrl: "ws://127.0.0.1:9222/devtools/browser/fail", port: 9222 }],
    connect: async () => ({
      isOpen: () => true,
      send: async () => { throw new Error("CDP timeout: Target.getTargets"); },
      close() { attachClosed++; },
    }),
  });
  assert.equal(await attachDriver.attachExisting(), null);
  assert.equal(attachClosed, 1);
  assert.equal(process.listenerCount("exit"), baselineExitListeners);
  attachDriver.close();

  // 2. launchManaged closes leaked sockets on Target.getTargets failure across retries
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-launch-leak-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  let launchCloses = 0;
  let attempts = 0;
  let clock = 0;
  const launchDriver = createCdpFlowDriver({
    dataDir: tmp,
    getBrowserBin: () => "/usr/bin/google-chrome-stable",
    detectTargets: () => [],
    startProcess: () => {
      const profileDir = path.join(tmp, "cdp-profile");
      fs.mkdirSync(profileDir, { recursive: true });
      fs.writeFileSync(path.join(profileDir, "DevToolsActivePort"), "43222\n/devtools/browser/managed-1\n");
      return {
        once(ev, fn) { if (ev === "spawn") queueMicrotask(fn); },
        unref() {},
      };
    },
    connect: async () => {
      attempts++;
      return {
        isOpen: () => true,
        send: async (method) => {
          if (method === "Target.getTargets") {
            if (attempts < 3) throw new Error("not ready yet");
            return { targetInfos: [{ targetId: "m1", type: "page", url: "https://flow.google.com/", title: "Flow" }] };
          }
          return {};
        },
        close() { launchCloses++; },
      };
    },
    sleep: async () => { clock += 200; },
    now: () => clock,
  });
  await launchDriver.open(false);
  assert.equal(attempts, 3);
  assert.equal(launchCloses, 2);
  assert.equal(process.listenerCount("exit"), baselineExitListeners + 1);
  launchDriver.close();
  assert.equal(launchCloses, 3);
  assert.equal(process.listenerCount("exit"), baselineExitListeners);

  // 3. openMusic drops a wedged active connection on failure so next attempt reconnects
  let musicCloses = 0;
  let musicConnects = 0;
  const musicDriverInstance = createCdpFlowDriver({
    dataDir: tmp,
    getBrowserBin: () => "/usr/bin/google-chrome-stable",
    detectTargets: () => [{ wsUrl: "ws://127.0.0.1:9222/devtools/browser/m", port: 9222 }],
    connect: async () => {
      const id = ++musicConnects;
      return {
        isOpen: () => true,
        send: async (method) => {
          if (method === "Target.getTargets") return { targetInfos: [] };
          if (method === "Target.createTarget") {
            if (id === 1) throw new Error("CDP connection closed");
            return { targetId: "music-tab-2" };
          }
          return {};
        },
        close() { musicCloses++; },
      };
    },
  });
  await assert.rejects(() => musicDriverInstance.openMusic(), (err) => err.macCode === "CONNECT");
  assert.equal(musicCloses, 1);
  assert.equal(process.listenerCount("exit"), baselineExitListeners);
  await musicDriverInstance.openMusic();
  assert.equal(musicConnects, 2);
  assert.equal(process.listenerCount("exit"), baselineExitListeners + 1);
  musicDriverInstance.close();
  assert.equal(musicCloses, 2);
  assert.equal(process.listenerCount("exit"), baselineExitListeners);
});

test("createCdpFlowDriver.downloadsDirectory strips trailing slashes and rejects root, control chars, and non-normalized paths", async () => {
  const mk = (val) => createCdpFlowDriver({ dataDir: os.tmpdir(), defaultDownloads: () => val });
  assert.equal(await mk("/home/alice/Downloads/").downloadsDirectory(), "/home/alice/Downloads");
  assert.equal(await mk("/home/alice/Downloads///").downloadsDirectory(), "/home/alice/Downloads");

  for (const bad of [
    "/",
    "///",
    "",
    "relative/path",
    "/home/alice/../bob/Downloads",
    "/home/alice//Downloads",
    "/home/alice/Downloads\x00",
    "/home/alice/Downloads\n",
    "/home/alice/Downloads\x7f",
  ]) {
    await assert.rejects(
      () => mk(bad).downloadsDirectory(),
      (err) => err.macCode === "ORIGINAL",
      `expected ORIGINAL rejection for ${JSON.stringify(bad)}`
    );
  }
});

test("buildMusicAxTree terminates cleanly on cyclic AX nodes and preserves valid siblings", () => {
  const nodes = [
    ax("root", "RootWebArea", { childIds: ["ign-a", "grp-a", "valid-link"] }),
    ax("ign-a", "generic", { ignored: true, childIds: ["ign-b"] }),
    ax("ign-b", "generic", { ignored: true, childIds: ["ign-a"] }),
    ax("grp-a", "generic", { backendDOMNodeId: 10, childIds: ["grp-a", "root"] }),
    ax("valid-link", "link", { name: "Profile", backendDOMNodeId: 20, properties: [prop("url", "https://www.flowmusic.app/alice")] }),
  ];
  const { index } = buildMusicAxTree(nodes, { docId: "tab-cycle", docUrl: MUSIC_URL });
  assert.equal(index.get("dom-20")?.AXRole, "AXLink");
  assert.equal(index.get("dom-20")?.url, "https://www.flowmusic.app/alice");
});

test("collectMusicDomMarkers retains newest 200 songs plus #__next-route-announcer__ in long chats", async () => {
  const songIds = Array.from({ length: 225 }, (_, i) => i + 1);
  const announcerNodeId = 9999;
  const conn = {
    async send(method, params) {
      if (method === "DOM.getDocument") return { root: { nodeId: 1 } };
      if (method === "DOM.querySelectorAll") {
        if (params.selector === '[id^="song-"]') return { nodeIds: songIds };
        if (params.selector === "#__next-route-announcer__") return { nodeIds: [announcerNodeId] };
        return { nodeIds: [] };
      }
      if (method === "DOM.describeNode") {
        if (params.nodeId === announcerNodeId) {
          return { node: { backendNodeId: 5000, attributes: ["id", "__next-route-announcer__"] } };
        }
        return { node: { backendNodeId: 1000 + params.nodeId, attributes: ["id", `song-${params.nodeId}`] } };
      }
      throw new Error("unexpected: " + method);
    },
  };
  const { songDomIds, announcerDomIds } = await collectMusicDomMarkers(conn, "s1");
  assert.equal(songDomIds.size, 200);
  assert.equal(songDomIds.has(1001), false);
  assert.equal(songDomIds.has(1025), false);
  assert.equal(songDomIds.get(1026), "song-26");
  assert.equal(songDomIds.get(1225), "song-225");
  assert.equal(announcerDomIds.has(5000), true);
});

test("createMusicCdp closes CDP connection on unexpected transport errors and guards child-StaticText MP3 items", async () => {
  let closeCalls = 0;
  const fakeCdp = {
    attachExisting: async () => ({ isOpen: () => true }),
    listTabs: async () => { throw new Error("CDP timeout: Target.getTargets"); },
    close() { closeCalls++; },
  };
  const music = createMusicCdp({ cdp: fakeCdp });
  await assert.rejects(() => music({ op: "locate" }), (err) => err.macCode === "PAGE");
  assert.equal(closeCalls, 1);

  // Verify MP3 menu item with empty name + child AXStaticText("MP3") is still gated by armed state
  const promptText = "Child text MP3 test";
  const state = { panel: null };
  let mp3Clicks = 0;
  function buildChildMp3Ax() {
    const rootKids = ["prof", "prod", "sett", "msg-turn", "song-wrap", "disclaimer", "composer-outer"];
    const list = [
      ax("root", "RootWebArea", { childIds: rootKids }),
      ax("prof", "link", { name: "Profile", backendDOMNodeId: 10, properties: [prop("url", "https://www.flowmusic.app/alice")] }),
      ax("prod", "button", { name: "Producer settings", backendDOMNodeId: 11 }),
      ax("sett", "button", { name: "Settings menu", backendDOMNodeId: 12 }),
      ax("msg-turn", "generic", { backendDOMNodeId: 30, childIds: ["msg-txt", "msg-copy", "msg-more"] }),
      ax("msg-txt", "StaticText", { name: promptText, backendDOMNodeId: 31 }),
      ax("msg-copy", "button", { name: "Copy message", backendDOMNodeId: 32 }),
      ax("msg-more", "button", { name: "More actions", backendDOMNodeId: 33 }),
      ax("song-wrap", "generic", { backendDOMNodeId: 40, childIds: ["song-card", "react-btn", "reply-btn"] }),
      ax("song-card", "generic", { backendDOMNodeId: 41, childIds: ["play-btn"] }),
      ax("play-btn", "button", { name: "Play Paper Boat", backendDOMNodeId: 42, childIds: ["song-link", "song-dur", "remix-btn", "song-more"] }),
      ax("song-link", "link", { name: "Paper Boat", backendDOMNodeId: 43, properties: [prop("url", `https://www.flowmusic.app/song/${SONG_ID}`)] }),
      ax("song-dur", "StaticText", { name: "01:30 • Lyria 4", backendDOMNodeId: 44 }),
      ax("remix-btn", "button", { name: "Remix Paper Boat", backendDOMNodeId: 45 }),
      ax("song-more", "button", { name: "More options for Paper Boat", backendDOMNodeId: 46, properties: [prop("expanded", state.panel !== null)] }),
      ax("react-btn", "button", { name: "React", backendDOMNodeId: 47 }),
      ax("reply-btn", "button", { name: "Reply to message", backendDOMNodeId: 48 }),
      ax("disclaimer", "StaticText", { name: "Producer is AI and can make mistakes.", backendDOMNodeId: 49 }),
      ax("composer-outer", "generic", { backendDOMNodeId: 13, childIds: ["chat", "add-media", "send-btn"] }),
      ax("chat", "textbox", { name: "Chat message", value: "", backendDOMNodeId: 15 }),
      ax("add-media", "button", { name: "Add audio or image", backendDOMNodeId: 16, properties: [prop("expanded", false)] }),
      ax("send-btn", "button", { name: "Send message", backendDOMNodeId: 17, properties: [prop("disabled", true)] }),
    ];
    if (state.panel === "song-menu" || state.panel === "download-sub") {
      rootKids.push("menu-song");
      const menuKids = ["mi-dl"];
      if (state.panel === "download-sub") menuKids.push("sub-dl");
      list.push(
        ax("menu-song", "menu", { name: "More options for Paper Boat", backendDOMNodeId: 80, childIds: menuKids }),
        ax("mi-dl", "menuitem", { name: "Download", backendDOMNodeId: 81, properties: [prop("expanded", state.panel === "download-sub")] })
      );
      if (state.panel === "download-sub") {
        list.push(
          ax("sub-dl", "menu", { name: "Download", backendDOMNodeId: 82, childIds: ["mi-wav", "mi-mp3"] }),
          ax("mi-wav", "menuitem", { name: "WAV", backendDOMNodeId: 83 }),
          ax("mi-mp3", "menuitem", { name: "", backendDOMNodeId: 84, childIds: ["mi-mp3-txt"] }),
          ax("mi-mp3-txt", "StaticText", { name: "MP3", backendDOMNodeId: 85 })
        );
      }
    }
    return list;
  }
  const { FakeWebSocket } = createFakeWsClass((req) => {
    const m = req.method;
    const p = req.params || {};
    if (m === "Target.getTargets") return { targetInfos: [{ targetId: "mtab1", type: "page", url: MUSIC_URL, title: "Google Flow Music" }] };
    if (m === "Target.attachToTarget") return { sessionId: "msess-2" };
    if (m === "Target.detachFromTarget") return {};
    if (m === "Accessibility.getFullAXTree") return { nodes: buildChildMp3Ax() };
    if (m === "DOM.getDocument") return { root: { nodeId: 1 } };
    if (m === "DOM.querySelectorAll") return { nodeIds: p.selector === '[id^="song-"]' ? [410] : [] };
    if (m === "DOM.describeNode") return { node: { backendNodeId: 41, attributes: ["id", `song-${SONG_ID}`] } };
    if (m === "DOM.resolveNode") return { object: { objectId: `obj-${p.backendNodeId}` } };
    if (m === "Runtime.releaseObject") return {};
    if (m === "Runtime.callFunctionOn") {
      const bid = Number(String(p.objectId || "").replace("obj-", ""));
      return { result: { value: { x: bid * 10, y: bid * 10 } } };
    }
    if (m === "Input.dispatchMouseEvent") {
      if (p.type === "mouseReleased") {
        if (p.x === 460) state.panel = "song-menu";
        else if (p.x === 810) state.panel = "download-sub";
        else if (p.x === 840) { mp3Clicks++; state.panel = null; }
      }
      return {};
    }
    throw new Error("unexpected: " + m);
  });
  const childCdp = createCdpFlowDriver({
    dataDir: os.tmpdir(),
    getBrowserBin: () => "/usr/bin/google-chrome-stable",
    detectTargets: () => [{ wsUrl: "ws://127.0.0.1:9222/devtools/browser/child-mp3", port: 9222 }],
    WebSocketImpl: FakeWebSocket,
  });
  const childMusic = createMusicCdp({ cdp: childCdp, sleep: async () => {} });
  const rev = await childMusic({ op: "locate" });
  const found = await childMusic({ ...rev, op: "reviewExisting" });
  // When arm() fails, MP3 must NOT be clicked
  await assert.rejects(
    childMusic({ ...rev, op: "download", promptHash: found.promptHash, candidate: found.candidate }, undefined, async () => {
      throw Object.assign(new Error("DOWNLOAD"), { code: "DOWNLOAD" });
    }),
    (err) => err.macCode === "DOWNLOAD"
  );
  assert.equal(mp3Clicks, 0);
  // When arm() succeeds, child-StaticText MP3 item is clicked once
  state.panel = null;
  const dl = await childMusic({ ...rev, op: "download", promptHash: found.promptHash, candidate: found.candidate }, undefined, async () => {});
  assert.equal(dl.downloaded, true);
  assert.equal(mp3Clicks, 1);
  childCdp.close();
});

test("verify-linux.sh rejects invalid CRAFT_FLOW_CHROME_CDP ports cleanly without uncaught stack trace", {
  skip: process.platform !== "linux" || !fs.existsSync("/bin/bash"),
}, () => {
  const script = path.join(REPO_ROOT, "scripts/verify-linux.sh");
  for (const badCdp of [
    "ws://127.0.0.1:99999/devtools/browser/x",
    "99999",
    "0",
    "http://127.0.0.1:99999",
  ]) {
    const res = spawnSync("/bin/bash", [script, "--cdp"], {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        HOME: os.tmpdir(),
        CRAFT_FLOW_CHROME_PATH: process.execPath,
        CRAFT_FLOW_CHROME_CDP: badCdp,
      },
      timeout: 15_000,
    });
    assert.equal(res.status, 1, `expected exit 1 for ${badCdp}`);
    assert.match(res.stderr, /FAIL: CRAFT_FLOW_CHROME_CDP/);
    assert.doesNotMatch(res.stderr, /TypeError|Invalid URL/);
  }
});

test("isSnapChromium and resolveManagedProfileDir keep Snap and Flatpak managed profiles in sandbox-writable storage", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-snap-profile-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const fakeHome = path.join(tmp, "home-alice");
  const dataDir = path.join(fakeHome, ".gemini/antigravity/plugin_data/craft-flow");
  fs.mkdirSync(fakeHome, { recursive: true });

  // Ubuntu /usr/bin/chromium-browser transitional Snap wrapper
  const wrapperDir = path.join(tmp, "bin");
  fs.mkdirSync(wrapperDir, { recursive: true });
  const snapWrapper = path.join(wrapperDir, "chromium-browser");
  fs.writeFileSync(snapWrapper, "#!/bin/sh\nexec /snap/bin/chromium \"$@\"\n", { mode: 0o755 });
  assert.equal(isSnapChromium("/snap/bin/chromium"), true);
  assert.equal(isSnapChromium(snapWrapper), true);
  assert.equal(isSnapChromium("/usr/bin/google-chrome-stable", { realpath: () => "/opt/google/chrome/google-chrome" }), false);
  assert.equal(isSnapChromium("/usr/local/bin/chromium", { realpath: () => "/usr/bin/snap" }), true);

  // Native browser stays in dataDir/cdp-profile; Snap & Flatpak use sandbox-writable dirs
  assert.equal(
    resolveManagedProfileDir(dataDir, "/usr/bin/google-chrome-stable", { home: fakeHome, realpath: (p) => p }),
    path.join(dataDir, "cdp-profile")
  );
  assert.equal(
    resolveManagedProfileDir(dataDir, "/snap/bin/chromium", { home: fakeHome }),
    path.join(fakeHome, "snap/chromium/common/craft-flow-cdp-profile")
  );
  assert.equal(
    resolveManagedProfileDir(dataDir, snapWrapper, { home: fakeHome }),
    path.join(fakeHome, "snap/chromium/common/craft-flow-cdp-profile")
  );
  assert.equal(
    resolveManagedProfileDir(dataDir, "/var/lib/flatpak/exports/bin/com.google.Chrome", { home: fakeHome, realpath: (p) => p }),
    path.join(fakeHome, ".var/app/com.google.Chrome/config/craft-flow-cdp-profile")
  );
  assert.equal(resolveManagedProfileDir(null, "/snap/bin/chromium", { home: fakeHome }), null);

  // Hidden Snap folder (~/.snap/data/chromium/common) is used when standard ~/snap/chromium/common is absent
  const hiddenCommon = path.join(fakeHome, ".snap/data/chromium/common");
  fs.mkdirSync(hiddenCommon, { recursive: true });
  assert.equal(
    resolveManagedProfileDir(dataDir, "/snap/bin/chromium", { home: fakeHome }),
    path.join(hiddenCommon, "craft-flow-cdp-profile")
  );

  // Non-Snap chromium-browser wrapper, oversized binary, broken symlink, and relative/null home stay safe
  const nativeWrapperDir = path.join(tmp, "native-bin");
  fs.mkdirSync(nativeWrapperDir, { recursive: true });
  const nonSnapWrapper = path.join(nativeWrapperDir, "chromium-browser");
  fs.writeFileSync(nonSnapWrapper, "#!/bin/sh\nexec /usr/lib/chromium/chromium \"$@\"\n", { mode: 0o755 });
  assert.equal(isSnapChromium(nonSnapWrapper), false);
  const largeBinDir = path.join(tmp, "large-bin");
  fs.mkdirSync(largeBinDir, { recursive: true });
  const largeBin = path.join(largeBinDir, "chromium-browser");
  fs.writeFileSync(largeBin, Buffer.alloc(9000, 0x20));
  assert.equal(isSnapChromium(largeBin), false);
  if (process.platform !== "win32") {
    const brokenLink = path.join(tmp, "broken-chromium");
    fs.symlinkSync(path.join(tmp, "nonexistent-target"), brokenLink);
    assert.equal(isSnapChromium(brokenLink), false);
  }
  assert.equal(resolveManagedProfileDir(dataDir, "/snap/bin/chromium", { home: "relative/home" }), path.join(dataDir, "cdp-profile"));
  assert.equal(resolveManagedProfileDir(dataDir, "/snap/bin/chromium", { home: null }), path.join(dataDir, "cdp-profile"));
});

test("launchManaged with Snap Chromium writes profile inside ~/snap/chromium/common and detectLinuxCdpTargets discovers Snap/Flatpak targets", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-snap-launch-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const fakeHome = path.join(tmp, "home-alice");
  const dataDir = path.join(fakeHome, ".gemini/antigravity/plugin_data/craft-flow");
  fs.mkdirSync(fakeHome, { recursive: true });

  const expectedProfile = path.join(fakeHome, "snap/chromium/common/craft-flow-cdp-profile");
  const spawnedArgs = [];
  const fakeConn = {
    isOpen: () => true,
    close: () => {},
    send: async (method) => {
      if (method === "Target.getTargets") return { targetInfos: [{ targetId: "t1", type: "page", url: "https://flow.google.com/" }] };
      return {};
    },
  };

  const driver = createCdpFlowDriver({
    dataDir,
    home: fakeHome,
    getBrowserBin: () => "/snap/bin/chromium",
    detectTargets: () => [],
    connect: async (wsUrl) => {
      assert.equal(wsUrl, "ws://127.0.0.1:44444/devtools/browser/snap-id");
      return fakeConn;
    },
    startProcess: (bin, args) => {
      spawnedArgs.push([bin, args]);
      fs.writeFileSync(path.join(expectedProfile, "DevToolsActivePort"), "44444\n/devtools/browser/snap-id\n");
      const handlers = new Map();
      queueMicrotask(() => handlers.get("spawn")?.());
      return {
        once: (ev, fn) => handlers.set(ev, fn),
        unref: () => {},
      };
    },
    sleep: async () => {},
  });

  await driver.open(false);
  assert.equal(spawnedArgs.length, 1);
  assert.equal(spawnedArgs[0][0], "/snap/bin/chromium");
  assert.ok(spawnedArgs[0][1].includes(`--user-data-dir=${expectedProfile}`));

  // Regular Snap & Flatpak profiles are also discovered by detectLinuxCdpTargets, after managed profiles
  const prevCdp = process.env.CRAFT_FLOW_CHROME_CDP;
  const prevXdg = process.env.XDG_CONFIG_HOME;
  delete process.env.CRAFT_FLOW_CHROME_CDP;
  process.env.XDG_CONFIG_HOME = path.join(fakeHome, ".config");
  t.after(() => {
    if (prevCdp === undefined) delete process.env.CRAFT_FLOW_CHROME_CDP;
    else process.env.CRAFT_FLOW_CHROME_CDP = prevCdp;
    if (prevXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = prevXdg;
  });
  const snapRegular = path.join(fakeHome, "snap/chromium/common/chromium/DevToolsActivePort");
  fs.mkdirSync(path.dirname(snapRegular), { recursive: true });
  fs.writeFileSync(snapRegular, "44445\n/devtools/browser/snap-reg\n");
  const flatpakRegular = path.join(fakeHome, ".var/app/com.google.Chrome/config/google-chrome/DevToolsActivePort");
  fs.mkdirSync(path.dirname(flatpakRegular), { recursive: true });
  fs.writeFileSync(flatpakRegular, "44446\n/devtools/browser/flatpak-reg\n");

  const targets = detectLinuxCdpTargets(dataDir, { home: fakeHome });
  assert.deepEqual(
    targets.map((x) => x.port),
    [44444, 44445, 44446]
  );

  // Missing, empty, or relative home never throws or probes CWD-relative paths
  process.env.XDG_CONFIG_HOME = "";
  assert.deepEqual(detectLinuxCdpTargets(null, { home: "" }), []);
  assert.deepEqual(detectLinuxCdpTargets(null, { home: "relative/home" }), []);
  assert.deepEqual(detectLinuxCdpTargets(null, { home: null }), []);

  // attachExisting treats Snap managed DevToolsActivePort as managed (5s timeout, never sets consentTimedOut)
  let seenTimeout = null;
  const snapAttachDriver = createCdpFlowDriver({
    dataDir,
    home: fakeHome,
    detectTargets: () => [{ wsUrl: "ws://127.0.0.1:44444/devtools/browser/snap-id", port: 44444, source: path.join(expectedProfile, "DevToolsActivePort") }],
    connect: async (_wsUrl, opts) => {
      seenTimeout = opts.connectTimeoutMs;
      throw new Error("CDP connect timeout");
    },
  });
  assert.equal(await snapAttachDriver.attachExisting(), null);
  assert.equal(seenTimeout, 5_000);
  assert.equal(snapAttachDriver.wasConsentTimeout(), false);
  snapAttachDriver.close();
  driver.close();
});

test("createMusicCdp blocks confirmSend when approval expires or draft/target changes during CDP wait", async () => {
  const promptText = "quiet acoustic guitar under rain";

  async function runScenario(mode) {
    const state = {
      url: MUSIC_URL,
      draft: promptText,
      panel: null,
      attachment: false,
      sent: false,
      sendClicks: 0,
      resolveHookCalls: 0,
    };
    const prop = (name, value) => ({ name, value: { value } });
    const ax = (nodeId, role, { name, value, backendDOMNodeId, childIds = [], properties = [] } = {}) => ({
      nodeId,
      role: { value: role },
      ...(name !== undefined ? { name: { value: name } } : {}),
      ...(value !== undefined ? { value: { value } } : {}),
      ...(backendDOMNodeId !== undefined ? { backendDOMNodeId } : {}),
      childIds,
      properties,
    });
    function buildAx() {
      const rootKids = ["link-profile", "btn-producer", "btn-settings", "composer"];
      const composerKids = ["ta", "btn-add", "btn-send"];
      if (state.attachment) composerKids.push("btn-rm-att");
      const list = [
        ax("root", "RootWebArea", { childIds: rootKids }),
        ax("link-profile", "link", { name: "Profile", backendDOMNodeId: 10, properties: [prop("url", "https://www.flowmusic.app/alice")] }),
        ax("btn-producer", "button", { name: "Producer settings", backendDOMNodeId: 11 }),
        ax("btn-settings", "button", { name: "Settings menu", backendDOMNodeId: 12, properties: [prop("expanded", state.panel === "settings")] }),
        ax("composer", "generic", { childIds: composerKids }),
        ax("ta", "textarea", { name: "Chat message", value: state.draft, backendDOMNodeId: 15 }),
        ax("btn-add", "button", { name: "Add audio or image", backendDOMNodeId: 16, properties: [prop("expanded", false)] }),
        ax("btn-send", "button", { name: "Send message", backendDOMNodeId: 17 }),
      ];
      if (state.attachment) {
        list.push(ax("btn-rm-att", "button", { name: "Remove attachment", backendDOMNodeId: 19 }));
      }
      if (state.panel === "settings") {
        rootKids.push("menu-settings");
        list.push(
          ax("menu-settings", "menu", { name: "Settings menu", backendDOMNodeId: 60, childIds: ["m-cred", "m-plan"] }),
          ax("m-cred", "menuitem", { name: "120 credits", backendDOMNodeId: 61 }),
          ax("m-plan", "menuitem", { name: "alice PLUS", backendDOMNodeId: 62 })
        );
      } else if (state.panel === "producer") {
        rootKids.push("dlg-prod");
        list.push(
          ax("dlg-prod", "dialog", { name: "Producer settings", backendDOMNodeId: 70, childIds: ["m-model", "m-close"] }),
          ax("m-model", "combobox", { name: "Music model, Lyria 4", backendDOMNodeId: 71 }),
          ax("m-close", "button", { name: "Close", backendDOMNodeId: 72 })
        );
      }
      return list;
    }

    const coords = new Map([
      [11, { x: 110, y: 110 }],
      [12, { x: 120, y: 120 }],
      [17, { x: 170, y: 170 }],
      [72, { x: 720, y: 720 }],
    ]);

    const { FakeWebSocket } = createFakeWsClass(async (req) => {
      const m = req.method;
      const p = req.params || {};
      if (m === "Target.getTargets") {
        return { targetInfos: [{ targetId: "mtab1", type: "page", url: state.url, title: "Google Flow Music", attached: false }] };
      }
      if (m === "Target.attachToTarget") return { sessionId: "msess-1" };
      if (m === "Target.detachFromTarget") return {};
      if (m === "Accessibility.getFullAXTree") return { nodes: buildAx() };
      if (m === "DOM.getDocument") return { root: { nodeId: 1 } };
      if (m === "DOM.querySelectorAll") return { nodeIds: [] };
      if (m === "DOM.resolveNode") {
        if (p.backendNodeId === 17) {
          state.resolveHookCalls++;
          if (mode === "expire") {
            await new Promise((r) => setTimeout(r, 260));
          } else if (mode === "editDraft") {
            await new Promise((r) => setTimeout(r, 30));
            state.draft = "edited draft while waiting for CDP";
          } else if (mode === "changeUrl") {
            await new Promise((r) => setTimeout(r, 30));
            state.url = "https://www.flowmusic.app/session/99999999-2222-3333-4444-555555555555";
          } else if (mode === "addAttachment") {
            await new Promise((r) => setTimeout(r, 30));
            state.attachment = true;
          }
        }
        return { object: { objectId: `obj-${p.backendNodeId}` } };
      }
      if (m === "Runtime.releaseObject") return {};
      if (m === "Runtime.callFunctionOn") {
        const bid = Number(String(p.objectId || "").replace("obj-", ""));
        return { result: { value: coords.get(bid) || { x: 50, y: 50 } } };
      }
      if (m === "Input.dispatchMouseEvent") {
        if (p.type === "mouseMoved" && p.x === 170 && mode.endsWith("OnHover")) {
          await new Promise((r) => setTimeout(r, 30));
          if (mode === "editOnHover") state.draft = "new text edited during mouseMoved";
          if (mode === "attachmentOnHover") state.attachment = true;
          if (mode === "navigateOnHover") state.url = "https://www.flowmusic.app/session/99999999-2222-3333-4444-555555555555";
        }
        if (mode === "expireOnMove" && p.type === "mouseMoved" && p.x === 170) {
          await new Promise((r) => setTimeout(r, 260));
        }
        if (p.type === "mouseReleased") {
          if (p.x === 120) state.panel = "settings";
          else if (p.x === 110) state.panel = "producer";
          else if (p.x === 720) state.panel = null;
          else if (p.x === 170) {
            state.sendClicks++;
            state.sent = true;
            state.draft = "";
          }
        }
        return {};
      }
      if (m === "Input.dispatchKeyEvent") {
        if (p.key === "Escape" && p.type === "keyUp") state.panel = null;
        return {};
      }
      throw new Error("unexpected CDP music method: " + m);
    });

    const cdp = createCdpFlowDriver({
      dataDir: os.tmpdir(),
      getBrowserBin: () => "/usr/bin/google-chrome-stable",
      detectTargets: () => [{ wsUrl: "ws://127.0.0.1:9222/devtools/browser/music-guard", port: 9222 }],
      WebSocketImpl: FakeWebSocket,
    });
    const music = createMusicCdp({ cdp, sleep: async () => {} });
    try {
      const ref = { pid: 1, window: "linux-cdp", doc: "mtab1", url: MUSIC_URL };
      let err = null;
      let res = null;
      try {
        res = await music({
          op: "confirmSend",
          ref,
          profile: "alice",
          model: "Lyria 4",
          credits: 120,
          plan: "PLUS",
          grantPending: false,
          prompt: promptText,
          approvedOnce: true,
          expiresAt: Date.now() + (mode === "expire" || mode === "expireOnMove" ? 120 : 60_000),
        });
      } catch (e) {
        err = e;
      }
      return { err, res, state };
    } finally {
      cdp.close();
    }
  }

  // Case 1: Approval expires while resolveClickPoint() is delayed in CDP
  const expired = await runScenario("expire");
  assert.equal(expired.res, null);
  assert.equal(expired.err?.macCode, "EXPIRED");
  assert.equal(expired.err?.beforeSend, true);
  assert.equal(expired.state.resolveHookCalls, 1);
  assert.equal(expired.state.sendClicks, 0);
  assert.equal(expired.state.sent, false);

  // Case 2: Draft is edited during the resolveClickPoint() wait
  const edited = await runScenario("editDraft");
  assert.equal(edited.res, null);
  assert.equal(edited.err?.macCode, "INPUT");
  assert.equal(edited.err?.beforeSend, true);
  assert.equal(edited.state.resolveHookCalls, 1);
  assert.equal(edited.state.sendClicks, 0);
  assert.equal(edited.state.sent, false);

  // Case 3: Target tab navigates away during the resolveClickPoint() wait
  const navigated = await runScenario("changeUrl");
  assert.equal(navigated.res, null);
  assert.equal(navigated.err?.macCode, "CHANGED");
  assert.equal(navigated.err?.beforeSend, true);
  assert.equal(navigated.state.resolveHookCalls, 1);
  assert.equal(navigated.state.sendClicks, 0);
  assert.equal(navigated.state.sent, false);

  // Case 4: Attachment added during resolveClickPoint() wait blocks send
  const attached = await runScenario("addAttachment");
  assert.equal(attached.res, null);
  assert.equal(attached.err?.macCode, "ATTACHMENT");
  assert.equal(attached.err?.beforeSend, true);
  assert.equal(attached.state.sendClicks, 0);
  assert.equal(attached.state.sent, false);

  // Case 5: Approval expires while mouseMoved stalls before mousePressed
  const expiredMove = await runScenario("expireOnMove");
  assert.equal(expiredMove.res, null);
  assert.equal(expiredMove.err?.macCode, "EXPIRED");
  assert.equal(expiredMove.err?.beforeSend, true);
  assert.equal(expiredMove.state.sendClicks, 0);
  assert.equal(expiredMove.state.sent, false);

  // Cases 6-8: Draft edit, attachment added, or URL navigation during mouseMoved blocks send
  for (const [mode, expectedCode] of [
    ["editOnHover", "INPUT"],
    ["attachmentOnHover", "ATTACHMENT"],
    ["navigateOnHover", "CHANGED"],
  ]) {
    const { state, res, err } = await runScenario(mode);
    assert.equal(res, null, `${mode} must not report success`);
    assert.equal(err?.macCode, expectedCode, `${mode} expected macCode ${expectedCode}`);
    assert.equal(err?.beforeSend, true, `${mode} expected beforeSend: true`);
    assert.equal(state.sendClicks, 0, `${mode} must not click send`);
    assert.equal(state.sent, false, `${mode} must not mark sent`);
  }
});

test("closing the sign-in tab pauses onboarding, explicit Continue binds a fresh tab, and never replays New Project", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cf-cdp-onboard-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bookmark = macProjectBookmark(dir, (file, data, mode) => fs.writeFileSync(file, JSON.stringify(data), { mode }));

  let nextTabNum = 1;
  let tabs = [{ targetId: "tab-bg", type: "page", url: "about:blank", title: "New Tab", attached: false }];
  const attachedTabs = [];
  let newProjectClicks = 0;
  let phase = "signin"; // "signin" | "home" | "project"

  const { FakeWebSocket } = createFakeWsClass((req) => {
    const m = req.method;
    const p = req.params || {};
    if (m === "Target.getTargets") return { targetInfos: tabs.map((x) => ({ ...x })) };
    if (m === "Target.createTarget") {
      const id = `tab-${nextTabNum++}`;
      const tab = { targetId: id, type: "page", url: p.url, title: "Google Flow", attached: false };
      tabs.push(tab);
      return { targetId: id };
    }
    if (m === "Target.activateTarget") return {};
    if (m === "Target.attachToTarget") {
      attachedTabs.push(p.targetId);
      if (!tabs.some((x) => x.targetId === p.targetId)) throw new Error("No target with given id");
      return { sessionId: `sess-${p.targetId}` };
    }
    if (m === "Target.detachFromTarget") return {};
    if (m === "Runtime.evaluate") {
      const expr = p.expression || "";
      if (expr.includes('"op":"new"')) {
        newProjectClicks++;
        return { result: { value: { created: true } } };
      }
      if (expr.includes('"op":"follow"')) {
        if (phase === "signin") return { result: { value: { waiting: true } } };
        if (phase === "home") return { result: { value: { homeDoc: "home-doc-1" } } };
        if (phase === "project") {
          return { result: { value: { title: "Paper Boat", layout: "workspace", items: [], pending: 0 } } };
        }
      }
      return { result: { value: {} } };
    }
    throw new Error("unexpected CDP onboarding method: " + m);
  });

  const cdp = createCdpFlowDriver({
    dataDir: dir,
    getBrowserBin: () => "/usr/bin/google-chrome-stable",
    detectTargets: () => [{ wsUrl: "ws://127.0.0.1:9222/devtools/browser/onboard-1", port: 9222 }],
    WebSocketImpl: FakeWebSocket,
    sleep: async () => {},
  });
  const service = createMacFlow({
    bookmark,
    run: (q, signal) => cdp.run(q, signal),
    open: (settings, url) => cdp.open(settings, url),
    sleep: async () => {},
  });

  try {
    // Scenario A: Close sign-in tab before New Project -> pauses with missing:true -> Continue binds fresh tab
    const startA = await service.request({ action: "macStart" });
    assert.equal(startA.stage, "opening");
    assert.ok(tabs.some((x) => x.targetId === "tab-1"));

    // Close tab-1 while Chrome stays open with tab-bg
    tabs = tabs.filter((x) => x.targetId !== "tab-1");
    const pausedA = await service.request({ action: "macPoll", taskId: startA.taskId });
    assert.equal(pausedA.paused?.missing, true);
    assert.equal(pausedA.paused?.created, false);

    // Explicit Continue creates and binds fresh tab-2 (never re-polls dead tab-1)
    const resumedA = await service.request({ action: "macContinue", taskId: pausedA.paused.taskId });
    assert.equal(resumedA.stage, "waiting");
    const tab2 = tabs.find((x) => x.targetId === "tab-2");
    assert.ok(tab2, "expected Continue to create fresh tab-2");

    // Navigate tab-2 to project and poll -> binds tab-2 cleanly with zero New Project clicks
    tab2.url = PROJECT_URL;
    phase = "project";
    attachedTabs.length = 0;
    const connectedA = await service.request({ action: "macPoll", taskId: resumedA.taskId });
    assert.equal(connectedA.connected, true);
    assert.equal(connectedA.title, "Paper Boat");
    assert.deepEqual(attachedTabs, ["tab-2"]);
    assert.equal(newProjectClicks, 0);

    await service.request({ action: "disconnect", linkId: connectedA.linkId });

    // Scenario B: Close tab AFTER New Project click -> pauses with created:true, missing:true -> Continue never replays New Project
    phase = "home";
    const startB = await service.request({ action: "macStart" });
    const readyB = await service.request({ action: "macPoll", taskId: startB.taskId });
    assert.equal(readyB.stage, "ready");
    const creatingB = await service.request({ action: "macCreate", taskId: readyB.taskId });
    assert.equal(creatingB.stage, "creating");
    assert.equal(newProjectClicks, 1);

    // Close tab-3 while Chrome stays open
    tabs = tabs.filter((x) => x.targetId !== "tab-3");
    const pausedB = await service.request({ action: "macPoll", taskId: creatingB.taskId });
    assert.equal(pausedB.paused?.missing, true);
    assert.equal(pausedB.paused?.created, true);

    attachedTabs.length = 0;
    const afterContinueB = await service.request({ action: "macContinue", taskId: pausedB.paused.taskId });
    assert.equal(afterContinueB.paused?.missing, true);
    assert.equal(afterContinueB.paused?.created, true);
    assert.equal(newProjectClicks, 1, "Continue must never replay New Project");
    assert.ok(!attachedTabs.includes("tab-3"), "Continue must never poll dead tab-3");

    // Scenario C: Closing the sole sign-in tab exits managed Chrome (attachExisting -> null) -> still pauses with missing:true
    await service.request({ action: "macStop", taskId: afterContinueB.paused.taskId });
    let browserAlive = true;
    const soloCdp = createCdpFlowDriver({
      dataDir: dir,
      getBrowserBin: () => "/usr/bin/google-chrome-stable",
      detectTargets: () => (browserAlive ? [{ wsUrl: "ws://127.0.0.1:9222/devtools/browser/onboard-solo", port: 9222 }] : []),
      WebSocketImpl: FakeWebSocket,
      sleep: async () => {},
    });
    const soloService = createMacFlow({
      bookmark,
      run: (q, signal) => soloCdp.run(q, signal),
      open: (settings, url) => soloCdp.open(settings, url),
      sleep: async () => {},
    });
    try {
      phase = "signin";
      const startC = await soloService.request({ action: "macStart" });
      // Managed Chrome exits completely when its sole tab closes
      soloCdp.close();
      browserAlive = false;
      const pausedC = await soloService.request({ action: "macPoll", taskId: startC.taskId });
      assert.equal(pausedC.paused?.missing, true);
      assert.equal(pausedC.paused?.created, false);
    } finally {
      soloCdp.close();
    }
  } finally {
    cdp.close();
  }
});

test("macOpenOriginal preserves Linux CDP tabId and activates the exact existing project tab once without duplicates", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cf-cdp-open-orig-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const receipt = macReceipt(dir, (target, data, mode) => fs.writeFileSync(target, JSON.stringify(data), { mode }));

  const beforeItems = [{ mode: "image", title: "Blue boat" }];
  const afterItems = [{ mode: "image", title: "Green boat" }, ...beforeItems];
  let currentItems = beforeItems;
  let pendingClickId = null;
  let clock = 1_700_000_000_000;
  const activatedTargets = [];
  const createdTargets = [];
  let processStarts = 0;

  const tabs = [
    { targetId: "tab-other", type: "page", url: "https://example.com/", title: "Other", attached: false },
    { targetId: "tab-orig", type: "page", url: PROJECT_URL, title: "Google Flow – Paper Boat", attached: false },
  ];

  const { FakeWebSocket } = createFakeWsClass((req) => {
    const m = req.method;
    const p = req.params || {};
    if (m === "Target.getTargets") return { targetInfos: tabs.map((x) => ({ ...x })) };
    if (m === "Target.createTarget") {
      createdTargets.push(p.url);
      return { targetId: "tab-dup" };
    }
    if (m === "Target.activateTarget") {
      activatedTargets.push(p.targetId);
      return {};
    }
    if (m === "Target.attachToTarget") return { sessionId: `sess-${p.targetId}` };
    if (m === "Target.detachFromTarget") return {};
    if (m === "Input.dispatchMouseEvent") return {};
    if (m === "Runtime.evaluate") {
      const expr = p.expression || "";
      if (expr.includes("data-craft-flow-confirm=")) return { result: { value: { x: 400, y: 500 } } };
      if (pendingClickId && expr.includes("__craftFlowClickAck_" + pendingClickId)) return { result: { value: "allowed" } };
      if (expr.includes('"op":"submit"')) {
        const match = expr.match(/"clickId":"([^"]+)"/);
        pendingClickId = match?.[1] || null;
        return { result: { value: { needsTrustedClick: true, clickId: pendingClickId, items: beforeItems } } };
      }
      if (expr.includes('"op":"quote"')) {
        return { result: { value: { credits: 0, details: "one", settings: ["16:9"] } } };
      }
      return { result: { value: { title: "Paper Boat", layout: "workspace", items: currentItems, pending: 0 } } };
    }
    throw new Error("unexpected CDP recovery method: " + m);
  });

  const cdp = createCdpFlowDriver({
    dataDir: dir,
    getBrowserBin: () => "/usr/bin/google-chrome-stable",
    detectTargets: () => [{ wsUrl: "ws://127.0.0.1:9222/devtools/browser/open-orig", port: 9222 }],
    WebSocketImpl: FakeWebSocket,
    startProcess: () => {
      processStarts++;
      throw new Error("must not spawn duplicate browser");
    },
    now: () => clock,
    sleep: async () => {},
  });

  const service = createMacFlow({
    receipt,
    run: (q, signal) => cdp.run(q, signal),
    open: (settings, url) => cdp.open(settings, url),
    now: () => clock,
    sleep: async () => {},
  });

  try {
    const projectId = "proj-recovery-1";
    const connected = await service.request({ action: "macConnect" });
    const quoted = await service.request({
      action: "quote",
      linkId: connected.linkId,
      projectId,
      mode: "image",
      prompt: "green boat at sunrise",
    });
    const started = await service.request({
      action: "generate",
      linkId: connected.linkId,
      quoteId: quoted.quoteId,
      projectId,
      mode: "image",
      prompt: "green boat at sunrise",
      credits: quoted.credits,
      trackInPanel: true,
    });
    // Advance past tracking expiry into the 7-day manual review window
    clock = started.expires + 1_000;
    currentItems = afterItems;
    activatedTargets.length = 0;
    createdTargets.length = 0;

    const opened = await service.request({
      action: "macOpenOriginal",
      linkId: started.linkId,
      projectId,
      mode: "image",
    });
    assert.deepEqual(opened, { opened: true });
    assert.deepEqual(activatedTargets, ["tab-orig"]);
    assert.deepEqual(createdTargets, []);
    assert.equal(processStarts, 0);
  } finally {
    cdp.close();
  }
});

test("createCdpFlowDriver.submit rechecks hover and requires a matching page guard decision after release", async () => {
  async function runFlowSubmitGuard(mode) {
    let tabUrl = PROJECT_URL;
    let locateCalls = 0;
    let pressCount = 0;
    let guard, blocked = false;
    const document = {};
    const button = { dataset: {}, matches: () => true, contains: (target) => target === button };
    const input = { value: "paper boat" };

    const { FakeWebSocket } = createFakeWsClass(async (req) => {
      const m = req.method;
      const p = req.params || {};
      if (m === "Target.getTargets") {
        return { targetInfos: [{ targetId: "t1", type: "page", url: tabUrl, title: "Google Flow – Paper Boat", attached: false }] };
      }
      if (m === "Target.attachToTarget") return { sessionId: "sess-1" };
      if (m === "Target.detachFromTarget") return {};
      if (m === "Target.activateTarget") return {};
      if (m === "Runtime.evaluate") {
        const expr = p.expression || "";
        if (expr.includes("data-craft-flow-confirm=")) {
          locateCalls++;
          if (mode === "expireOnLocate") {
            await new Promise((r) => setTimeout(r, 240));
          }
          if (mode === "disappearOnHover" && locateCalls >= 2) {
            return { result: { value: null } };
          }
          return { result: { value: { x: 420, y: 610 } } };
        }
        if (expr.includes('"op":"submit"')) {
          // Exercise the actual page guard in isolation, after the mocked quote/editor checks.
          const Q = JSON.parse(expr.match(/const Q = (.*);/)[1]);
          const arm = expr.slice(expr.indexOf("if (Q.clickId) {"), expr.lastIndexOf('stop("CHANGED");'));
          const ready = { submit: button, input };
          const page = {
            Q, document, ready, input, url: tabUrl, location: { href: tabUrl }, after: {},
            window: { addEventListener: (_, fn) => { guard = fn; }, removeEventListener: () => { guard = null; } },
            setTimeout: () => {}, snapshot: () => ({ pending: [], menus: [] }), editor: () => ready,
            clean: (s) => s, inputValueOf: (el) => el.value, safeMode: () => true, media: () => Q.before,
          };
          return { result: { value: runInNewContext(`(() => { ${arm} })()`, page) } };
        }
        if (expr.includes("__craftFlowClickAck_")) {
          if (mode === "readError") throw new Error("document closed");
          const value = runInNewContext(expr, { document });
          assert.equal(runInNewContext(expr, { document }), undefined, "receipt must be consumed once");
          return { result: { value } };
        }
        return { result: { value: { url: tabUrl, layout: "classic", title: "Paper Boat", items: [], pending: 0 } } };
      }
      if (m === "Input.dispatchMouseEvent") {
        if (p.type === "mouseMoved") {
          if (mode === "expireOnHover") {
            await new Promise((r) => setTimeout(r, 240));
          } else if (mode === "navigateOnHover") {
            await new Promise((r) => setTimeout(r, 20));
            tabUrl = "https://flow.google.com/project/99999999-2222-3333-4444-555555555555";
          } else if (mode === "editOnHover") {
            input.value = "another draft";
          }
        }
        if (p.type === "mousePressed") pressCount++;
        if (p.type === "mouseReleased" && mode === "noClick") {
          document.__craftFlowClickAck_previous = "allowed";
        } else if (p.type === "mouseReleased") {
          guard({
            target: button, isTrusted: mode !== "untrusted",
            preventDefault() { this.defaultPrevented = true; },
            stopImmediatePropagation() { blocked = true; },
          });
        }
        return {};
      }
      throw new Error("unexpected method: " + m);
    });

    const driver = createCdpFlowDriver({
      dataDir: os.tmpdir(),
      getBrowserBin: () => "/usr/bin/google-chrome-stable",
      detectTargets: () => [{ wsUrl: "ws://127.0.0.1:9222/devtools/browser/flow-submit-guard", port: 9222 }],
      WebSocketImpl: FakeWebSocket,
    });
    try {
      let err = null;
      let res = null;
      try {
        res = await driver.run({
          op: "submit",
          ref: { pid: 1, window: "linux-cdp", doc: "t1", tabId: "t1", url: PROJECT_URL },
          mode: "image",
          prompt: "paper boat",
          expected: { credits: 0, details: "one", settings: ["16:9"] },
          before: [{ title: "Boat", mode: "image" }],
          expires: Date.now() + (mode.startsWith("expire") ? 120 : 60_000),
        });
      } catch (e) {
        err = e;
      }
      return { err, res, pressCount, blocked };
    } finally {
      driver.close();
    }
  }

  for (const mode of ["expireOnLocate", "expireOnHover", "navigateOnHover", "disappearOnHover"]) {
    const { err, res, pressCount } = await runFlowSubmitGuard(mode);
    assert.equal(res, null, `${mode} must not report submitted`);
    assert.equal(err?.macCode, "CHANGED", `${mode} expected CHANGED pre-submit rejection`);
    assert.equal(pressCount, 0, `${mode} must not dispatch mousePressed`);
  }
  for (const mode of ["allowed", "editOnHover", "noClick", "untrusted", "readError"]) {
    const { err, res, pressCount, blocked } = await runFlowSubmitGuard(mode);
    assert.equal(pressCount, 1, `${mode} must never retry`);
    assert.equal(blocked, mode === "editOnHover" || mode === "untrusted", mode);
    if (mode === "allowed") {
      assert.equal(res?.submitted, true);
    } else {
      assert.equal(res, null, mode);
      assert.equal(err?.macCode, mode === "editOnHover" ? "CHANGED" : "UNCERTAIN", mode);
    }
  }
});

test("createCdpFlowDriver resolves multi-tab connect/useWindow by explicit URL or unique focus and rejects genuine ambiguity", async () => {
  const urlA = PROJECT_URL;
  const urlB = PROJECT_URL.replace("11111111", "22222222");
  const tabs = [
    { targetId: "t1", type: "page", url: urlA, title: "Google Flow - A" },
    { targetId: "t2", type: "page", url: urlB, title: "Google Flow - B" },
  ];
  const activity = new Map([
    ["t1", { visibilityState: "hidden", hasFocus: false }],
    ["t2", { visibilityState: "visible", hasFocus: true }],
  ]);
  const sessionToTab = new Map();
  let seq = 0;

  const { FakeWebSocket } = createFakeWsClass((req) => {
    if (req.method === "Target.getTargets") return { targetInfos: tabs };
    if (req.method === "Target.attachToTarget") {
      const sid = `s-${++seq}`;
      sessionToTab.set(sid, req.params.targetId);
      return { sessionId: sid };
    }
    if (req.method === "Target.detachFromTarget") return {};
    if (req.method === "Runtime.evaluate") {
      const expr = req.params.expression || "";
      const tid = sessionToTab.get(req.sessionId);
      if (expr.includes("visibilityState")) return { result: { value: activity.get(tid) } };
      return {
        result: {
          value: {
            url: tid === "t1" ? urlA : urlB,
            layout: "classic",
            title: tid === "t1" ? "Project A" : "Project B",
            items: [],
            pending: 0,
          },
        },
      };
    }
    throw new Error("unexpected: " + req.method);
  });

  const driver = createCdpFlowDriver({
    dataDir: os.tmpdir(),
    getBrowserBin: () => "/usr/bin/google-chrome-stable",
    detectTargets: () => [{ wsUrl: "ws://127.0.0.1:9222/devtools/browser/multi2", port: 9222 }],
    WebSocketImpl: FakeWebSocket,
  });

  try {
    // Explicit URL uniquely resolves Project A even though Project B is focused
    const byUrl = await driver.run({ op: "connect", url: urlA });
    assert.equal(byUrl.ref.tabId, "t1");
    assert.equal(byUrl.ref.title, "Project A");

    // Non-matching explicit URL must NOT silently fall back to focused tab B
    await assert.rejects(
      driver.run({ op: "connect", url: PROJECT_URL.replace("11111111", "99999999") }),
      (err) => err.macCode === "CONNECT"
    );

    // Non-canonical / malformed explicit URL must also fail closed instead of probing focus
    await assert.rejects(
      driver.run({ op: "connect", url: "not-a-valid-flow-url" }),
      (err) => err.macCode === "CONNECT"
    );

    // Even a matching explicit ID cannot override a different project URL.
    await assert.rejects(driver.run({ op: "connect", target: { tabId: "t1" }, url: urlB }),
      (err) => err.macCode === "CONNECT");

    // Without explicit URL, uniquely focused tab resolves cleanly
    const byFocus = await driver.run({ op: "useWindow" });
    assert.equal(byFocus.target.tabId, "t2");

    // An unresponsive second tab is not proof of a unique visible tab.
    activity.set("t2", { visibilityState: "visible", hasFocus: false });
    assert.equal((await driver.run({ op: "connect" })).ref.tabId, "t2");
    activity.delete("t1");
    await assert.rejects(driver.run({ op: "connect" }), (err) => err.macCode === "CONNECT");
    activity.set("t2", { visibilityState: "visible", hasFocus: true });

    // Two focused tabs genuinely conflict -> explicit ambiguity error
    activity.set("t1", { visibilityState: "visible", hasFocus: true });
    await assert.rejects(
      driver.run({ op: "connect" }),
      (err) => err.macCode === "CONNECT" && /多个 Google Flow/.test(err.message)
    );

    // Zero focused and zero visible tabs -> explicit ambiguity error
    activity.set("t1", { visibilityState: "hidden", hasFocus: false });
    activity.set("t2", { visibilityState: "hidden", hasFocus: false });
    await assert.rejects(
      driver.run({ op: "useWindow" }),
      (err) => err.macCode === "HOME" && /多个 Google Flow/.test(err.message)
    );

    // Closing the explicitly selected tab must not switch to the one left.
    tabs.pop();
    for (const args of [{ url: urlB }, { url: "bad" }, { ref: { tabId: "t2" } }]) {
      await assert.rejects(driver.run({ op: "connect", ...args }), (err) => err.macCode === "CONNECT");
      await assert.rejects(driver.run({ op: "useWindow", ...args }), (err) => err.macCode === "HOME");
    }
    assert.equal((await driver.run({ op: "connect", url: urlA + "/" })).ref.tabId, "t1");
  } finally {
    driver.close();
  }
});

test("createCdpFlowDriver wakeQueue probes visibility non-disruptively and never steals focus or clicks", async () => {
  const calls = [];
  let state = { visibilityState: "hidden", hasFocus: false };
  const { FakeWebSocket } = createFakeWsClass((req) => {
    calls.push(req.method);
    if (req.method === "Target.getTargets") {
      return { targetInfos: [{ targetId: "t1", type: "page", url: PROJECT_URL, title: "Flow" }] };
    }
    if (req.method === "Target.attachToTarget") return { sessionId: "s1" };
    if (req.method === "Target.detachFromTarget") return {};
    if (req.method === "Runtime.evaluate") return { result: { value: state } };
    throw new Error("unexpected method in wakeQueue: " + req.method);
  });

  const driver = createCdpFlowDriver({
    dataDir: os.tmpdir(),
    getBrowserBin: () => "/usr/bin/google-chrome-stable",
    detectTargets: () => [{ wsUrl: "ws://127.0.0.1:9222/devtools/browser/wake", port: 9222 }],
    WebSocketImpl: FakeWebSocket,
  });

  try {
    for (const ref of [{ tabId: "stale", url: PROJECT_URL }, { tabId: "t1", url: PROJECT_URL.replace("11111111", "99999999") }]) {
      assert.deepEqual(await driver.run({ op: "wakeQueue", ref }), { raised: false, deferred: false });
    }
    assert.equal(calls.includes("Target.attachToTarget"), false);
    assert.deepEqual(await driver.run({ op: "wakeQueue", ref: { tabId: "t1", url: PROJECT_URL } }), {
      raised: false,
      deferred: true,
    });
    state = { visibilityState: "visible", hasFocus: true };
    assert.deepEqual(await driver.run({ op: "wakeQueue", ref: { tabId: "t1", url: PROJECT_URL } }), {
      raised: true,
      deferred: false,
    });
    assert.equal(calls.includes("Target.activateTarget"), false);
    assert.equal(calls.includes("Input.dispatchMouseEvent"), false);
  } finally {
    driver.close();
  }
});
