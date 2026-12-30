// Run the actual panel against a minimal offline host. No browser, profile or API access.
import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const source = buildSync({
  stdin: {
    contents: 'export * from "./modules/audio-panel"; export { initLocale } from "./i18n";',
    resolveDir: fileURLToPath(new URL("../src/ui", import.meta.url)),
  },
  bundle: true, globalName: "panel", format: "iife", write: false,
}).outputFiles[0].text;

function fixture(apiStatus = { configured: true, effectiveAuthMode: "api_key" }, locale = "en") {
  let controls = new Map();
  const window = new EventTarget();
  const timers = new Map();
  let timerId = 0;
  let renderController;
  const document = {
    getElementById: id => controls.get(id),
    querySelectorAll: selector => controls.has(selector) ? [controls.get(selector)] : [],
  };
  class FileReader {
    async readAsDataURL(blob) {
      this.result = `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`;
      this.onload();
    }
  }
  const panel = runInNewContext(source + "\npanel", {
    document, FileReader, window,
    setTimeout(fn, ms) { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout(id) { timers.delete(id); },
  });
  panel.initLocale(locale);
  const state = {
    project: { id: "p1", audioTracks: [] }, apiStatus, audMood: "bright", audBpm: 120,
    imageCache: new Map(), audMusicPrompt: "", audTtsText: "", activeModule: "audio",
  };
  const host = {
    state, icons: { spark: "" }, esc: v => String(v).replaceAll("<", "&lt;"),
    calls: [], messages: [], settingsOpened: false,
    setBusy: () => { state.busy = true; host.controller = new AbortController(); host.render(); },
    clearBusy: () => { state.busy = false; host.render(); },
    getBusySignal: () => host.controller.signal,
    toast: message => host.messages.push(message),
    openSettingsModal: () => { host.settingsOpened = true; },
    callTool: async (method, args) => {
      host.calls.push({ method, ...args });
      return host.respond(args);
    },
    respond: () => ({ audio: { path: "example.mp3" }, project: state.project }),
    hydrate: result => { host.hydrated = result; },
    ensureAsset: async () => "blob:local",
    scheduleSave: () => { host.saved = true; },
    window, timers, musicPoll: () => panel.pendingMusicPoll(state),
    tick() {
      assert.equal(timers.size, 1);
      const [[id, timer]] = timers;
      timers.delete(id);
      return timer.fn();
    },
    render() {
      renderController?.abort();
      renderController = new AbortController();
      host.renderSignal = renderController.signal;
      if (state.activeModule !== "audio") {
        controls.clear();
        host.html = "";
        return;
      }
      host.html = panel.renderAudioView(host);
      controls = new Map();
      for (const [, attr, value] of host.html.matchAll(/ (id|data-aud-[\w-]+|data-music-[\w-]+)="([^"]+)"/g)) {
        const name = attr.replace(/^data-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        const key = attr === "id" ? value : `[${attr}]`;
        controls.set(key, {
          dataset: { [name]: value }, focus() {},
          ...(key === "inp-aud-import" ? { click() {} } : {}),
          addEventListener(type, cb) { this[type] = cb; },
        });
      }
      panel.bindAudioEvents(host);
    },
    control: key => controls.get(key),
    fire(key, event = "click", props = {}) {
      const control = controls.get(key);
      assert.ok(control?.[event], `Missing ${key} ${event}`);
      return control[event]({ target: props });
    },
  };
  host.render();
  return host;
}

test("No key or Vertex opens local Flow Music; import uses ordered chunks and never calls generation", async () => {
  for (const status of [{ configured: false }, { configured: true, effectiveAuthMode: "vertex_adc" }]) {
    const h = fixture(status, "zh");
    assert.match(h.html, /Google One 会员权益/);
    assert.doesNotMatch(h.html, /btn-aud-run/);
    await h.fire("btn-aud-open");
    assert.deepEqual(h.calls[0], { method: "studio_flow_music", action: "open" });
    const file = new File([new Uint8Array(3 * 1024 * 1024 + 1)], "test.wav");
    const result = h.respond();
    h.respond = args => args.offset === 0 ? { offset: file.size - 1, transferId: "t1" } : result;
    await h.fire("inp-aud-import", "change", { files: [file] });
    assert.equal(h.calls[1].chunk.length, 4 * 1024 * 1024);
    assert.equal(h.calls[2].transferId, "t1");
    assert.equal(h.calls[2].offset, file.size - 1);
    assert.equal(h.calls[2].projectId, "p1");
    assert.equal(h.hydrated.audioPreviewFile, file);
    await h.fire("btn-aud-music");
    assert.match(h.html, /Lyria 4/);
    assert.doesNotMatch(h.html, /btn-aud-run/);
    h.fire("btn-aud-settings");
    assert.equal(h.settingsOpened, true);
    assert.ok(h.calls.every(c => c.method === "studio_flow_music"));
  }
});

test("Lyria 4 defers the reference until generation; switching to 3.5 or narration isolates inputs", async () => {
  const h = fixture();
  assert.match(h.html, /value="lyria-4" selected/);
  assert.match(h.html, /\$0\.10/);
  h.fire("inp-aud-prompt", "input", { value: "  light jazz " });
  const file = new File(["sample"], "test.mp3");
  h.fire("inp-aud-ref", "change", { files: [file] });
  assert.equal(h.calls.length, 0);
  await h.fire("btn-aud-run");
  assert.deepEqual(h.calls[0], {
    method: "generate_audio", kind: "music", projectId: "p1", model: "lyria-4", prompt: "light jazz",
    mood: "bright", bpm: 120, instrumental: true, referenceDataUrl: "data:audio/mpeg;base64,c2FtcGxl",
  });
  h.fire("inp-aud-ref", "change", { files: [file] });
  h.fire("sel-aud-model", "change", { value: "lyria-3.5" });
  assert.match(h.html, /\$0\.08/);
  assert.doesNotMatch(h.html, /inp-aud-ref/);
  await h.fire("btn-aud-run");
  assert.equal(h.calls[1].model, "lyria-3.5");
  assert.equal(h.calls[1].referenceDataUrl, undefined);
  h.fire("btn-aud-tts");
  h.fire("inp-aud-tts", "input", { value: "hello" });
  await h.fire("btn-aud-run");
  assert.deepEqual(h.calls[2], {
    method: "generate_audio", projectId: "p1", kind: "tts", prompt: "hello", voiceName: "Kore",
  });
});

test("Editing sends only the selected track and instructions; assigning resets the previous music start", async () => {
  const h = fixture();
  h.state.project.audioTracks = [{ id: "t4", canEdit: true, kind: "music", model: "lyria-4", title: "Test", path: "m.mp3" }];
  h.state.project.timeline = { bgmStartSec: 8, bgmPath: "old.mp3", bgmFadeSec: 2 };
  h.render();
  h.fire("inp-aud-ref", "change", { files: [new File(["x"], "test.wav")] });
  h.fire("[data-aud-edit]");
  assert.doesNotMatch(h.html, /inp-aud-ref|inp-aud-bpm/);
  h.fire("inp-aud-prompt", "input", { value: "Change drums" });
  await h.fire("btn-aud-run");
  assert.deepEqual(h.calls[0], {
    method: "generate_audio", projectId: "p1", kind: "music", model: "lyria-4", editTrackId: "t4", prompt: "Change drums",
  });
  h.fire("[data-aud-assign]");
  assert.deepEqual(h.state.project.timeline, { bgmPath: "m.mp3", bgmStartSec: 0, bgmFadeSec: 2 });
  assert.equal(h.saved, true);
});

test("Cancelled import cleans up its transfer; changing projects while reading a reference prevents billing", async () => {
  const h = fixture();
  h.fire("btn-aud-flow");
  h.respond = () => {
    h.controller.abort();
    return { transferId: "tx", offset: 3 * 1024 * 1024 };
  };
  await h.fire("inp-aud-import", "change", { files: [new File([new Uint8Array(4 * 1024 * 1024)], "a.wav")] });
  assert.deepEqual(h.calls.map(c => c.action), ["import", "cancel"]);
  assert.equal(h.calls[1].transferId, "tx");
  h.fire("btn-aud-music");
  h.fire("inp-aud-ref", "change", { files: [new File(["x"], "song.wav")] });
  h.fire("inp-aud-prompt", "input", { value: "private draft" });
  const pending = h.fire("btn-aud-run");
  h.state.project = { id: "p2", audioTracks: [] };
  await pending;
  assert.equal(h.calls.length, 2);
  assert.doesNotMatch(h.html, /private draft|song\.wav/);
  assert.equal(h.hydrated, undefined);
});

test("Invalid references and imports stay local and pending results never replace another project", async () => {
  const h = fixture();
  h.fire("inp-aud-ref", "change", { files: [{ name: "big.mp3", size: 6 * 1024 * 1024 + 1 }] });
  assert.match(h.messages.at(-1), /6 MiB/);
  h.fire("btn-aud-flow");
  await h.fire("inp-aud-import", "change", { files: [{ name: "big.wav", size: 64 * 1024 * 1024 + 1 }] });
  assert.match(h.messages.at(-1), /64 MiB/);
  assert.equal(h.calls.length, 0);
  h.fire("btn-aud-music");
  h.fire("inp-aud-prompt", "input", { value: "bossa nova" });
  h.respond = () => {
    const project = h.state.project;
    h.state.project = { id: "p2", audioTracks: [] };
    return { audio: { path: "track.mp3" }, project };
  };
  await h.fire("btn-aud-run");
  assert.equal(h.calls.length, 1);
  assert.equal(h.hydrated, undefined);
  assert.equal(h.state.project.id, "p2");
});

test("Vertex stays selected and only explicit Lyria 4 generation can request the existing Google key", async () => {
  const h = fixture({ configured: true, effectiveAuthMode: "vertex_adc", hasApiKey: true, baseUrl: "https://generativelanguage.googleapis.com" });
  assert.match(h.html, /btn-aud-open/);
  h.fire("btn-aud-music");
  assert.match(h.html, /Generate with Gemini key/);
  h.fire("inp-aud-prompt", "input", { value: "quiet piano" });
  await h.fire("btn-aud-run");
  assert.equal(h.calls[0].useGeminiKey, true);
  h.fire("sel-aud-model", "change", { value: "lyria-3.5" });
  await h.fire("btn-aud-run");
  assert.equal(h.calls[1].useGeminiKey, undefined);
  assert.equal(h.state.apiStatus.effectiveAuthMode, "vertex_adc");
  h.state.apiStatus.baseUrl = "https://example.invalid";
  h.fire("sel-aud-model", "change", { value: "lyria-4" });
  assert.doesNotMatch(h.html, /btn-aud-run/);
});

const page = {
  profile: "demo", model: "Lyria 4", credits: 50, plan: "MEMBER",
  grantPending: true, connectionId: "connection",
};
const pending = { pending: true, pendingId: "job" };

function member(locale = "en") {
  const h = fixture({ configured: true, effectiveAuthMode: "vertex_adc" }, locale);
  h.state.runtimeHealth = { musicSession: true };
  h.render();
  h.respond = args => {
    if (args.action === "inspect") return page;
    if (args.action === "draft") return { ...page, connectionId: "renewed", approvalId: "approval", expiresAt: Date.now() + 120_000 };
    if (args.action === "confirmSend") return pending;
    if (args.action === "forget") return { forgotten: true, pending: false };
    throw new Error("Unexpected action");
  };
  return h;
}

async function prepare(h) {
  await h.fire("btn-music-connect");
  h.fire("inp-music-prompt", "input", { value: "  solo piano  " });
  await h.fire("btn-music-draft");
}

test("Opening the studio offers a way back to the chat without claiming sign-in or preparing music",async()=>{
  const h=member("zh");
  assert.match(h.html,/已显示音乐对话/);
  h.respond=()=>({opened:true});
  const open=h.control("btn-aud-open").click;
  await open({detail:1});
  await open({detail:2});
  assert.deepEqual(h.calls,[{method:"studio_flow_music",action:"open"}]);
  assert.doesNotMatch(h.html,/音乐积分余额|btn-music-send|btn-music-draft/);
  h.respond=()=>page;
  await h.fire("btn-music-connect");
  assert.match(h.html,/@demo · Lyria 4/);
  assert.doesNotMatch(h.html,/若停在首页/);
});

test("Music chat is opt-in by capability and source, and requires a separate unpriced confirmation", async () => {
  const h = member("zh");
  assert.match(h.html, /连接当前音乐对话/);
  assert.match(h.html, /导入本地音乐/);
  assert.doesNotMatch(h.html, /btn-music-draft|btn-music-send/);
  for (const flag of [false, undefined, "true"]) {
    h.state.runtimeHealth.musicSession = flag;
    h.render();
    assert.doesNotMatch(h.html, /btn-music-connect/);
    assert.match(h.html, /btn-aud-import/);
  }
  h.state.runtimeHealth.musicSession = true;
  h.fire("btn-aud-music");
  assert.doesNotMatch(h.html, /btn-music-connect/);
  h.fire("btn-aud-flow");
  assert.equal(h.calls.length, 0);
  await h.fire("btn-music-connect");
  assert.match(h.html, /@demo · Lyria 4 · MEMBER/);
  assert.match(h.html, /音乐积分余额 50 · 单次扣点未知/);
  assert.match(h.html, /尚未授权 Google One/);
  await h.fire("btn-music-draft");
  assert.equal(h.calls.length, 1);
  assert.doesNotMatch(h.html, /btn-music-send/);
  h.fire("inp-music-prompt", "input", { value: " solo piano " });
  await h.fire("btn-music-draft");
  assert.deepEqual(h.calls, [
    { method: "studio_flow_music", action: "inspect", projectId: "p1" },
    { method: "studio_flow_music", action: "draft", projectId: "p1", connectionId: "connection", prompt: "solo piano" },
  ]);
  assert.match(h.html, /发送一次 · 扣点未知/);
  const send = h.control("btn-music-send").click;
  await send({ detail: 2 });
  assert.equal(h.calls.length, 2);
  await Promise.all([send({ detail: 1 }), send({ detail: 1 })]);
  await send({ detail: 1 });
  assert.equal(h.calls.length, 3);
  assert.deepEqual(h.calls[2], {
    method: "studio_flow_music", action: "confirmSend", projectId: "p1",
    approvalId: "approval", prompt: "solo piano", acceptUnpriced: true,
  });
  assert.match(h.html, /60 秒内只识别本次下载/);
  assert.doesNotMatch(h.html, /btn-music-send|btn-music-draft/);
  h.respond = () => ({ ...pending, message: "等待 <song>" });
  await h.fire("btn-music-collect");
  assert.deepEqual(h.calls[3], { method: "studio_flow_music", action: "collect", projectId: "p1", pendingId: "job" });
  assert.match(h.html, /等待 &lt;song>/);
  assert.equal(h.calls.length, 4);
  const project = { ...h.state.project, timeline: { bgmPath: "original.mp3" } };
  h.respond = () => ({ project, audio: { path: "new.mp3" } });
  h.ensureAsset = async path => (h.preview = path);
  await h.fire("btn-music-collect");
  assert.equal(h.hydrated.project, project);
  assert.equal(h.preview, "new.mp3");
  assert.match(h.html, /时间线保留原配乐/);
  assert.doesNotMatch(h.html, /btn-music-collect|btn-music-send|btn-music-forget/);
  assert.equal(h.state.apiStatus.effectiveAuthMode, "vertex_adc");
  assert.ok(h.calls.every(call => call.method === "studio_flow_music" && !call.useGeminiKey));
});

test("Editing, project or source changes, opening the website and expiry all invalidate a prepared send", async () => {
  for (const change of ["edit", "project", "source", "open", "expiry"]) {
    const h = member();
    await prepare(h);
    const send = h.control("btn-music-send").click;
    if (change === "edit") h.fire("inp-music-prompt", "input", { value: "strings" });
    if (change === "project") { h.state.project = { id: "p2" }; h.render(); }
    if (change === "source") { h.fire("btn-aud-tts"); h.fire("btn-aud-flow"); }
    if (change === "open") { h.respond = () => ({}); await h.fire("btn-aud-open"); }
    if (change === "expiry") h.state.audDraft.flowApproval.expiresAt = Date.now() - 1;
    await send({ detail: 1 });
    assert.doesNotMatch(h.html, /btn-music-send/);
    assert.equal(h.calls.some(call => call.action === "confirmSend"), false);
    if (change === "project") assert.doesNotMatch(h.html, /solo piano|@demo/);
  }
});

test("A missing approval, unknown or zero credit balance never enables sending from the panel", async () => {
  for (const fields of [{ approvalId: undefined }, { credits: null }, { credits: 0 }]) {
    const h = member();
    h.respond = args => args.action === "inspect" ? page : {
      ...page, approvalId: "id", expiresAt: Date.now() + 30_000, ...fields,
    };
    await prepare(h);
    assert.match(h.html, /send on the site/);
    assert.doesNotMatch(h.html, /btn-music-send|btn-music-draft/);
    assert.equal(h.calls.length, 2);
  }
});

test("An interrupted send recovers via inspect only, keeping stop-tracking available after manual import", async () => {
  for (const abort of [true, false]) {
    const h = member();
    await prepare(h);
    h.respond = args => {
      if (args.action === "confirmSend") {
        if (abort) h.controller.abort();
        else throw new Error("Timeout");
        return pending;
      }
      if (args.action === "inspect") return { ...page, ...pending };
      if (args.action === "import") return { audio: { path: "local.mp3" }, project: h.state.project };
      if (args.action === "forget") return { forgotten: true, pending: false };
    };
    await h.fire("btn-music-send");
    assert.match(h.html, /Reconnect and check/);
    assert.doesNotMatch(h.html, /btn-music-send|btn-music-draft/);
    await h.fire("btn-music-connect");
    assert.match(h.html, /Check track/);
    await h.fire("inp-aud-import", "change", { files: [new File(["x"], "local.mp3")] });
    assert.match(h.html, /Creation on the site will continue/);
    assert.ok(h.hydrated.audioPreviewFile);
    await h.fire("btn-music-forget");
    assert.deepEqual(h.calls.at(-1), { method: "studio_flow_music", action: "forget", projectId: "p1", pendingId: "job" });
    assert.doesNotMatch(h.html, /btn-music-collect|btn-music-forget/);
    assert.deepEqual(h.calls.map(call => call.action), ["inspect", "draft", "confirmSend", "inspect", "import", "forget"]);
  }
});

test("The local project is created once and a late track never hydrates a different project", async () => {
  const h = member();
  h.state.project = null;
  h.render();
  const respond = h.respond;
  h.respond = args => args.mode === "audio" ? { project: { id: "fresh" } } : respond(args);
  h.hydrate = result => { h.hydrated = result; h.state.project = result.project; };
  await prepare(h);
  await h.fire("btn-music-send");
  assert.equal(h.calls[0].method, "studio_create_project");
  assert.equal(h.hydrated.requestedMode, "audio");
  h.respond = () => {
    const project = h.state.project;
    h.state.project = { id: "other" };
    return { project, audio: { path: "new.mp3" } };
  };
  await h.fire("btn-music-collect");
  assert.ok(h.calls.slice(1).every(call => call.projectId === "fresh"));
  assert.equal(h.state.project.id, "other");
  assert.equal(h.hydrated.audio, undefined);
  assert.equal(h.state.busy, false);
});

test("A recovered track shows its timeline placement even when preview loading fails", async () => {
  const h = member();
  h.respond = args => args.action === "inspect" ? { ...page, ...pending } : {
    audio: { path: "new.mp3" }, project: { id: "p1", timeline: { bgmPath: "new.mp3" } },
  };
  h.ensureAsset = async () => { throw new Error("Unavailable"); };
  await h.fire("btn-music-connect");
  await h.fire("btn-music-collect");
  assert.match(h.html, /Track saved and added to the timeline/);
  assert.match(h.messages.at(-1), /Preview unavailable/);
  assert.doesNotMatch(h.html, /btn-music-collect|btn-music-send/);
  assert.deepEqual(h.calls.map(call => call.action), ["inspect", "collect"]);
});

async function sent() {
  const h = member();
  await prepare(h);
  assert.match(h.html, /MP3/);
  assert.match(h.html, /already has music/);
  assert.equal(h.timers.size, 0);
  await h.fire("btn-music-send");
  assert.match(h.html, /Waiting to retrieve/);
  assert.equal(h.timers.size, 1);
  return h;
}

test("Sending once starts bounded automatic checks and loads the track without another click", async () => {
  const h = await sent();
  const delays = [];
  h.respond = () => delays.length === 2
    ? { project: { id: "p1", timeline: { bgmPath: "track.mp3" } }, audio: { path: "track.mp3" } }
    : { ...pending, retryable: true };
  h.ensureAsset = async path => (h.preview = path);
  for (let i = 0; i < 2; i++) {
    // The full panel rerenders on asset arrivals, including unrelated assets.
    h.render();
    h.render();
    delays.push([...h.timers.values()][0].ms);
    await h.tick();
  }
  assert.deepEqual(delays, [12_000, 18_000]);
  assert.deepEqual(h.calls.map(call => call.action), ["inspect", "draft", "confirmSend", "collect", "collect"]);
  for (const call of h.calls.slice(3)) assert.deepEqual(call, {
    method: "studio_flow_music", action: "collect", pendingId: "job", projectId: "p1",
  });
  assert.equal(h.preview, "track.mp3");
  assert.equal(h.timers.size, 0);
  assert.match(h.html, /saved and added to the timeline/);
  assert.doesNotMatch(h.html, /btn-music-collect|Waiting to retrieve/);
});

test("Automated checks stop after four misses, a late wake, a mismatched job, cancellation or any download error", async () => {
  for (const outcome of ["miss", "sleep", "mismatch", "cancel", "timeout", "attempted", "terminal", "unknown"]) {
    const h = await sent();
    h.respond = () => {
      if (outcome === "cancel") h.controller.abort();
      if (outcome === "mismatch") return { pending: true, pendingId: "wrong" };
      if (outcome === "timeout") throw new Error("Download timed out");
      if (outcome === "attempted") return { ...pending, retryable: true, downloadAttempted: true };
      if (outcome === "terminal") return { ...pending, retryable: false };
      if (outcome === "unknown") return pending;
      return { ...pending, retryable: true };
    };
    if (outcome === "sleep") h.state.audDraft.flowCheck.deadline = 0;
    for (let i = 0; i < (outcome === "miss" ? 4 : 1); i++) await h.tick();
    assert.equal(h.calls.filter(c => c.action === "collect").length, outcome === "miss" ? 4 : outcome === "sleep" ? 0 : 1);
    assert.equal(h.calls.filter(c => c.action === "confirmSend").length, 1);
    assert.equal(h.timers.size, 0);
    assert.match(h.html, /btn-music-collect/);
    assert.doesNotMatch(h.html, /Waiting to retrieve|btn-music-send/);
    assert.equal(h.state.audDraft.flowPending, "job");
  }
});

test("Manual and automatic collections never run concurrently or restart one another", async () => {
  for (const first of ["manual", "auto"]) {
    const h = await sent();
    const late = [...h.timers.values()][0].fn;
    let resolve;
    h.respond = () => new Promise(done => { resolve = done; });
    const request = first === "manual" ? h.fire("btn-music-collect") : h.tick();
    assert.equal(h.state.busy, true);
    if (first === "manual") await late();
    else await h.fire("btn-music-collect");
    assert.equal(h.calls.filter(c => c.action === "collect").length, 1);
    if (first === "auto") {
      h.state.activeModule = "timeline";
      h.render();
      h.state.activeModule = "audio";
      h.render();
    }
    resolve({ ...pending, retryable: true });
    await request;
    assert.equal(h.timers.size, 0);
    assert.match(h.html, /btn-music-collect/);
  }
});

test("A send acknowledged after the panel closed can only be collected manually on return", async () => {
  const h = member();
  await prepare(h);
  let resolve;
  h.respond = () => new Promise(done => { resolve = done; });
  const request = h.fire("btn-music-send");
  h.state.activeModule = "timeline";
  h.render();
  h.state.activeModule = "audio";
  h.render();
  resolve(pending);
  await request;
  assert.equal(h.timers.size, 0);
  assert.match(h.html, /btn-music-collect/);
  assert.doesNotMatch(h.html, /btn-music-send|Waiting to retrieve/);
  assert.deepEqual(h.calls.map(call => call.action), ["inspect", "draft", "confirmSend"]);
});

test("Navigation, reconnect, opening the site, import and stop-tracking discard even a queued callback", async () => {
  for (const action of ["project", "source", "module", "pagehide", "connect", "open", "import", "forget"]) {
    const h = await sent();
    const late = [...h.timers.values()][0].fn;
    h.respond = args => args.action === "forget" ? { forgotten: true } : { ...page, ...pending };
    if (action === "project") { h.state.project = { id: "p2" }; h.render(); }
    if (action === "source") { h.fire("btn-aud-music"); h.fire("btn-aud-flow"); }
    if (action === "module") {
      h.state.activeModule = "timeline"; h.render();
      h.state.activeModule = "audio"; h.render();
    }
    if (action === "pagehide") h.window.dispatchEvent(new Event("pagehide"));
    if (action === "connect") await h.fire("btn-music-connect");
    if (action === "open" || action === "import") await h.fire(`btn-aud-${action}`);
    if (action === "forget") await h.fire("btn-music-forget");
    await late();
    h.render();
    assert.equal(h.timers.size, 0);
    assert.equal(h.calls.some(c => c.action === "collect"), false);
    assert.doesNotMatch(h.html, /Waiting to retrieve/);
    if (action !== "project" && action !== "forget") assert.match(h.html, /btn-music-collect/);
  }
});

test("Only the same Flow Music profile can reuse a draft after reconnecting", async () => {
  const h = member();
  await prepare(h);
  const formerInput = h.control("inp-music-prompt").input;
  const formerSend = h.control("btn-music-send").click;
  await h.fire("btn-music-connect");
  assert.match(h.html, />\s*solo piano\s*<\/textarea>/);
  assert.doesNotMatch(h.html, /btn-music-send/);
  h.fire("btn-aud-tts");
  h.fire("btn-aud-flow");
  h.respond = () => ({ ...page, profile: "newArtist", connectionId: "second" });
  await h.fire("btn-music-connect");
  assert.match(h.html, /@newArtist/);
  assert.doesNotMatch(h.html, />\s*solo piano\s*<\/textarea>|btn-music-send/);
  formerInput({ target: { value: "stale private draft" } });
  await formerSend({ detail: 1 });
  await h.fire("btn-music-draft");
  assert.equal(h.calls.filter(call => call.action === "draft").length, 1);
  assert.equal(h.calls.some(call => call.action === "confirmSend"), false);
  assert.ok(!h.state.audDraft.flowPrompt);
});

test("A service-owned music job uses no panel timer and only clears for its own saved track", async () => {
  const h = member("zh");
  h.state.runtimeHealth.backgroundMusic = true;
  await prepare(h);
  h.respond = () => ({ ...pending, backgroundUntil: Date.now() + 1_800_000 });
  await h.fire("btn-music-send");
  assert.equal(h.calls.at(-1).background, true);
  assert.equal(h.timers.size, 0);
  assert.match(h.html, /可切换面板/);
  h.state.activeModule = "timeline";
  h.render();
  h.state.project.audioTracks = [{ id:"x", kind:"music", path:"song.mp3", title:"新曲", durationSec:35, musicJobId:"other" }];
  h.state.project.timeline = { bgmPath:"song.mp3" };
  h.state.activeModule = "audio";
  h.render();
  assert.match(h.html, /btn-music-collect/);
  h.state.project.audioTracks[0].musicJobId = "job";
  h.render();
  assert.match(h.html, /已保存并加入时间线/);
  assert.doesNotMatch(h.html, /btn-music-collect/);
  assert.equal(h.calls.length, 3);
});

test("Music reviews one existing song before importing, without creating an approval", async()=>{
  const h=member("zh");
  h.respond=()=>({selectionId:"one",profile:"demo",title:"月下纸舟",durationSec:35});
  await h.fire("btn-music-existing");
  assert.match(h.html,/月下纸舟 · 35s/);
  assert.doesNotMatch(h.html,/btn-music-send/);
  h.respond=()=>({project:{id:"p1",timeline:{bgmPath:"original.mp3"}},audio:{path:"original.mp3"}});
  await h.fire("btn-music-receive");
  assert.deepEqual(h.calls.map(x=>x.action),["reviewExisting","collectExisting"]);
  assert.equal(h.calls[1].selectionId,"one");
  assert.match(h.html,/配乐已保存并加入时间线/);
});

test("Music UI handles multi-take reviewExisting, multi-take collect needsChoice, malformed candidate rejection, and XSS escaping", async () => {
  const h = member("en");
  const takes = [
    { id: 'a" onclick="bad()', title: "<img src=x onerror=alert(1)>", durationSec: 197 },
    { id: "take-2", title: "Obsidian Forest", durationSec: 148 },
  ];
  h.respond = () => ({ selectionId: "sel-multi", profile: "demo", candidates: takes });
  await h.fire("btn-music-existing");
  assert.match(h.html, /data-music-receive-id="/);
  assert.match(h.html, /&lt;img src=x onerror=alert\(1\)>/);
  assert.doesNotMatch(h.html, /<img src=x/);
  assert.match(h.html, /197s/);
  assert.match(h.html, /148s/);

  // Malformed candidates list is rejected
  h.respond = () => ({ selectionId: "sel-bad", profile: "demo", candidates: [{ id: "", title: "Bad", durationSec: -1 }, { id: "x", title: "Ok", durationSec: 10 }] });
  await h.fire("btn-music-existing");
  assert.equal(h.state.audDraft.song, undefined);

  // Multi-take collect with needsChoice clears backgroundUntil and shows picker buttons
  h.state.audDraft.flowPending = "job-1";
  h.state.audDraft.backgroundUntil = Date.now() + 60_000;
  h.render();
  h.respond = () => ({
    pending: true,
    pendingId: "job-1",
    retryable: false,
    needsChoice: true,
    candidates: [
      { id: "take-1", title: "Obsidian Woods", durationSec: 197 },
      { id: "take-2", title: "Obsidian Forest", durationSec: 148 },
    ],
  });
  await h.fire("btn-music-collect");
  assert.equal(h.state.audDraft.backgroundUntil, undefined);
  assert.match(h.html, /data-music-collect-id="take-1"/);
  assert.match(h.html, /data-music-collect-id="take-2"/);
  assert.match(h.html, /Obsidian Woods · 197s/);
  assert.match(h.html, /Obsidian Forest · 148s/);
});

test("A detached track picker cannot consume a newer single-track selection or a refreshed pending list", async () => {
  const h = member("zh");
  const candidates = [{id:"one",title:"One",durationSec:10},{id:"two",title:"Two",durationSec:15}];
  h.respond = () => ({ selectionId:"old", profile:"demo", candidates });
  await h.fire("btn-music-existing");
  const oldReceive = h.control("[data-music-receive-id]").click;
  h.respond = () => ({ selectionId:"new", profile:"demo", title:"Other", durationSec:23 });
  await h.fire("btn-music-existing");
  await oldReceive({detail:1});
  assert.equal(h.calls.length, 2);
  assert.equal(h.state.audDraft.song.selectionId, "new");
  h.respond = () => ({ ...page, ...pending, needsChoice:true, candidates });
  await h.fire("btn-music-connect");
  const oldCollect = h.control("[data-music-collect-id]").click;
  h.respond = () => ({ ...page, ...pending, needsChoice:true, candidates:[...candidates].reverse() });
  await h.fire("btn-music-connect");
  await oldCollect({detail:1});
  assert.equal(h.calls.length, 4);
  await h.fire("[data-music-collect-id]");
  assert.equal(h.calls.at(-1).candidateId, "one");
});

test("An idle revision poll can reveal a background picker without a browser call or stale reactivation", async () => {
  const h = member("en");
  h.state.runtimeHealth.backgroundMusic = true;
  await prepare(h);
  h.respond = () => ({...pending, backgroundUntil:Date.now() + 1_800_000});
  await h.fire("btn-music-send");
  const poll = h.musicPoll();
  assert.equal(poll.pendingId, "job");
  const choice = {pendingId:"job", expiresAt:Date.now() + 120000, candidates:[
    {id:"one",title:"One",durationSec:10},{id:"two",title:"Two",durationSec:15},
  ]};
  assert.equal(poll.apply({...choice, pendingId:"different"}), false);
  assert.equal(poll.apply({...choice, expiresAt:Date.now() - 1}), false);
  h.state.activeModule = "timeline";
  assert.equal(poll.apply(choice), false);
  h.state.activeModule = "audio";
  assert.equal(poll.apply(choice), true);
  h.render();
  assert.match(h.html, /data-music-collect-id="two"/);
  assert.equal(poll.apply(choice), false);
  assert.equal(h.musicPoll(), undefined);
  assert.deepEqual(h.calls.map(c => c.action), ["inspect", "draft", "confirmSend"]);
});
