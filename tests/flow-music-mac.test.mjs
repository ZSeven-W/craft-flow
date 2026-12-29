import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {Script} from "node:vm";
import test from "node:test";
import {createMusicMac, musicSession, musicMacScript} from "../src/engines/flow-music-mac.mjs";

import {origin, url, ref, identity, draft, fixture, songId, conversation} from "./flow-music-fixture.mjs";

const details = {plan:"MEMBER", credits:12345, grantPending:true};
const approved = () => ({...draft, op:"confirmSend", ...details, approvedOnce:true, expiresAt:Date.now() + 60000});
const code = macCode => ({macCode});

function ready() {
  const st = fixture();
  st.state.approved = true;
  st.input.AXValue = draft.prompt;
  st.send.AXEnabled = true;
  return st;
}

test("Mac music adapter can be parsed without running the native bridge", () => {
  new Script(musicMacScript);
  assert.ok(musicMacScript.includes(musicSession.toString()));
  assert.doesNotMatch(musicMacScript, /NSPasteboard|CGEvent|AXConfirm|AXRaise|ScriptBridge|NSAppleScript|cookie|keystroke/i);
  assert.equal(musicMacScript.match(/AXUIElementSetAttributeValue/g).length, 1);
});

test("Inspect scopes the balance to the account menu and reads the selected producer model without sending", async () => {
  const {request, events, input, page, doc} = fixture();
  const result = await request({op:"inspect", prompt:"ignored"});
  assert.deepEqual(result, {...identity, grantPending:true, credits:12345, plan:"MEMBER"});
  assert.equal(input.AXValue, "");
  assert.equal(doc.children, page);
  assert.deepEqual(events, ["Settings menu", "cancel menu", "Producer settings", "Close"]);
});

test("Draft binds a single empty composer and verifies the new text without clicking Send, Done or Grant", async () => {
  const {request, state, events, input, model, link, page, grant, send} = fixture();
  model.name = "Music model, Lyria 3.5";
  link.name = "Profile";
  state.cannotCancel = true;
  page.splice(page.indexOf(grant), 1);
  const result = await request({...draft, model:"Lyria 3.5", prompt:"  青山\n细雨   "});
  assert.deepEqual(result, {...identity, model:"Lyria 3.5", grantPending:false, credits:12345, plan:"MEMBER", drafted:true});
  assert.equal(send.AXEnabled, true);
  assert.equal(input.AXValue, "青山\n细雨");
  assert.deepEqual(events, ["Settings menu", "cancel menu", "Settings menu", "Producer settings", "Close", "draft"]);
  await assert.rejects(request(draft), code("DRAFT"));
  assert.equal(input.AXValue, "青山\n细雨");
  assert.equal(events.filter(s => s === "draft").length, 1);
});

test("Music account menu recognizes both Chinese counters without guessing between balances",async()=>{
  const {request,account,events}=fixture();
  account.children[1].name="12,345 个点数";
  account.children[2].name="12345 個積分";
  assert.equal((await request({op:"inspect"})).credits,12345);
  account.children[2].name="12346 個點數";
  assert.equal((await request({op:"inspect"})).credits,null);
  assert.ok(!events.includes("draft"));
});

test("Unknown balance and ambiguous model are never inferred from prompts or library results", async () => {
  const {request, account, model, events} = fixture();
  account.children[0].name = "avatar AnotherArtist MEMBER";
  account.children[2].name = "12000 credits";
  model.name = "Lyria 4";
  const result = await request({op:"inspect"});
  assert.equal(result.credits, null);
  assert.equal(result.plan, null);
  assert.equal(result.model, null);
  await assert.rejects(request(draft), code("MODEL"));
  assert.ok(!events.includes("draft"));
});

test("An unrecognized page, changed account, stale window, existing draft or overlapping input blocks writes", async () => {
  for (const [expected, change] of [
    ["CONNECT", s => { s.ref.url = s.doc.url = url.replace("www.", "www.lookalike."); }],
    ["CONNECT", s => { s.ref.url = s.doc.url = origin + "library/my-songs"; }],
    ["CONNECT", s => { s.ref.url = s.doc.url = origin + "session"; }],
    ["CHANGED", s => { s.ref.pid += 1; }],
    ["CHANGED", s => { s.ref.doc = "another"; }],
    ["CHANGED", s => { s.ref.window = "another"; }],
    ["CHANGED", s => { s.link.url = origin+"AnotherArtist"; }],
    ["PROFILE", s => { s.link.url = origin+"Artist77?x"; }],
    ["PROFILE", s => { s.page.push(s.link); }],
    ["MODEL", s => { s.model.name = "Music model, Lyria 3.5"; }],
    ["DRAFT", s => { s.input.AXValue = "already typed"; }],
    ["DRAFT", s => { s.input.AXValue = " "; }],
    ["DRAFT", s => { s.send.AXEnabled = true; }],
    ["INPUT", s => { s.page.push(s.input); }],
    ["INPUT", s => { s.page.push(s.send); }],
    ["MENU", s => { s.page.push(s.dialog); }],
    ["CHANGED", s => { s.onPress = () => { s.ref.doc = "other"; }; }],
    ["CHANGED", s => { s.onPress = e => { if (e.name === "Close") s.link.url = origin+"Other"; }; }],
    ["DRAFT", s => { s.onPress = e => { if (e.name === "Close") s.input.AXValue = "typing"; }; }],
  ]) {
    const {request, state, events} = fixture();
    change(state);
    await assert.rejects(request(draft), code(expected));
    assert.ok(!events.includes("draft"), expected);
  }
});

test("A draft that cannot be verified is never submitted, cleared or rewritten", async () => {
  for (const onWrite of [s => { s.send.AXEnabled = false; }, s => { s.input.AXValue = "user edited"; }]) {
    const {request, state, events} = fixture();
    state.onWrite = () => onWrite(state);
    await assert.rejects(request(draft), code("INPUT"));
    assert.equal(events.filter(e => e === "draft").length, 1);
    assert.equal(events.at(-1), "draft");
  }
});

test("Unsupported actions, malformed drafts, non-Mac hosts and cancellation fail before dispatch", async () => {
  let calls = 0;
  const execute = () => { calls++; };
  const request = createMusicMac({platform:"darwin", execute});
  for (const args of [
    {op:"submit"}, {op:"send"}, {op:"draft"}, {...draft, profile:"a/b"},
    {...draft, model:"Lyria 5"}, {...draft, prompt:"  "}, {...draft, prompt:"x".repeat(4001)},
    {...draft, ref:{...ref, url:url+"?q=1"}}, {...draft, ref:{...ref, url:"http://www.flowmusic.app/"}},
  ]) await assert.rejects(request(args));
  await assert.rejects(createMusicMac({platform:"win32", execute})(draft), code("PLATFORM"));
  await assert.rejects(request(draft, AbortSignal.abort()), {name:"AbortError"});
  assert.equal(calls, 0);
});

test("Overlapping or mismatched helper responses cannot authorize another write or expose unrelated data", async () => {
  let release;
  const request = createMusicMac({platform:"darwin", execute:q => new Promise(resolve => {
    assert.deepEqual(q, {op:"inspect"});
    release = resolve;
  })});
  const pending = request({op:"inspect", prompt:"unused"});
  await assert.rejects(request(draft), code("BUSY"));
  release({...identity, unrelated:"private", credits:-1, plan:"unknown", drafted:true});
  assert.deepEqual(await pending, {...identity, credits:null, plan:null, grantPending:false});
  const incomplete = createMusicMac({platform:"darwin", execute:() => identity});
  await assert.rejects(incomplete(draft), code("INPUT"));
  const mismatch = createMusicMac({platform:"darwin", execute:() => ({...identity, drafted:true, profile:"Other"})});
  await assert.rejects(mismatch(draft), code("CHANGED"));
});

test("Only confirmSend presses Send once, without changing the approved text or waiting for audio", async () => {
  const {request, events, state, input} = fixture();
  const result = await request({...draft, ...details, approvedOnce:true});
  assert.equal(result.drafted, true);
  assert.equal(events.at(-1), "draft");
  state.approved = true;
  events.length = 0;
  assert.deepEqual(await request(approved()), {...identity, ...details, sent:true});
  assert.equal(input.AXValue, draft.prompt);
  assert.deepEqual(events, ["Producer settings", "Close", "Settings menu", "cancel menu", "Send message"]);
  const other = ready();
  other.page.splice(other.page.indexOf(other.grant), 1);
  other.composer.children.splice(other.composer.children.indexOf(other.voice), 1);
  assert.equal((await other.request({...approved(), grantPending:false})).sent, true);
});

test("Missing, expired or inconsistent consent never reaches the accessibility bridge", async () => {
  let calls = 0;
  const request = createMusicMac({platform:"darwin", execute:() => { calls++; }});
  for (const change of [
    {op:"send"}, {op:"submit"}, {approvedOnce:1}, {approvedOnce:false}, {approvedOnce:undefined},
    {expiresAt:Date.now()}, {expiresAt:String(Date.now()+10000)}, {expiresAt:undefined}, {expiresAt:Infinity},
    {prompt:" "}, {prompt:" " + draft.prompt}, {prompt:draft.prompt + " "}, {prompt:"a\x00b"},
    {plan:null}, {plan:"UNKNOWN"}, {grantPending:undefined}, {grantPending:0},
    {credits:0}, {credits:null}, {credits:"12345"}, {credits:3.5}, {credits:NaN},
    {model:null}, {profile:""}, {ref:{...ref, url:url + "#redirect"}},
  ]) await assert.rejects(request({...approved(), ...change}), {beforeSend:true});
  await assert.rejects(request(approved(), AbortSignal.abort()), {name:"AbortError", beforeSend:true});
  assert.equal(calls, 0);
});

test("Account, balance, model, consent, composer or session drift prevents a click", async () => {
  for (const [expected, change] of [
    ["CHANGED", s => { s.ref.doc = "other"; }],
    ["CHANGED", s => { s.ref.url = s.doc.url = url.replace("1234", "abcd"); }],
    ["CHANGED", s => { s.link.url = origin + "Other"; }],
    ["CHANGED", s => { s.grant.name = "Something else"; }],
    ["CHANGED", s => { s.page.push(s.grant); }],
    ["CHANGED", s => { s.account.children[0].name = "avatar Other MEMBER"; }],
    ["CHANGED", s => { s.account.children[0].name = "avatar Artist77 FREE"; }],
    ["CHANGED", s => { s.account.children.push(s.make("AXLink", "avatar Other MEMBER")); }],
    ["MODEL", s => { s.model.name = "Music model, Lyria 3.5"; }],
    ["MODEL", s => { s.dialog.children.push(s.model); }],
    ["BALANCE", s => { s.account.children.length = 1; }],
    ["BALANCE", s => { s.account.children[1].name = s.account.children[2].name = "12344 credits"; }],
    ["BALANCE", s => { s.account.children[1].name = "12,344 credits"; }],
    ["BALANCE", s => { s.account.children.push(s.make("AXLink", "12345 credits")); }],
    ["BALANCE", s => { s.account.children[1].name = s.account.children[2].name = "0 credits"; }],
    ["INPUT", s => { s.input.AXValue += " "; }],
    ["INPUT", s => { s.input.AXValue = ""; }],
    ["INPUT", s => { s.input.AXEnabled = false; }],
    ["INPUT", s => { s.send.AXEnabled = false; }],
    ["INPUT", s => { s.page.push(s.send); }],
    ["INPUT", s => { s.page.push(s.make("AXPopUpButton", "Send message")); }],
    ["INPUT", s => { s.page.push(s.input); }],
    ["INPUT", s => { s.onCancel = () => { s.input.AXValue += "!"; }; }],
    ["CHANGED", s => { s.onCancel = () => { s.link.url = origin + "Other"; }; }],
    ["CHANGED", s => { s.onCancel = () => { s.ref.window = "other"; }; }],
    ["CHANGED", s => { s.onCancel = () => { s.page.splice(0, 1); }; }],
    ["CHANGED", s => { s.onCancel = () => { s.composer.children[3] = s.make("AXButton", "Send message"); }; }],
  ]) {
    const {request, state, events} = ready();
    change(state);
    await assert.rejects(request(approved()), {...code(expected), beforeSend:true});
    assert.ok(!events.includes("Send message") && !events.includes("draft"), expected);
  }
});

test("Attachments, extra controls, busy pages and competing modals prevent a click", async () => {
  for (const [expected, change] of [
    ["ATTACHMENT", s => { s.composer.children.push(s.make("AXImage", "preview")); }],
    ["ATTACHMENT", s => { s.shell.children.unshift(s.make("AXGroup", "Uploads")); }],
    ["ATTACHMENT", s => { s.composer.children.push(s.make("AXButton", "Edit")); }],
    ["ATTACHMENT", s => { s.page.push(s.make("AXButton", "Remove attachment")); }],
    ["ATTACHMENT", s => { s.input.children.push(s.make("AXImage", "preview")); }],
    ["ATTACHMENT", s => { s.add.AXExpanded = true; }],
    ["ATTACHMENT", s => { delete s.add.AXExpanded; }],
    ["ATTACHMENT", s => { s.page.push(s.composer.children.pop()); }],
    ["PENDING", s => { s.page.push(s.make("AXButton", "Stop generating")); }],
    ["PENDING", s => { s.composer.AXElementBusy = true; }],
    ["PENDING", s => { s.doc.AXBusy = true; }],
    ["PENDING", s => { s.onCancel = () => s.page.push(s.make("AXProgressIndicator", "")); }],
    ["MENU", s => { s.page.push(s.make("AXSheet", "Review")); }],
    ["MENU", s => { s.page.push(s.make("AXGroup", "confirm", {AXModal:true})); }],
    ["MENU", s => { s.onCancel = () => s.page.push(s.dialog); }],
  ]) {
    const {request, state, events} = ready();
    change(state);
    await assert.rejects(request(approved()), {...code(expected), beforeSend:true});
    assert.ok(!events.includes("Send message") && !events.includes("draft"), expected);
  }
});

test("Consent is checked again at the point of action", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const {state, request, events} = ready();
  const ticket = approved();
  state.onCancel = () => { now = ticket.expiresAt; };
  await assert.rejects(request(ticket), code("EXPIRED"));
  assert.equal(events.at(-1), "cancel menu");
});

test("An ambiguous native action, lost or inconsistent reply, or cancellation after dispatch is uncertain and never retried", async () => {
  const uncertain = {macCode:"UNCERTAIN", uncertain:true, message:/避免重复扣点/};
  for (const onSend of [() => false, () => { throw new Error("lost"); }]) {
    const {state, request, events} = ready();
    state.onSend = onSend;
    await assert.rejects(request(approved()), err => {
      assert.equal(err.beforeSend, undefined);
      assert.equal(err.macCode, "UNCERTAIN");
      assert.equal(err.uncertain, true);
      assert.match(err.message, uncertain.message);
      return true;
    });
    assert.equal(events.filter(x => x === "Send message").length, 1);
    assert.equal(events.at(-1), "Send message");
  }
  const controller = new AbortController();
  const response = {...identity, ...details, sent:true};
  for (const reply of [
    () => undefined, () => { throw new Error("transport timeout"); },
    () => ({...response, sent:false}), () => ({...response, profile:"Other"}),
    () => ({...response, credits:1}), () => ({error:"PAGE"}), () => ({error:"UNCERTAIN"}),
    () => { controller.abort(); return response; },
  ]) {
    let calls = 0;
    const request = createMusicMac({platform:"darwin", execute:() => { calls++; return reply(); }});
    await assert.rejects(request(approved(), controller.signal), uncertain);
    assert.equal(calls, 1);
  }
  const blocked = createMusicMac({platform:"darwin", execute:() => ({error:"CHANGED", preflight:true})});
  await assert.rejects(blocked(approved()), {...code("CHANGED"), beforeSend:true});
});

const candidate = {id:songId, title:"Paper Boat", durationSec:53};
const digest = value => createHash("sha256").update(value, "utf8").digest("hex");
const find = {...identity, op:"find", promptHash:digest(draft.prompt)};
const download = {...find, op:"download", candidate};

test("A prompt hash recovers only the last unique message's song across restarts without returning the prompt", async () => {
  const prompt = "纸船 🎵\n弦乐与木管";
  const {events, execute, thread, user, play} = conversation(prompt);
  thread.children.unshift(user("A different tune"));
  const fresh = createMusicMac({platform:"darwin", execute});
  assert.deepEqual(await fresh({...find, promptHash:digest(prompt)}), {candidate});
  play.name = "Pause Paper Boat";
  assert.deepEqual(await fresh({...find, promptHash:digest(prompt)}), {candidate});
  assert.deepEqual(await fresh({...find, promptHash:digest(prompt + " ")}), {candidate:null});
  assert.deepEqual(await fresh({...find, promptHash:digest("A different tune")}), {candidate:null});
  assert.deepEqual(events, []);
});

test("A card can expose a visible link value and have its own immediately adjacent reaction controls", async () => {
  const s = conversation();
  s.card.name = s.card.AXDOMIdentifier;
  delete s.card.AXDOMIdentifier;
  s.linkSong.AXValue = s.linkSong.url;
  delete s.linkSong.url;
  s.reply.children[1] = s.group(s.card, s.card.children.pop());
  assert.deepEqual(await s.request(find), {candidate});
  s.reply.children[1].children.push(s.button("React"));
  assert.deepEqual(await s.request(find), {candidate:null});
});

test("The library and older, duplicate, malformed or ambiguous turns cannot supply a result", async () => {
  for (const change of [
    s => { s.thread.children.unshift(s.user(draft.prompt)); },
    s => { s.thread.children.push(s.user("Another request")); },
    s => { s.thread.children.pop(); },
    s => { s.thread.children.push(structuredClone(s.reply)); },
    s => { s.message.children.unshift(s.text("Unrecognized")); },
    s => { s.message.children[1].children.pop(); },
    s => { s.footer.AXValue = "Unknown"; },
    s => { s.page.splice(s.page.indexOf(s.thread), 1); },
    s => { s.reply.children.splice(1, 1); },
    s => { s.card.AXDOMIdentifier = "song-" + ref.doc; },
    s => { s.linkSong.url += "?external=1"; },
    s => { s.linkSong.url = s.linkSong.url.replace("www.", "not."); },
    s => { s.linkSong.name = "Another title"; },
    s => { s.duration.AXValue = "0:72 • Piano"; },
    s => { s.duration.AXValue = "0:00 • Piano"; },
    s => { s.play.children.push(s.text("0:34 • Duplicate")); },
    s => { s.trigger.name = "More options for Another tune"; },
    s => { s.card.children.push(s.button("Reply to message")); },
    s => { s.card.children.pop(); },
  ]) {
    const st = conversation();
    change(st);
    assert.deepEqual(await st.request(find), {candidate:null}, String(change));
    await assert.rejects(st.request(download), code("RESULT"));
    assert.deepEqual(st.events, []);
  }
});

test("Draft and confirmSend never reuse an existing Copy message prompt, including drift before the click", async () => {
  const st = conversation();
  st.emptyWithRepeat();
  await assert.rejects(st.request(draft), {...code("DUPLICATE"), beforeSend:true});
  assert.deepEqual(st.events, []);
  assert.equal(st.input.AXValue, "");
  const other = conversation("First prompt");
  other.emptyWithRepeat();
  await other.request({op:"inspect"});
  assert.equal((await other.request(draft)).drafted, true);
  assert.equal(other.input.AXValue, draft.prompt);
  assert.equal(other.events.at(-1), "draft");
  other.state.onCancel = () => other.thread.children.push(other.user(draft.prompt));
  await assert.rejects(other.request(approved()), {...code("DUPLICATE"), beforeSend:true});
  assert.ok(!other.events.includes(other.repeat.name) && !other.events.includes("Send message"));
  const sticky = conversation("Different prompt");
  sticky.emptyWithRepeat();
  sticky.state.onWrite = () => {};
  await assert.rejects(sticky.request(draft), code("INPUT"));
  assert.equal(sticky.events.at(-1), "draft");
});

test("MP3 download revalidates the hash and the exact message card, then follows only its nested menu", async () => {
  const st = conversation();
  const {root, mp3, expand} = st.prepareMenu();
  mp3.name = expand.name = "";
  const operations = [];
  st.state.onExecute = q => operations.push(q.op);
  assert.deepEqual(await st.request(download), {downloaded:true});
  assert.deepEqual(operations, ["find", "download"]);
  assert.deepEqual(st.events, ["More options for Paper Boat", "Expand Download", "MP3"]);
  assert.deepEqual(st.doc.children, [root]);
});

test("Changed account, hash, prompt, song, or tab stops download before opening a menu", async () => {
  for (const change of [
    q => { q.promptHash = digest(draft.prompt + "x"); },
    q => { q.promptHash = null; },
    q => { q.candidate = {...candidate, title:"Another"}; },
    q => { q.candidate = {...candidate, durationSec:54}; },
    q => { q.candidate = {...candidate, title:"../Paper Boat"}; },
    q => { q.candidate = {...candidate, id:songId.replace("bd3b", "0000")}; },
    q => { q.profile = "Different"; },
    q => { q.ref = {...ref, doc:"other"}; },
    (_, s) => { s.state.onExecute = q => { if (q.op === "download") s.message.children[0].AXValue += "!"; }; },
    (_, s) => { s.state.onExecute = q => { if (q.op === "download") s.link.url = origin + "Different"; }; },
    (_, s) => { s.state.onExecute = q => { if (q.op === "download") s.thread.children.push(s.user("new")); }; },
    (_, s) => { s.state.onExecute = q => { if (q.op === "download") s.duration.AXValue = "0:52 • Piano"; }; },
  ]) {
    const st = conversation();
    st.prepareMenu();
    const q = {...download};
    change(q, st);
    await assert.rejects(st.request(q));
    assert.deepEqual(st.events, []);
  }
});

test("Foreign, changed, disabled or ambiguous MP3 menus can never click an action", async () => {
  for (const change of [
    s => { s.root.name += "!"; },
    s => { s.mp3.AXEnabled = false; },
    s => { s.mp3.children[0].AXValue = "WAV"; },
    s => { s.expand.AXExpanded = true; },
    s => { s.submenu.name = "Other"; },
    s => { s.submenu.children.push(structuredClone(s.mp3)); },
    s => { s.submenu.children.pop(); },
    s => { s.state.onOpen = () => s.doc.children.push(s.dialog); },
    s => { s.state.onExpand = () => { s.ref.window = "changed"; }; },
    s => { s.state.onExpand = () => { s.doc.children = [{...s.root, key:"unrelated"}]; }; },
    s => { s.state.onExpand = () => { s.root.children[2] = {...s.expand, key:"other"}; }; },
  ]) {
    const st = conversation();
    change({...st, ...st.prepareMenu()});
    await assert.rejects(st.request(download));
    assert.ok(st.events.every(e => ["More options for Paper Boat", "Expand Download"].includes(e)));
  }
  for (const onMP3 of [() => false, () => { throw Error("lost"); }]) {
    const st = conversation();
    st.prepareMenu();
    st.state.onMP3 = onMP3;
    await assert.rejects(st.request(download), code("DOWNLOAD"));
    assert.deepEqual(st.events, ["More options for Paper Boat", "Expand Download", "MP3"]);
  }
});

test("Locating an in-progress song leaves settings and the composer alone", async () => {
  const s = conversation();
  s.send.name = "Stop generating";
  assert.deepEqual(await s.request({op:"locate"}), {ref, profile:identity.profile});
  assert.deepEqual(s.events, []);
});

test("Only arm the receiver after choosing the song, immediately before the MP3 action", async () => {
  for (const outcome of ["ok", "cannot-watch", "changed"]) {
    const s = conversation();
    s.prepareMenu();
    s.state.arm = () => {
      s.events.push("arm");
      if (outcome === "changed") s.ref.window = "different";
      return outcome !== "cannot-watch";
    };
    if (outcome === "ok") {
      await s.request(download);
      assert.deepEqual(s.events.slice(-3), ["Expand Download", "arm", "MP3"]);
    } else {
      await assert.rejects(s.request(download));
      assert.deepEqual(s.events.slice(-2), ["Expand Download", "arm"]);
    }
  }
});

test("Music lookup accepts complete punctuated titles and rejects extensions or clipped titles",async()=>{
  for(const title of ["清晨的纸船。","清晨，纸船","Morning, boat.","《月下纸舟》","Song.mp3","Song…","Song..."]){
    const request=createMusicMac({platform:"darwin",execute:()=>({...identity,prompt:draft.prompt,candidate:{title,id:songId,durationSec:53}})});
    const result=await request({...identity,op:"find",promptHash:digest(draft.prompt)});
    assert.equal(result.candidate?.title,title.startsWith("Song")?undefined:title);
  }
});

test("A detached Chrome input can remount inside a single-field wrapper, never alongside a preview",async()=>{
  for (const extra of [false,true]) {
    const st=ready();
    const wrap=input=>st.make("AXGroup","",{children:[input]});
    st.composer.children[0]=wrap(st.input);
    st.state.onCancel=()=>{
      const field=wrap({...st.input,key:"remount"});
      st.input.AXRole=null;
      if(extra)field.children.push(st.make("AXImage","preview"));
      st.composer.children[0]=field;
    };
    if(extra)await assert.rejects(st.request(approved()),code("ATTACHMENT"));
    else assert.equal((await st.request(approved())).sent,true);
    assert.equal(st.events.includes("Send message"),!extra);
  }
});

test("Flow Music session URLs accept exact ?t=true while rejecting other queries and uppercase variants", async () => {
  for (const suffix of ["?t=true", "/?t=true"]) {
    const st = ready();
    const tagged = url + suffix;
    st.state.ref.url = st.doc.url = tagged;
    const inspected = await st.request({op:"inspect"});
    assert.equal(inspected.ref.url, tagged);
    assert.equal((await st.request({...approved(), ref:{...ref, url:tagged}})).sent, true);
  }
  let calls = 0;
  const boundRequest = createMusicMac({platform:"darwin", execute:() => { calls++; }});
  for (const bad of ["?t=false", "?t=true&x=1", "?T=TRUE", "?q=1"]) {
    const st = fixture();
    st.state.ref.url = st.doc.url = url + bad;
    await assert.rejects(st.request({op:"inspect"}), code("CONNECT"));
    await assert.rejects(boundRequest({...draft, ref:{...ref, url:url + bad}}), {...code("CHANGED"), beforeSend:true});
  }
  assert.equal(calls, 0);
});

test("A detached Send button can remount with a detached wrapped input on draft and confirmSend, never while live or alone", async () => {
  for (const mode of ["both-detached", "live-send", "send-only"]) {
    const st = ready();
    const wrap = input => st.make("AXGroup", "", {children:[input]});
    st.composer.children[0] = wrap(st.input);
    st.state.onCancel = () => {
      if (mode !== "send-only") {
        const nextInput = {...st.input, key:"remount-input"};
        st.input.AXRole = null;
        st.composer.children[0] = wrap(nextInput);
        st.state.input = nextInput;
      }
      const nextSend = {...st.send, key:"remount-send"};
      if (mode !== "live-send") st.send.AXRole = null;
      st.composer.children[3] = nextSend;
      st.state.send = nextSend;
    };
    if (mode === "both-detached") {
      assert.equal((await st.request(approved())).sent, true);
      assert.equal(st.events.filter(e => e === "Send message").length, 1);
    } else {
      await assert.rejects(st.request(approved()), {...code("CHANGED"), beforeSend:true});
      assert.ok(!st.events.includes("Send message"), mode);
    }
  }
  const ds = fixture();
  const wrap = input => ds.make("AXGroup", "", {children:[input]});
  ds.composer.children[0] = wrap(ds.input);
  ds.state.onPress = e => {
    if (e.name !== "Close") return;
    const nextInput = {...ds.input, key:"remount-draft-input"};
    ds.input.AXRole = null;
    ds.composer.children[0] = wrap(nextInput);
    ds.state.input = nextInput;
    const nextSend = {...ds.send, key:"remount-draft-send"};
    ds.send.AXRole = null;
    ds.composer.children[3] = nextSend;
    ds.state.send = nextSend;
  };
  assert.equal((await ds.request(draft)).drafted, true);
  assert.equal(ds.state.input.AXValue, draft.prompt);
});

test("Multi-take clip-list reply returns distinct candidates, downloads exact requested take with M4A/MP3/WAV/As stems menu, and rejects duplicates", async () => {
  const st = conversation();
  const {make, state, events, doc, reply, group, text, button} = st;
  const secondId = "c0a80101-1234-4321-8765-001122334455";
  const buildCard = (id, title, durationLabel) => {
    const link = make("AXLink", title, {url:origin + "song/" + id});
    const duration = text(durationLabel);
    const trigger = make("AXPopUpButton", "More options for " + title, {AXExpanded:false});
    const play = button("Play " + title);
    play.children = [group(make("AXCheckBox", "Pause " + title), link, duration,
      button("Remix " + title), make("AXCheckBox", "Like " + title), trigger)];
    const card = group(play);
    card.AXDOMIdentifier = "song-" + id;
    return {card, link, duration, trigger, play};
  };
  const take1 = buildCard(songId, "Obsidian Woods", "3:17 • Dark ambient");
  const take2 = buildCard(secondId, "Obsidian Forest", "2:28 • Dark ambient");
  const clipList = group(take1.card, take2.card);
  reply.children[1] = clipList;

  const expected1 = {id:songId, title:"Obsidian Woods", durationSec:197};
  const expected2 = {id:secondId, title:"Obsidian Forest", durationSec:148};

  // find returns candidates array (never silently guesses)
  assert.deepEqual(await st.request(find), {candidate:null, candidates:[expected1, expected2]});
  // reviewExisting returns candidates array + promptHash
  const reviewed = await st.request({...identity, op:"reviewExisting"});
  assert.deepEqual(reviewed, {candidate:null, candidates:[expected1, expected2], promptHash:digest(draft.prompt)});

  // Duplicate ID must fail closed
  const dupIdTake = buildCard(songId, "Duplicate ID Song", "1:10 • Ambient");
  clipList.children[1] = dupIdTake.card;
  assert.deepEqual(await st.request(find), {candidate:null});

  // Duplicate ID differing only in case must fail closed
  const dupUpperTake = buildCard(songId.toUpperCase(), "Case Dup Song", "1:10 • Ambient");
  clipList.children[1] = dupUpperTake.card;
  assert.deepEqual(await st.request(find), {candidate:null});

  // Duplicate title must fail closed
  const dupTitleTake = buildCard(secondId, "Obsidian Woods", "1:10 • Ambient");
  clipList.children[1] = dupTitleTake.card;
  assert.deepEqual(await st.request(find), {candidate:null});

  // > 4 cards must fail closed
  clipList.children = [
    take1.card, take2.card,
    buildCard("11111111-1111-1111-1111-111111111111", "Take Three", "1:01 • Ambient").card,
    buildCard("22222222-2222-2222-2222-222222222222", "Take Four", "1:02 • Ambient").card,
    buildCard("33333333-3333-3333-3333-333333333333", "Take Five", "1:03 • Ambient").card,
  ];
  assert.deepEqual(await st.request(find), {candidate:null});

  // Restore valid 2-take reply and download the exact second take via Radix submenu (M4A/MP3/WAV/As stems)
  clipList.children = [take1.card, take2.card];
  const item = label => make("AXMenuItem", label, {children:[text(label)]});
  const expand = item("Download");
  expand.AXExpanded = false;
  const m4a = item("M4A");
  const mp3 = item("MP3");
  const wav = item("WAV");
  const stems = item("As stems");
  const submenu = make("AXMenu", "Download", {children:[m4a, mp3, wav, stems]});
  const root = make("AXMenu", take2.trigger.name, {children:[item("Share"), item("Remix"), expand]});
  state.pressTrack = e => {
    events.push(e.name || e.children[0]?.AXValue);
    if (e === take2.trigger) { doc.children = [root]; return true; }
    if (e === mp3) return true;
    assert.fail("Pressed unexpected control: " + (e.name || e.children[0]?.AXValue));
  };
  state.expand = e => {
    assert.equal(e, expand);
    events.push("Expand Download");
    expand.AXExpanded = true;
    root.children.push(submenu);
    return true;
  };
  assert.deepEqual(await st.request({...find, op:"download", candidate:expected2}), {downloaded:true});
  assert.deepEqual(events, ["More options for Obsidian Forest", "Expand Download", "MP3"]);
});
