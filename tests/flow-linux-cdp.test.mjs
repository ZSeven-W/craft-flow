import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  createCdpFlowDriver,
  detectLinuxCdpTargets,
  openCdpConnection,
  parseCdpEndpoint,
  readDevToolsActivePort,
} from "../src/engines/flow-cdp-driver.mjs";
import { createLinuxFlowDriver, linuxDriverMode } from "../src/engines/flow-linux-driver.mjs";
import { buildMusicAxTree, createMusicCdp } from "../src/engines/flow-music-cdp.mjs";
import { createMusicLinux, openLinuxMusicHybrid } from "../src/engines/flow-music-linux.mjs";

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
      queueMicrotask(() => {
        try {
          const result = handler(req);
          this._emit("message", { data: JSON.stringify({ id: req.id, result }) });
        } catch (err) {
          this._emit("message", { data: JSON.stringify({ id: req.id, error: { message: err.message } }) });
        }
      });
    }
    close() {
      this.readyState = 3;
      this._emit("close", {});
    }
  }
  return { FakeWebSocket, getInstances: () => instances };
}

test("openCdpConnection exchanges JSON-RPC frames and rejects cleanly on close", async () => {
  const { FakeWebSocket } = createFakeWsClass((req) => {
    if (req.method === "Target.getTargets") return { targetInfos: [] };
    throw new Error("unknown");
  });
  const conn = await openCdpConnection("ws://127.0.0.1:9222/devtools/browser/x", { WebSocketImpl: FakeWebSocket });
  assert.equal(conn.isOpen(), true);
  assert.deepEqual(await conn.send("Target.getTargets"), { targetInfos: [] });
  conn.close();
  assert.equal(conn.isOpen(), false);
  await assert.rejects(() => conn.send("Target.getTargets"), /closed/);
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

test("createLinuxFlowDriver pins bound sessions to their transport and respects auto/cdp/atspi modes", async () => {
  assert.equal(linuxDriverMode("cdp"), "cdp");
  assert.equal(linuxDriverMode("atspi"), "atspi");
  assert.equal(linuxDriverMode(""), "auto");

  const log = [];
  const cdpStub = {
    hasLiveTargets: () => true,
    run: async (q) => {
      log.push(["cdp", q.op]);
      if (q.op === "support") return { mac: "ready" };
      if (q.op === "connect") return { ref: { pid: 1, window: "linux-cdp", doc: "t1", url: PROJECT_URL, transport: "cdp" }, items: [] };
      return { ok: "cdp" };
    },
    open: async () => log.push(["cdp", "open"]),
  };
  const atspiStub = {
    run: async (q) => {
      log.push(["atspi", q.op]);
      if (q.op === "support") return { mac: "ready" };
      if (q.op === "connect") return { ref: { pid: 42, window: "a-1", doc: "a-2", url: PROJECT_URL }, items: [] };
      return { ok: "atspi" };
    },
    open: async () => log.push(["atspi", "open"]),
    watch: async () => {},
    downloadsDirectory: async () => "/home/user/Downloads",
  };

  const hybrid = createLinuxFlowDriver({ mode: "auto", cdp: cdpStub, atspi: atspiStub });
  const cdpConn = await hybrid.run({ op: "connect" });
  assert.equal(cdpConn.ref.transport, "cdp");
  assert.deepEqual(await hybrid.run({ op: "quote", ref: cdpConn.ref }), { ok: "cdp" });
  // An AT-SPI2 bound ref MUST stay on AT-SPI2 even when CDP is live.
  const atspiRef = { pid: 42, window: "a-1", doc: "a-2", url: PROJECT_URL };
  assert.deepEqual(await hybrid.run({ op: "quote", ref: atspiRef }), { ok: "atspi" });
  assert.deepEqual(log, [["cdp", "connect"], ["cdp", "quote"], ["atspi", "quote"]]);

  // When CDP connect fails with CONNECT (e.g. Chrome waiting for Allow or no Flow tab),
  // auto mode falls back cleanly to AT-SPI2 (e.g. non-CDP Chromium window).
  const fallbackLog = [];
  const failingCdp = {
    hasLiveTargets: () => true,
    run: async (q) => {
      fallbackLog.push(["cdp", q.op]);
      if (q.op === "accounts") return { refs: [] };
      const err = new Error("Chrome 正在等待「允许远程调试」确认。");
      err.macCode = "CONNECT";
      err.detailed = true;
      throw err;
    },
    open: async () => {},
  };
  const fallbackAtspi = {
    run: async (q) => {
      fallbackLog.push(["atspi", q.op]);
      if (q.op === "accounts") return { refs: [{ pid: 9451, window: "a-1", doc: "a-2", url: PROJECT_URL, browser: "chrome" }] };
      return { ref: { pid: 9451, window: "a-1", doc: "a-2", url: PROJECT_URL, browser: "chrome" }, items: [] };
    },
    open: async () => {},
    watch: async () => {},
    downloadsDirectory: async () => "/home/user/Downloads",
  };
  const fbDriver = createLinuxFlowDriver({ mode: "auto", cdp: failingCdp, atspi: fallbackAtspi });
  const accRes = await fbDriver.run({ op: "accounts" });
  assert.equal(accRes.refs.length, 1);
  assert.equal(accRes.refs[0].browser, "chrome");
  const connRes = await fbDriver.run({ op: "connect" });
  assert.equal(connRes.ref.browser, "chrome");
  assert.deepEqual(fallbackLog, [["cdp", "accounts"], ["atspi", "accounts"], ["cdp", "connect"], ["atspi", "connect"]]);

  // If BOTH CDP (detailed error) and AT-SPI2 fail with CONNECT, preserve the clearer CDP diagnostic.
  const bothFailDriver = createLinuxFlowDriver({
    mode: "auto",
    cdp: failingCdp,
    atspi: {
      ...fallbackAtspi,
      run: async () => {
        const err = new Error("generic atspi connect");
        err.macCode = "CONNECT";
        throw err;
      },
    },
  });
  await assert.rejects(bothFailDriver.run({ op: "connect" }), /允许远程调试/);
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

test("createMusicLinux pins sessions by transport, rewrites Linux PERMISSION guidance, preserves detailed CDP errors, and openLinuxMusicHybrid prefers CDP", async () => {
  const log = [];
  const cdpStub = {
    hasLiveTargets: () => true,
    support: async () => "ready",
    launchTab: async (u) => log.push(["cdp-launch", u]),
  };
  const cdpMusicStub = async (q) => {
    log.push(["cdp-music", q.op]);
    if (q.op === "locate" && !q.ref) {
      const err = new Error("检测到 Flow Music 标签页带有额外链接参数");
      err.macCode = "CONNECT";
      err.detailed = true;
      throw err;
    }
    return { ref: { pid: 1, window: "linux-cdp", doc: "t1", url: MUSIC_URL }, profile: "alice" };
  };
  const atspiMusicStub = async (q) => {
    log.push(["atspi-music", q.op]);
    return { ref: { pid: 317115, window: "a-1", doc: "a-2", url: MUSIC_URL }, profile: "chrome-atspi" };
  };

  const hybrid = createMusicLinux({ mode: "auto", cdp: cdpStub, cdpMusic: cdpMusicStub, atspi: atspiMusicStub });

  // Unbound locate: CDP throws CONNECT -> falls back cleanly to AT-SPI2
  const loc = await hybrid({ op: "locate" });
  assert.equal(loc.profile, "chrome-atspi");

  // Pinned AT-SPI2 ref stays strictly on AT-SPI2
  await hybrid({ op: "locate", ref: loc.ref });

  // Pinned CDP ref stays strictly on CDP
  const cdpRef = { pid: 1, window: "linux-cdp", doc: "t1", url: MUSIC_URL };
  const cdpRes = await hybrid({ op: "locate", ref: cdpRef });
  assert.equal(cdpRes.profile, "alice");

  // When AT-SPI2 throws macOS PERMISSION, rewrite cleanly to Linux CDP/AT-SPI2 guidance
  const permLinux = createMusicLinux({
    mode: "atspi",
    cdp: { hasLiveTargets: () => false },
    cdpMusic: cdpMusicStub,
    atspi: async () => {
      const err = new Error("请在 Mac 系统设置中授权");
      err.macCode = "PERMISSION";
      throw err;
    },
  });
  await assert.rejects(permLinux({ op: "locate" }), (err) => {
    assert.equal(err.macCode, "PERMISSION");
    assert.match(err.message, /AT-SPI2/);
    assert.doesNotMatch(err.message, /Mac 系统设置/);
    return true;
  });

  // When both CDP (detailed error) and AT-SPI2 fail with CONNECT, surface detailed CDP reason
  const bothFailMusic = createMusicLinux({
    mode: "auto",
    cdp: cdpStub,
    cdpMusic: cdpMusicStub,
    atspi: async () => {
      const err = new Error("generic connect");
      err.macCode = "CONNECT";
      throw err;
    },
  });
  await assert.rejects(bothFailMusic({ op: "locate" }), /额外链接参数/);

  // openLinuxMusicHybrid opens via CDP when ready, rejects unexpected URLs
  await openLinuxMusicHybrid("https://www.flowmusic.app/session", { cdp: cdpStub, mode: "auto", fallback: async () => log.push(["fallback"]) });
  await assert.rejects(openLinuxMusicHybrid("https://www.flowmusic.app/other", { cdp: cdpStub }), /Unexpected music URL/);

  assert.deepEqual(log, [
    ["cdp-music", "locate"],
    ["atspi-music", "locate"],
    ["atspi-music", "locate"],
    ["cdp-music", "locate"],
    ["cdp-music", "locate"],
    ["cdp-launch", "https://www.flowmusic.app/session"],
  ]);
});
