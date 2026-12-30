import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  FLOW_MUSIC_STUDIO,
  buildEgoMusicScript,
  buildEgoOpenMusicScript,
  createMusicEgo,
  runEgoMusicSession,
} from "../src/engines/flow-music-ego.mjs";
import { musicSession } from "../src/engines/flow-music-mac.mjs";
import { createFlowMusic } from "../src/engines/flow-music.mjs";
import { createBrowserMultiplexer } from "../src/engines/flow-browser-backend.mjs";
import { openFlowMusic } from "../src/engines/music-file.mjs";

const PROJECT_URL = "https://flow.google.com/project/11111111-2222-3333-4444-555555555555";
const MUSIC_URL = "https://www.flowmusic.app/session/11111111-2222-3333-4444-555555555555";
const SONG_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const promptText = "Warm analog marimba in 6/8";
const sha = (s) => createHash("sha256").update(s).digest("hex");

// Build a valid MPEG-1 Layer III buffer (~1.04s at 44.1 kHz, 128 kbps).
const mp3Frame = Buffer.alloc(417);
mp3Frame.set([0xff, 0xfb, 0x90, 0]);
const validMp3 = Buffer.concat(Array(40).fill(mp3Frame));

function prop(name, value) {
  return { name, value: { value } };
}
function ax(nodeId, role, { name = "", value, backendDOMNodeId, childIds = [], properties = [] } = {}) {
  return {
    nodeId,
    role: { value: role },
    name: { value: name },
    ...(value !== undefined ? { value: { value } } : {}),
    ...(backendDOMNodeId !== undefined ? { backendDOMNodeId } : {}),
    childIds,
    properties,
  };
}

function createEgoMock({
  spaceId = 0,
  ownership = "agent",
  extraSpaces = [],
  tabs: initialTabs = null,
  url = MUSIC_URL,
  sent = false,
  secondTake = null,
  downloadFilename = "Paper Boat.mp3",
  downloadFailure = null,
  downloadTimeout = false,
  earlyDownload = false,
  onSendMove = null,
  onSendRelease = null,
  extraAx = null,
  now = () => 1000,
} = {}) {
  const state = {
    draft: "",
    panel: null,
    sent,
    url,
    savedTo: null,
    cancelled: 0,
    deleted: 0,
    clickedSend: 0,
    cdpCalls: [],
    mouseEvents: [],
    keyEvents: [],
    claimedSpaces: [],
    usedSpaces: [],
    createdSpaces: [],
    newPages: 0,
    navigatedUrls: [],
  };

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
        ax("song-dur", "StaticText", { name: "00:01 • Lyria 4", backendDOMNodeId: 44 }),
        ax("remix-btn", "button", { name: "Remix Paper Boat", backendDOMNodeId: 45 }),
        ax("song-more", "button", { name: "More options for Paper Boat", backendDOMNodeId: 46, properties: [prop("expanded", state.panel === "song-menu" || state.panel === "download-sub")] }),
        ax("react-btn", "button", { name: "React", backendDOMNodeId: 47 }),
        ax("reply-btn", "button", { name: "Reply to message", backendDOMNodeId: 48 }),
        ax("disclaimer", "StaticText", { name: "Producer is AI and can make mistakes.", backendDOMNodeId: 49 })
      );
    }

    if (state.sent && secondTake) {
      const { id, title } = secondTake;
      list.find(n => n.nodeId === "song-wrap").childIds.splice(1, 0, "song-card-2");
      list.push(
        ax("song-card-2", "generic", { backendDOMNodeId: 51, childIds: ["play-btn-2"] }),
        ax("play-btn-2", "button", { name: "Play " + title, backendDOMNodeId: 52, childIds: ["song-link-2", "song-dur-2", "remix-btn-2", "song-more-2"] }),
        ax("song-link-2", "link", { name: title, backendDOMNodeId: 53, properties: [prop("url", "https://www.flowmusic.app/song/" + id)] }),
        ax("song-dur-2", "StaticText", { name: "00:01 • Lyria 4", backendDOMNodeId: 54 }),
        ax("remix-btn-2", "button", { name: "Remix " + title, backendDOMNodeId: 55 }),
        ax("song-more-2", "button", { name: "More options for " + title, backendDOMNodeId: 56, properties: [prop("expanded", state.secondSelected === true)] }),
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
        ax("menu-song", "menu", { name: "More options for " + (state.secondSelected ? secondTake.title : "Paper Boat"), backendDOMNodeId: 80, childIds: menuKids }),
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

    if (extraAx) extraAx(list, rootKids, state);
    return list;
  }

  const coordsByBackend = new Map([
    [11, { x: 110, y: 110 }],
    [12, { x: 120, y: 120 }],
    [17, { x: 170, y: 170 }],
    [46, { x: 460, y: 460 }],
    [56, { x: 560, y: 560 }],
    [72, { x: 720, y: 720 }],
    [81, { x: 810, y: 810 }],
    [84, { x: 840, y: 840 }],
  ]);

  let pendingDownloadResolve = null;
  let pendingDownloadReject = null;

  const pageObj = {
    async cdp(method, params, opts) {
      assert.equal(params && "sessionId" in params, false, "page.cdp must never pass sessionId");
      if (opts) {
        assert.equal("timeoutMs" in opts, false, "page.cdp uses timeout, not timeoutMs");
        assert.ok(typeof opts.timeout === "number" && opts.timeout > 0);
      }
      state.cdpCalls.push({ method, params });
      const p = params || {};
      if (method === "Accessibility.getFullAXTree") return { nodes: buildCurrentAx() };
      if (method === "DOM.getDocument") return { root: { nodeId: 1 } };
      if (method === "DOM.querySelectorAll") {
        if (p.selector === "#__next-route-announcer__") return { nodeIds: [180] };
        assert.equal(p.selector, '[id^="song-"]');
        return { nodeIds: state.sent ? (secondTake ? [410, 510] : [410]) : [] };
      }
      if (method === "DOM.describeNode") {
        if (p.nodeId === 510) return { node: { backendNodeId: 51, attributes: ["id", "song-" + secondTake.id] } };
        if (p.nodeId === 410) return { node: { backendNodeId: 41, attributes: ["id", `song-${SONG_ID}`] } };
        return { node: { backendNodeId: 18, attributes: ["id", "__next-route-announcer__"] } };
      }
      if (method === "DOM.resolveNode") return { object: { objectId: `obj-${p.backendNodeId}` } };
      if (method === "Runtime.releaseObject") return {};
      if (method === "Runtime.callFunctionOn") {
        const bid = Number(String(p.objectId || "").replace("obj-", ""));
        if (bid === 15 && p.arguments?.length === 2) {
          if (bid === 15 && state.draft === "") {
            state.draft = p.arguments[0].value;
            return { result: { value: true } };
          }
          return { result: { value: false } };
        }
        // Execute the actual serialized DOM check so stale coordinates, overlays
        // and DOM edits invisible to the AX snapshot are covered here.
        const point = coordsByBackend.get(bid) || { x: 50, y: 50 };
        const target = {
          isConnected: true,
          getAttribute: () => null,
          scrollIntoView: () => {},
          getBoundingClientRect: () => ({
            left: point.x - 5 + (bid === 17 && state.moved ? 24 : 0),
            top: point.y - 5, width: 10, height: 10,
          }),
          contains: element => element === target,
        };
        const dom = { elementFromPoint: () => bid === 17 && state.covered ? {} : target };
        const args = p.arguments.map(arg => {
          if (!arg.objectId) return arg.value;
          assert.equal(arg.objectId, "obj-15");
          return { isConnected: true, value: state.domDraft ?? state.draft };
        });
        const resolvePoint = new Function("location", "document", "return " + p.functionDeclaration)(
          { href: state.domUrl ?? state.url }, dom
        );
        return { result: { value: resolvePoint.apply(target, args) } };
      }
      if (method === "Input.dispatchMouseEvent") {
        state.mouseEvents.push({ type: p.type, x: p.x, y: p.y });
        if (p.type === "mouseMoved" && p.x === 170) onSendMove?.(state);
        if (p.type === "mouseReleased") {
          if (p.x === 120) state.panel = "settings";
          else if (p.x === 110) state.panel = "producer";
          else if (p.x === 720) state.panel = null;
          else if (p.x === 170) {
            state.clickedSend++;
            if (onSendRelease) onSendRelease(state);
            state.sent = true;
            state.draft = "";
          } else if (p.x === 460 || p.x === 560) {
            state.secondSelected = p.x === 560;
            state.panel = "song-menu";
          } else if (p.x === 810) state.panel = "download-sub";
          else if (p.x === 840) {
            state.panel = null;
            if (pendingDownloadReject && downloadTimeout) {
              pendingDownloadReject(new Error("waitForEvent download timeout"));
            } else if (pendingDownloadResolve) {
              pendingDownloadResolve({
                suggestedFilename: () => downloadFilename,
                failure: async () => { if (downloadFailure instanceof Error) throw downloadFailure; return downloadFailure; },
                cancel: async () => { state.cancelled++; },
                delete: async () => { state.deleted++; },
                saveAs: async (outPath) => {
                  state.savedTo = outPath;
                  fs.writeFileSync(outPath, validMp3);
                },
              });
            }
          }
        }
        return {};
      }
      if (method === "Input.dispatchKeyEvent") {
        state.keyEvents.push({ type: p.type, key: p.key });
        if (p.key === "Escape" && p.type === "keyUp") state.panel = null;
        return {};
      }
      throw new Error("unexpected cdp method: " + method);
    },
    waitForEvent(event) {
      assert.equal(event, "download");
      if (earlyDownload) return Promise.resolve({
        suggestedFilename: () => downloadFilename,
        saveAs: async out => { state.savedTo = out; },
      });
      return new Promise((resolve, reject) => {
        pendingDownloadResolve = resolve;
        pendingDownloadReject = reject;
      });
    },
    async goto(targetUrl) {
      state.navigatedUrls.push(targetUrl);
    },
  };

  const tabs = initialTabs || [
    { label: "p1", targetId: "tgt-1", title: "Google Flow", url: PROJECT_URL, active: true, page: { goto: async (u) => state.navigatedUrls.push(`p1:${u}`) } },
    { label: "p2", targetId: "tgt-2", title: "Google Flow Music", url: state.url, active: false, page: pageObj },
  ];

  const task = {
    spaceId,
    id: spaceId,
    name: "Craft Flow",
    async tabs() {
      return tabs.map((t) => (t.label === "p2" && !initialTabs ? { ...t, url: state.url } : t));
    },
    page(label) {
      const hit = tabs.find((t) => t.label === label);
      return hit?.page || pageObj;
    },
    async newPage() {
      state.newPages++;
      return pageObj;
    },
  };

  const spaces = [
    ...extraSpaces,
    { id: spaceId, name: "Craft Flow", ownership },
  ];

  const env = {
    listTaskSpaces: async () => spaces,
    useTaskSpace: async (name) => {
      state.usedSpaces.push(name);
      return task;
    },
    claimTaskSpace: async (name) => {
      state.claimedSpaces.push(name);
      return task;
    },
    createTaskSpace: async (name) => {
      state.createdSpaces.push(name);
      return task;
    },
    musicSession,
    sleep: async () => {},
    now,
  };

  return { state, env, task, pageObj };
}

test("buildEgoMusicScript and buildEgoOpenMusicScript parse cleanly without top-level await IIFE", () => {
  const s1 = buildEgoMusicScript({ op: "inspect" });
  const s2 = buildEgoOpenMusicScript(FLOW_MUSIC_STUDIO);
  for (const src of [s1, s2]) {
    assert.equal(src.startsWith("await (async"), false);
    assert.ok(src.includes("__CF_JSON__:"));
    // Top-level await is allowed in module context; wrap in async function to check syntax cleanly in vm.
    new (Object.getPrototypeOf(async function () {}).constructor)(src);
  }
});

function serializedDriver(mock) {
  return createMusicEgo({
    getBinary: () => "/Users/test/.local/bin/ego-browser",
    execScript: async (script) => {
      // Exercise the actual stdin program with an isolated TaskSpace. Calling
      // runEgoMusicSession directly would miss accidental module dependencies.
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      const run = new AsyncFunction("listTaskSpaces", "useTaskSpace", "claimTaskSpace", "setTimeout", "console", script);
      const { listTaskSpaces, useTaskSpace, claimTaskSpace } = mock.env;
      const lines = [];
      await run(listTaskSpaces, useTaskSpace, claimTaskSpace, fn => fn(), {log: line => lines.push(line)});
      assert.equal(lines.length, 1);
      assert.ok(lines[0].startsWith("__CF_JSON__:"));
      return JSON.parse(lines[0].slice("__CF_JSON__:".length));
    },
  });
}

test("runEgoMusicSession handles inspect, draft, confirmSend, find, reviewExisting, and direct download with spaceId 0 and inactive p2", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-ego-music-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const mock = createEgoMock({ spaceId: 0, ownership: "user", now: () => 1000 });
  const driver = serializedDriver(mock);

  const info = await driver({ op: "inspect" });
  assert.equal(info.profile, "alice");
  assert.equal(info.model, "Lyria 4");
  assert.equal(info.credits, 120);
  assert.equal(info.plan, "PLUS");
  assert.equal(info.ref.pid, 1); // spaceId 0 -> pid 1
  assert.equal(info.ref.window, "ego-lite-0");
  assert.equal(info.ref.doc, "tgt-2");
  assert.deepEqual(mock.state.claimedSpaces, ["Craft Flow"]);
  assert.ok(mock.state.keyEvents.some((e) => e.key === "Escape"));

  const drafted = await driver({ ...info, op: "draft", prompt: promptText });
  assert.equal(drafted.drafted, true);
  assert.equal(mock.state.draft, promptText);

  const sent = await driver({
    ...drafted,
    op: "confirmSend",
    prompt: promptText,
    approvedOnce: true,
    expiresAt: Date.now() + 60_000,
  });
  assert.equal(sent.sent, true);
  assert.equal(mock.state.clickedSend, 1);

  const located = await driver({ op: "locate" });
  assert.equal(located.profile, "alice");

  const found = await driver({ ...info, op: "find", promptHash: sha(promptText) });
  assert.deepEqual(found.candidate, { id: SONG_ID, title: "Paper Boat", durationSec: 1 });

  const review = await driver({ ...info, op: "reviewExisting" });
  assert.deepEqual(review.candidate, { id: SONG_ID, title: "Paper Boat", durationSec: 1 });

  const outPath = path.join(tmp, "out.mp3");
  const dl = await driver({
    ...info,
    op: "download",
    promptHash: review.promptHash,
    candidate: review.candidate,
    outputPath: outPath,
  });
  assert.deepEqual(dl, { downloaded: true, savedDirect: true, filename: "Paper Boat.mp3" });
  assert.equal(mock.state.savedTo, outPath);
  assert.deepEqual(fs.readFileSync(outPath), validMp3);
});

test("runEgoMusicSession isolates other TaskSpaces, handles delegated/dirty/multi-tab errors, and accepts ?t=true", async () => {
  // Other space has Flow Music -> never claims or uses it
  const otherSpaceMock = createEgoMock({
    extraSpaces: [{ id: 9, name: "Personal", ownership: "user", recentTabTitles: ["Flow Music - Song"] }],
    tabs: [{ label: "p1", targetId: "tgt-1", title: "Google Flow", url: PROJECT_URL, active: true }],
  });
  const resOther = await runEgoMusicSession({ op: "inspect" }, otherSpaceMock.env);
  assert.equal(resOther.error, "CONNECT");
  assert.equal(resOther.detailed, true);
  assert.match(resOther.message, /其他工作区/);
  assert.deepEqual(otherSpaceMock.state.claimedSpaces, []);
  assert.deepEqual(otherSpaceMock.state.usedSpaces, ["Craft Flow"]);

  // Delegated space refused
  const delegated = createEgoMock({ ownership: "agentDelegatedToUser" });
  const resDel = await runEgoMusicSession({ op: "inspect" }, delegated.env);
  assert.equal(resDel.error, "CONNECT");
  assert.match(resDel.message, /手动操作/);

  // Dirty query rejected
  const dirty = createEgoMock({ url: `${MUSIC_URL}?gclid=abc` });
  const resDirty = await runEgoMusicSession({ op: "inspect" }, dirty.env);
  assert.equal(resDirty.error, "CONNECT");
  assert.match(resDirty.message, /gclid|额外链接参数/);

  // Exact ?t=true accepted
  const tagged = createEgoMock({ url: `${MUSIC_URL}?t=true` });
  const resTagged = await runEgoMusicSession({ op: "inspect" }, tagged.env);
  assert.equal(resTagged.ref.url, `${MUSIC_URL}?t=true`);

  // Multiple Flow Music tabs: rejects when none active, picks active when one is active
  const multiNone = createEgoMock({
    tabs: [
      { label: "p2", targetId: "t2", title: "M1", url: MUSIC_URL, active: false },
      { label: "p3", targetId: "t3", title: "M2", url: MUSIC_URL.replace("11111111", "22222222"), active: false },
    ],
  });
  const resMulti = await runEgoMusicSession({ op: "inspect" }, multiNone.env);
  assert.equal(resMulti.error, "CONNECT");
  assert.match(resMulti.message, /多个 Flow Music/);

  const multiOne = createEgoMock({
    url: MUSIC_URL.replace("11111111", "22222222"),
    tabs: [
      { label: "p2", targetId: "t2", title: "M1", url: MUSIC_URL, active: false },
      { label: "p3", targetId: "t3", title: "M2", url: MUSIC_URL.replace("11111111", "22222222"), active: true },
    ],
  });
  const resPick = await runEgoMusicSession({ op: "inspect" }, multiOne.env);
  assert.equal(resPick.ref.doc, "t3");
});

test("confirmSend guards hover drift, expiry before send, and post-click UNCERTAIN", async () => {
  // 1. Draft changed during hover -> beforeSendPreflight, no click
  const driftMock = createEgoMock({
    onSendMove: (s) => { s.draft = "tampered"; },
  });
  const driverDrift = createMusicEgo({
    getBinary: () => "/tmp/ego-browser",
    execScript: async (script) => runEgoMusicSession(JSON.parse(/^const __q = (.*);$/m.exec(script)[1]), driftMock.env),
  });
  const info1 = await driverDrift({ op: "inspect" });
  const draft1 = await driverDrift({ ...info1, op: "draft", prompt: promptText });
  await assert.rejects(
    driverDrift({ ...draft1, op: "confirmSend", prompt: promptText, approvedOnce: true, expiresAt: Date.now() + 60_000 }),
    (err) => err.macCode === "INPUT" && err.beforeSend === true
  );
  assert.equal(driftMock.state.clickedSend, 0);

  // 2. Expired right after hover -> EXPIRED before click
  let clock = 1000;
  const expMock = createEgoMock({
    now: () => clock,
    onSendMove: () => { clock = 5000; },
  });
  const info2 = await runEgoMusicSession({ op: "inspect" }, expMock.env);
  const draft2 = await runEgoMusicSession({ ...info2, op: "draft", prompt: promptText }, expMock.env);
  const expRes = await runEgoMusicSession(
    { ...draft2, op: "confirmSend", prompt: promptText, approvedOnce: true, expiresAt: 4000 },
    expMock.env
  );
  assert.equal(expRes.error, "EXPIRED");
  assert.equal(expRes.preflight, true);
  assert.equal(expMock.state.clickedSend, 0);

  // 3. Post-click error -> UNCERTAIN
  const uncMock = createEgoMock({
    onSendRelease: () => { throw new Error("socket dropped"); },
  });
  const driverUnc = createMusicEgo({
    getBinary: () => "/tmp/ego-browser",
    execScript: async (script) => runEgoMusicSession(JSON.parse(/^const __q = (.*);$/m.exec(script)[1]), uncMock.env),
  });
  const info3 = await driverUnc({ op: "inspect" });
  const draft3 = await driverUnc({ ...info3, op: "draft", prompt: promptText });
  await assert.rejects(
    driverUnc({ ...draft3, op: "confirmSend", prompt: promptText, approvedOnce: true, expiresAt: Date.now() + 60_000 }),
    (err) => err.macCode === "UNCERTAIN" && err.uncertain === true
  );
  assert.equal(uncMock.state.clickedSend, 1);
});

test("Ego-lite rechecks history, DOM hit target, session and actual input after hovering Send", async () => {
  for (const [change, expected] of [
    [{sent: true}, "DUPLICATE"],
    [{moved: true}, "CHANGED"],
    [{covered: true}, "CHANGED"],
    [{domUrl: PROJECT_URL}, "CHANGED"],
    [{domDraft: "different draft"}, "INPUT"],
  ]) {
    const mock = createEgoMock({ onSendMove: state => Object.assign(state, change) });
    const call = q => runEgoMusicSession(q, mock.env);
    const info = await call({op:"inspect"});
    const draft = await call({...info, op:"draft", prompt:promptText});
    const reply = await call({...draft, op:"confirmSend", prompt:promptText,
      approvedOnce:true, expiresAt:Date.now() + 60_000});
    assert.equal(reply.error, expected, JSON.stringify(change));
    assert.equal(reply.preflight, true);
    assert.equal(mock.state.clickedSend, 0);
    assert.equal(mock.state.mouseEvents.some(e => e.x === 170 && e.type === "mousePressed"), false);
  }
});

test("Ego-lite refuses a recycled tab label and ambiguous workspaces", async () => {
  const mock = createEgoMock();
  const info = await runEgoMusicSession({op:"inspect"}, mock.env);
  const tabs = await mock.task.tabs();
  tabs[1].targetId = "replacement";
  mock.task.tabs = async () => tabs;
  const draft = await runEgoMusicSession({...info, op:"draft", prompt:promptText}, mock.env);
  assert.equal(draft.error, "CHANGED");
  assert.equal(mock.state.draft, "");
  const duplicate = createEgoMock({extraSpaces:[{id:9,name:"Craft Flow",ownership:"user"}]});
  const result = await runEgoMusicSession({op:"inspect"}, duplicate.env);
  assert.equal(result.error, "CHANGED");
  assert.deepEqual(duplicate.state.claimedSpaces, []);
  assert.deepEqual(duplicate.state.usedSpaces, []);
});

test("download rejects mismatched filename, download failure, and timeout without calling saveAs", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-ego-dl-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const outPath = path.join(tmp, "bad.mp3");

  const wrongName = createEgoMock({ sent: true, downloadFilename: "Wrong Song.mp3" });
  const info1 = await runEgoMusicSession({ op: "inspect" }, wrongName.env);
  const res1 = await runEgoMusicSession(
    { ...info1, op: "download", prompt: promptText, candidate: { id: SONG_ID, title: "Paper Boat", durationSec: 1 }, outputPath: outPath },
    wrongName.env
  );
  assert.equal(res1.error, "DOWNLOAD");
  assert.equal(wrongName.state.savedTo, null);
  assert.equal(wrongName.state.cancelled, 0);
  assert.equal(wrongName.state.deleted, 0);

  const failed = createEgoMock({ sent: true, downloadFailure: "NETWORK_FAILED" });
  const info2 = await runEgoMusicSession({ op: "inspect" }, failed.env);
  const res2 = await runEgoMusicSession(
    { ...info2, op: "download", prompt: promptText, candidate: { id: SONG_ID, title: "Paper Boat", durationSec: 1 }, outputPath: outPath },
    failed.env
  );
  assert.equal(res2.error, "DOWNLOAD");
  assert.equal(failed.state.savedTo, null);
  assert.equal(failed.state.deleted, 0);

  for (const options of [{earlyDownload:true}, {downloadFailure:new Error("lost status")}]) {
    const mock = createEgoMock({sent:true, ...options});
    const info = await runEgoMusicSession({op:"inspect"}, mock.env);
    const refused = await runEgoMusicSession(
      { ...info, op:"download", prompt:promptText, candidate:{id:SONG_ID, title:"Paper Boat", durationSec:1}, outputPath:outPath },
      mock.env
    );
    assert.equal(refused.error, "DOWNLOAD");
    assert.equal(mock.state.savedTo, null);
    assert.equal(mock.state.deleted, 0);
    assert.equal(mock.state.cancelled, 0);
    if (options.earlyDownload) {
      assert.equal(mock.state.mouseEvents.some(e => e.x === 840 && e.type === "mousePressed"), false);
    }
  }

  const timedOut = createEgoMock({ sent: true, downloadTimeout: true });
  const info3 = await runEgoMusicSession({ op: "inspect" }, timedOut.env);
  const res3 = await runEgoMusicSession(
    { ...info3, op: "download", prompt: promptText, candidate: { id: SONG_ID, title: "Paper Boat", durationSec: 1 }, outputPath: outPath },
    timedOut.env
  );
  assert.equal(res3.error, "DOWNLOAD");
  assert.equal(res3.detailed, true);
  assert.match(res3.message, /60 秒内未收到配乐/);
});

test("openMusic reuses blank tab, calls task.newPage() when none is blank, and rejects non-studio URLs", async () => {
  const execCalls = [];
  const runOpen = async (script, mock) => {
    execCalls.push(script);
    const fn = new (Object.getPrototypeOf(async function () {}).constructor)(
      "listTaskSpaces", "createTaskSpace", "claimTaskSpace", "useTaskSpace",
      script.replace(/console\.log\([\s\S]*?\);\s*$/, "return __out;")
    );
    return fn(mock.env.listTaskSpaces, mock.env.createTaskSpace, mock.env.claimTaskSpace, mock.env.useTaskSpace);
  };

  // Non-blank only -> calls newPage(), never touches p1
  const nonBlank = createEgoMock({
    tabs: [{ label: "p1", targetId: "t1", title: "Google Flow", url: PROJECT_URL, active: true }],
  });
  const d1 = createMusicEgo({ getBinary: () => "/tmp/ego-browser", execScript: (s) => runOpen(s, nonBlank) });
  assert.deepEqual(await d1.openMusic(), { opened: true });
  assert.equal(nonBlank.state.newPages, 1);
  assert.deepEqual(nonBlank.state.navigatedUrls, [FLOW_MUSIC_STUDIO]);

  // Blank tab exists -> reuses blank tab
  let blankNav = null;
  const withBlank = createEgoMock({
    tabs: [{ label: "p1", targetId: "t1", title: "New Tab", url: "about:blank", active: true, page: { goto: async (u) => { blankNav = u; } } }],
  });
  const d2 = createMusicEgo({ getBinary: () => "/tmp/ego-browser", execScript: (s) => runOpen(s, withBlank) });
  assert.deepEqual(await d2.openMusic(), { opened: true });
  assert.equal(withBlank.state.newPages, 0);
  assert.equal(blankNav, FLOW_MUSIC_STUDIO);

  await assert.rejects(d2.openMusic("https://evil.example/"), /Unexpected music URL/);
});

test("createFlowMusic directDownload skips preflight/watch, validates savedDirect/filename/bytes, and reset clears state", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cf-direct-music-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let preflightCalls = 0;
  let watchCalls = 0;
  let replyFilename = "Morning.mp3";
  let replySavedDirect = true;
  let writeTampered = false;
  let saved = [];
  const page = {
    ref: { pid: 1, window: "ego-lite-0", doc: "p2", url: MUSIC_URL },
    profile: "alice",
    credits: 100,
    plan: "PLUS",
    model: "Lyria 4",
    grantPending: false,
  };
  const service = createFlowMusic({
    directory,
    verifyProject: () => {},
    directDownload: async () => true,
    preflight: async () => { preflightCalls++; },
    downloads: async () => { preflightCalls++; return directory; },
    watch: () => { watchCalls++; throw new Error("watch must not be called"); },
    driver: async (q) => {
      if (q.op === "locate") return structuredClone(page);
      if (q.op === "inspect" || q.op === "draft") return { ...structuredClone(page), ...(q.op === "draft" ? { drafted: true } : {}) };
      if (q.op === "confirmSend") return { sent: true };
      if (q.op === "find") return { candidate: { id: SONG_ID, title: "Morning", durationSec: 1 } };
      if (q.op === "download") {
        assert.ok(path.isAbsolute(q.outputPath));
        fs.writeFileSync(q.outputPath, writeTampered ? Buffer.from("bad") : validMp3);
        return { downloaded: true, savedDirect: replySavedDirect, filename: replyFilename };
      }
      throw new Error("unexpected op: " + q.op);
    },
    save: (projectId, result, title, jobId) => {
      saved.push({ projectId, title, jobId, durationSec: result.durationSec });
      return { audio: { title }, project: { id: projectId } };
    },
  });

  const c1 = await service({ action: "inspect", projectId: "proj-1" });
  const d1 = await service({ action: "draft", projectId: "proj-1", connectionId: c1.connectionId, prompt: promptText });
  service.reset();
  await assert.rejects(
    service({ action: "confirmSend", projectId: "proj-1", approvalId: d1.approvalId, prompt: promptText, acceptUnpriced: true }),
    /失效/
  );

  const c2 = await service({ action: "inspect", projectId: "proj-1" });
  const d2 = await service({ action: "draft", projectId: "proj-1", connectionId: c2.connectionId, prompt: promptText });
  const sent = await service({ action: "confirmSend", projectId: "proj-1", approvalId: d2.approvalId, prompt: promptText, acceptUnpriced: true });
  assert.equal(preflightCalls, 0);

  replyFilename = "Wrong.mp3";
  await assert.rejects(service({ action: "collect", projectId: "proj-1", pendingId: sent.pendingId }), /未能确认下载结果/);
  assert.equal(saved.length, 0);

  replyFilename = "Morning.mp3";
  replySavedDirect = false;
  await assert.rejects(service({ action: "collect", projectId: "proj-1", pendingId: sent.pendingId }), /未能确认下载结果/);
  assert.equal(saved.length, 0);

  replySavedDirect = true;
  writeTampered = true;
  await assert.rejects(service({ action: "collect", projectId: "proj-1", pendingId: sent.pendingId }), /完整的 MP3/);
  assert.equal(saved.length, 0);

  writeTampered = false;
  const collected = await service({ action: "collect", projectId: "proj-1", pendingId: sent.pendingId });
  assert.equal(collected.pending, false);
  assert.equal(saved.length, 1);
  assert.equal(watchCalls, 0);
  assert.equal(preflightCalls, 0);
});

test("createBrowserMultiplexer blocks switching while switchBlocked is true and invokes onSwitch", async () => {
  const saved = { value: "chrome" };
  let musicBusy = true;
  let switchedTo = null;
  const stub = (name) => ({
    support: async () => "ready",
    active: () => false,
    request: async () => ({ connected: false, from: name }),
  });
  const mux = createBrowserMultiplexer({
    store: { read: () => saved.value, save: (v) => (saved.value = v), hasExplicit: () => true },
    drivers: { chrome: stub("chrome"), edge: stub("edge"), "ego-lite": stub("ego-lite") },
    switchBlocked: () => musicBusy,
    onSwitch: (target) => { switchedTo = target; },
  });
  await assert.rejects(() => mux.setBackend("ego-lite"), /待取回任务/);
  assert.equal(switchedTo, null);
  musicBusy = false;
  await mux.setBackend("ego-lite");
  assert.equal(switchedTo, "ego-lite");
});

test("openFlowMusic mentions Ego-lite Craft Flow workspace on failure", async () => {
  await assert.rejects(
    openFlowMusic(async () => { throw new Error("boom"); }, { browser: "ego-lite" }),
    /Ego-lite 的 Craft Flow 工作区/
  );
});


test("Ego-lite backend cannot change during music operations, including automatic fallback", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cf-music-switch-"));
  t.after(() => fs.rmSync(directory, {recursive:true,force:true}));
  let release;
  const music = createFlowMusic({
    directory, verifyProject() {},
    driver: () => new Promise(resolve => { release = resolve; }),
  });
  const switches = [];
  const stub = status => ({active: () => false, support: async () => status});
  const mux = createBrowserMultiplexer({
    store:{read: () => "chrome", save: () => {}, hasExplicit: () => false},
    drivers:{chrome:stub("chrome"), "ego-lite":stub("ready")},
    switchBlocked: () => music.busy(),
    onSwitch: backend => { switches.push(backend); music.reset(); },
  });
  const pending = music({action:"inspect", projectId:"project1"});
  assert.equal(music.busy(), true);
  await assert.rejects(mux.setBackend("ego-lite"), /待取回任务/);
  await mux.statuses();
  assert.equal(mux.getBackend(), "chrome");
  assert.deepEqual(switches, []);
  release({profile:"alice",model:"Lyria 4"});
  const {connectionId} = await pending;
  assert.equal(music.busy(), false);
  await mux.statuses();
  assert.equal(mux.getBackend(), "ego-lite");
  assert.deepEqual(switches, ["ego-lite"]);
  await assert.rejects(music({action:"draft", projectId:"project1", connectionId, prompt:promptText}), /失效/);
  assert.equal(music.busy(), false);
});

test("cancelMenu uses page.keyboard.press('Escape') and retries with CDP Escape if menu stays open", async () => {
  const mock = createEgoMock({ spaceId: 1 });
  const kbPresses = [];
  const origCdp = mock.pageObj.cdp;
  mock.pageObj.keyboard = {
    async press(key) {
      kbPresses.push(key);
      // Simulate first keyboard Escape missing the menu so CDP retry runs.
    },
  };
  mock.pageObj.cdp = async (method, params, opts) => {
    if (method === "DOM.focus") {
      mock.state.cdpCalls.push({ method, params });
      return {};
    }
    return origCdp(method, params, opts);
  };
  const res = await runEgoMusicSession({ op: "inspect" }, mock.env);
  assert.equal(res.profile, "alice");
  assert.equal(res.credits, 120);
  assert.deepEqual(kbPresses, ["Escape"]);
  assert.ok(mock.state.cdpCalls.some((c) => c.method === "DOM.focus"));
  assert.ok(mock.state.keyEvents.some((e) => e.type === "keyDown" && e.key === "Escape"));
  assert.ok(mock.state.keyEvents.some((e) => e.type === "keyUp" && e.key === "Escape"));
  assert.equal(mock.state.panel, null);
});

test("inspect cleans up a self-opened Settings menu on error but never dismisses a pre-existing menu", async () => {
  // 1. Self-opened Settings menu gets cleaned up on failure (unexpected extra alert inside menu check).
  const selfOpen = createEgoMock({
    spaceId: 1,
    extraAx: (list, rootKids, state) => {
      if (state.panel === "settings") {
        rootKids.push("stray-dlg");
        list.push(ax("stray-dlg", "dialog", { name: "Unexpected", backendDOMNodeId: 99 }));
      }
    },
  });
  const resSelf = await runEgoMusicSession({ op: "inspect" }, selfOpen.env);
  assert.equal(resSelf.error, "MENU");
  assert.ok(selfOpen.state.keyEvents.some((e) => e.key === "Escape"), "expected cleanup Escape for self-opened menu");

  // 2. Pre-existing open menu fails immediately with MENU and sends ZERO Escape events.
  const preOpen = createEgoMock({ spaceId: 1 });
  preOpen.state.panel = "settings";
  const resPre = await runEgoMusicSession({ op: "inspect" }, preOpen.env);
  assert.equal(resPre.error, "MENU");
  assert.equal(preOpen.state.keyEvents.length, 0);
  assert.equal(preOpen.state.panel, "settings");
});

test("collectMusicDomMarkers still neutralizes #__next-route-announcer__ when song query fails", async () => {
  const mock = createEgoMock({ spaceId: 1, sent: true, extraAx(list) {
    list.find(n => n.nodeId === "announcer").name.value = "Flow Music";
  } });
  const info = await runEgoMusicSession({ op: "inspect" }, mock.env);
  const origCdp = mock.pageObj.cdp;
  mock.pageObj.cdp = async (method, params, opts) => {
    if (method === "DOM.querySelectorAll" && params?.selector === '[id^="song-"]') {
      throw new Error("transient song query error");
    }
    return origCdp(method, params, opts);
  };
  const res = await runEgoMusicSession({ ...info, op: "find", promptHash: sha(promptText) }, mock.env);
  assert.notEqual(res.error, "MENU");
  assert.equal(res.profile, "alice");
});

test("Ego-lite serialized driver downloads only the selected second take", async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-ego-takes-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const secondTake = { id: "12345678-aaaa-4444-9999-eeeeeeeeeeee", title: "Autumn Shore", durationSec: 1 };
  const mock = createEgoMock({ sent: true, secondTake, downloadFilename: "Autumn Shore.mp3" });
  const driver = serializedDriver(mock);
  const info = await driver({ op: "inspect" });
  const found = await driver({ ...info, op: "find", promptHash: sha(promptText) });
  assert.deepEqual(found.candidates, [{ id: SONG_ID, title: "Paper Boat", durationSec: 1 }, secondTake]);
  const outputPath = path.join(tmp, "out.mp3");
  const result = await driver({ ...info, op: "download", promptHash: sha(promptText), candidate: found.candidates[1], outputPath });
  assert.equal(result.filename, "Autumn Shore.mp3");
  assert.equal(mock.state.secondSelected, true);
  assert.ok(!mock.state.mouseEvents.some(e => e.x === 460));
  assert.equal(mock.state.clickedSend, 0);
  assert.deepEqual(fs.readFileSync(outputPath), validMp3);
});

test("Ego-lite never sends cleanup Escape after navigation or replacement of its settings panel", async () => {
  for (const navigation of [true, false]) {
    const mock = createEgoMock();
    const cdp = mock.pageObj.cdp;
    mock.pageObj.cdp = async (method, params, opts) => {
      const result = await cdp(method, params, opts);
      if (method === "Input.dispatchMouseEvent" && params.type === "mouseReleased" && params.x === 120) {
        if (navigation) mock.state.url = PROJECT_URL;
        else mock.state.panel = "producer";
      }
      return result;
    };
    const result = await runEgoMusicSession({ op: "inspect" }, mock.env);
    assert.equal(result.error, navigation ? "CHANGED" : "MENU");
    assert.deepEqual(mock.state.keyEvents, []);
  }
});

test("Ego-lite checks for a still-open menu before falling back from a rejected keyboard press", async () => {
  for (const dismissed of [false, true]) {
    const mock = createEgoMock();
    mock.pageObj.keyboard = { async press() {
      if (dismissed) mock.state.panel = null;
      throw new Error("lost keyboard acknowledgement");
    } };
    const result = await runEgoMusicSession({ op: "inspect" }, mock.env);
    assert.equal(result.credits, 120);
    assert.equal(mock.state.panel, null);
    assert.equal(mock.state.keyEvents.length, dismissed ? 0 : 2);
  }
});

test("Ego-lite retries a transient route-announcer description failure without hiding real alerts", async () => {
  for (const hasAlert of [false, true]) {
    const mock = createEgoMock({ extraAx(list, rootKids) {
      list.find(n => n.nodeId === "announcer").name.value = "Flow Music";
      if (hasAlert) {
        rootKids.push("login-alert");
        list.push(ax("login-alert", "alert", { name: "Sign in", backendDOMNodeId: 19 }));
      }
    } });
    const cdp = mock.pageObj.cdp;
    let attempts = 0;
    mock.pageObj.cdp = async (method, params, opts) => {
      if (method === "DOM.describeNode" && params.nodeId === 180 && ++attempts === 1) {
        throw new Error("transient description error");
      }
      return cdp(method, params, opts);
    };
    const result = await runEgoMusicSession({ op: "inspect" }, mock.env);
    assert.ok(attempts >= 2);
    if (hasAlert) assert.equal(result.error, "MENU");
    else assert.equal(result.credits, 120);
  }
});
