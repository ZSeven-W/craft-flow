import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {createFlowMusic} from "../src/engines/flow-music.mjs";

const projectId = "project-a";
const prompt = "清晨，轻柔的钢琴与木吉他。";
const sha = s => createHash("sha256").update(s).digest("hex");
const frame = Buffer.alloc(417);
frame.set([0xff, 0xfb, 0x90, 0]); // 128 kbps MPEG-1 Layer III, 44.1 kHz
const mp3 = Buffer.concat(Array(40).fill(frame));

// Only the controller, its file lock, journal and audio validation are real.
// Each simulated service restart shares the private journal, not the UI approvals.
function fixture(t,preflight) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cf-music-service-"));
  t.after(() => fs.rmSync(directory, {recursive:true, force:true}));
  const journal = path.join(directory, "flow-music-" + sha(projectId) + ".json");
  const events = [], confirmations = [], saved = [];
  const page = {
    ref:{pid:321, window:"win", doc:"doc", url:"https://www.flowmusic.app/session/12345678-1234-1234-1234-123456789abc"},
    profile:"TestComposer", credits:1234, plan:"MEMBER", model:"Lyria 4", grantPending:true,
  };
  const f = {
    directory, journal, events, page, confirmations, saved, time:1800000000000,
    candidate:{title:"Morning", id:"track-1", durationSec:1},
    bytes:mp3, send:() => ({sent:true}),
  };
  const make = () => createFlowMusic({
    directory, preflight, now:() => f.time,
    verifyProject(id) {
      if (![projectId, "project-b"].includes(id) || f.deleted) throw new Error("missing project");
    },
    async mac(q) {
      events.push(q.op);
      if (q.op === "locate") return structuredClone(page);
      if (q.op === "confirmSend") {
        confirmations.push(q);
        return f.send(q);
      }
      assert.ok(["inspect", "draft"].includes(q.op));
      return {...structuredClone(page), ...(q.op === "draft" ? {drafted:true} : {})};
    },
    results:{
      async find(current, job) {
        events.push("find");
        assert.equal(current.profile, page.profile);
        assert.equal(job.promptHash, sha(prompt));
        return f.candidate;
      },
      async download(current, job, song, signal, arm) {
        arm();
        events.push("download");
        assert.deepEqual(song, f.candidate);
        assert.equal(current.ref.url, page.ref.url);
        assert.equal(job.id, f.pendingId);
        fs.writeFileSync(f.output, f.bytes, {flag:"wx"});
        f.onDownload?.();
      }
    },
    watch(title, output, options) {
      events.push("watch");
      assert.equal(title, f.candidate.title);
      assert.equal(options.format, "mp3");
      f.output = output;
      return {result:Promise.resolve(), cancel:() => events.push("cancel")};
    },
    save(id, result, title, jobId) {
      events.push("save");
      saved.push({id, result, title, jobId});
      return {audio:{title}, project:{id}};
    }
  });
  f.restart = () => { f.service = make(); };
  f.restart();
  f.call = (action, args = {}, signal) => f.service({action, projectId, ...args}, signal);
  f.draft = async () => {
    const {connectionId} = await f.call("inspect");
    return f.call("draft", {connectionId, prompt});
  };
  f.prepare = async () => {
    const {approvalId} = await f.draft();
    assert.ok(approvalId);
    return {approvalId, prompt, acceptUnpriced:true};
  };
  f.submit = async () => {
    const r = await f.call("confirmSend", await f.prepare());
    assert.equal(r.pending, true);
    assert.ok(r.pendingId);
    f.pendingId = r.pendingId;
    return {pendingId:r.pendingId};
  };
  return f;
}

test("Music rejects unknown projects, foreign or expired connection IDs and stale pages", async t => {
  const f = fixture(t);
  await assert.rejects(f.call("inspect", {projectId:"../out"}), /工程/);
  await assert.rejects(f.call("inspect", {projectId:"missing"}), /missing project/);
  assert.deepEqual(f.events, []);
  const session = await f.call("inspect");
  assert.equal(session.ref, undefined);
  const draft = {connectionId:session.connectionId, prompt};
  await assert.rejects(f.call("draft", {...draft, projectId:"project-b"}), /失效/);
  await assert.rejects(f.call("draft", {...draft, connectionId:"guessed"}), /失效/);
  f.time += 15 * 60_000;
  await assert.rejects(f.call("draft", draft), /失效/);
  assert.deepEqual(f.events, ["inspect"]);
  for (const [field, key] of [[f.page, "profile"], [f.page, "model"], [f.page.ref, "url"],
    [f.page.ref, "doc"], [f.page.ref, "window"], [f.page.ref, "pid"]]) {
    const {connectionId} = await f.call("inspect");
    const original = field[key];
    field[key] = "changed";
    await assert.rejects(f.call("draft", {connectionId, prompt}), /失效/);
    field[key] = original;
  }
  assert.deepEqual(f.confirmations, []);
});

test("Music cannot authorize an unpriced send with invalid credit or missing plan evidence", async t => {
  for (const patch of [{credits:null}, {credits:0}, {credits:-1}, {credits:3.5}, {plan:null}]) {
    const f = fixture(t);
    Object.assign(f.page, patch);
    const result = await f.draft();
    assert.equal(result.approvalId, undefined, JSON.stringify(patch));
    assert.equal(result.expiresAt, undefined);
    await assert.rejects(f.call("confirmSend", {prompt, acceptUnpriced:true, approvalId:"fake"}), /失效/);
    assert.deepEqual(f.confirmations, []);
  }
});

test("Music tickets bind the approved project, prompt, explicit consent and two-minute deadline", async t => {
  const f = fixture(t);
  for (const patch of [{projectId:"project-b"}, {prompt:"different"}, {approvalId:"other"},
    {acceptUnpriced:undefined}, {acceptUnpriced:false}, {acceptUnpriced:"yes"}]) {
    const args = await f.prepare();
    await assert.rejects(f.call("confirmSend", {...args, ...patch}), /失效/);
    await assert.rejects(f.call("confirmSend", args), /失效/);
  }
  const expired = await f.prepare();
  f.time += 120_000;
  await assert.rejects(f.call("confirmSend", expired), /失效/);
  const replaced = await f.prepare();
  await f.call("inspect");
  await assert.rejects(f.call("confirmSend", replaced), /失效/);
  const lost = await f.prepare();
  f.restart();
  await assert.rejects(f.call("confirmSend", lost), /失效/);
  assert.deepEqual(f.confirmations, []);
  assert.equal(fs.existsSync(f.journal), false);
});

test("Music writes a private receipt before sending and consumes one approval even across overlapping calls", async t => {
  const f = fixture(t);
  const args = await f.prepare();
  let finish, receipt;
  f.send = () => {
    receipt = JSON.parse(fs.readFileSync(f.journal, "utf8"));
    return new Promise(resolve => { finish = resolve; });
  };
  const first = f.call("confirmSend", {...args, credits:999, profile:"other", ref:{}, expiresAt:0});
  await assert.rejects(f.call("confirmSend", args), {code:"PACK_LOCKED"});
  finish({sent:true});
  const {pendingId} = await first;
  assert.equal(f.confirmations.length, 1);
  const sent = f.confirmations[0];
  assert.equal(sent.approvedOnce, true);
  assert.equal(sent.expiresAt, f.time + 120_000);
  assert.equal(sent.profile, f.page.profile);
  assert.equal(sent.credits, f.page.credits);
  assert.deepEqual(sent.ref, f.page.ref);
  assert.deepEqual(receipt, {id:pendingId, createdAt:f.time, promptHash:sha(prompt),
    session:sha(JSON.stringify([f.page.profile, f.page.ref.url]))});
  if (process.platform !== "win32") assert.equal(fs.statSync(f.journal).mode & 0o077, 0);
  await assert.rejects(f.call("confirmSend", args), /重复/);
  f.restart();
  assert.equal((await f.call("inspect")).pendingId, pendingId);
  await assert.rejects(f.draft(), /重复/);
  assert.equal(f.confirmations.length, 1);
});

test("Music only clears a rejected send when the adapter proves it did not click", async t => {
  const f = fixture(t);
  const args = await f.prepare();
  f.send = () => { throw Object.assign(new Error("changed account"), {beforeSend:true}); };
  await assert.rejects(f.call("confirmSend", args), /changed account/);
  assert.equal(fs.existsSync(f.journal), false);
  await assert.rejects(f.call("confirmSend", args), /失效/);
  assert.equal(f.confirmations.length, 1);
  assert.ok((await f.draft()).approvalId);
});

test("Music retains ambiguous sends on restart and forgetting never submits or cancels a remote request", async t => {
  for (const send of [() => { throw new Error("lost connection"); }, () => ({sent:false})]) {
    const f = fixture(t);
    f.send = send;
    const args = await f.prepare();
    await assert.rejects(f.call("confirmSend", args), /无法确定/);
    f.restart();
    const {pending, pendingId} = await f.call("inspect");
    assert.ok(pending && pendingId);
    await assert.rejects(f.call("confirmSend", args), /重复/);
    await assert.rejects(f.call("forget", {pendingId:"wrong"}), /未找到/);
    await assert.rejects(f.call("forget", {pendingId, projectId:"project-b"}), /未找到/);
    const before = [...f.events];
    assert.deepEqual(await f.call("forget", {pendingId}), {pending:false, forgotten:true});
    assert.deepEqual(f.events, before);
    assert.equal(fs.existsSync(f.journal), false);
    await assert.rejects(f.call("confirmSend", args), /失效/);
    assert.equal(f.confirmations.length, 1);
  }
});

test("Music refuses corrupted or multiply linked receipts before touching the browser", async t => {
  const f = fixture(t);
  await f.submit();
  f.restart();
  const before = [...f.events];
  if (process.platform !== "win32") {
    fs.chmodSync(f.journal, 0o644);
    await assert.rejects(f.call("inspect"), /无法核实/);
    fs.chmodSync(f.journal, 0o600);
  }
  const other = path.join(f.directory, "second-link");
  fs.linkSync(f.journal, other);
  await assert.rejects(f.call("inspect"), /无法核实/);
  fs.unlinkSync(other);
  fs.writeFileSync(f.journal, "{}");
  await assert.rejects(f.call("inspect"), /无法核实/);
  assert.deepEqual(f.events, before);
});

test("A second service with its own approval cannot submit over a pending request", async t => {
  const f = fixture(t);
  const older = f.service;
  const args = await f.prepare();
  f.restart();
  const pending = await f.submit();
  await assert.rejects(older({projectId, action:"confirmSend", ...args}), /重复/);
  assert.equal(f.confirmations.length, 1);
  assert.equal((await f.call("inspect")).pendingId, pending.pendingId);
});

test("Music collection requires the original project, account and conversation after restart", async t => {
  const f = fixture(t);
  const args = await f.submit();
  f.restart();
  await assert.rejects(f.call("collect", {...args, projectId:"project-b"}), /未找到/);
  await assert.rejects(f.call("collect", {pendingId:"guessed"}), /未找到/);
  const profile = f.page.profile;
  f.page.profile = "DifferentArtist";
  await assert.rejects(f.call("collect", args), /账号和对话/);
  f.page.profile = profile;
  f.page.ref.url += "different";
  await assert.rejects(f.call("collect", args), /账号和对话/);
  assert.equal(f.events.includes("find"), false);
  assert.equal(fs.existsSync(f.journal), true);
  assert.equal(f.confirmations.length, 1);
});

test("Music waits for a unique song and restores the matching MP3 once, without resubmission", async t => {
  const f = fixture(t);
  const args = await f.submit();
  f.restart();
  const song = f.candidate;
  f.candidate = null;
  const waiting = await f.call("collect", args);
  assert.equal(waiting.pendingId, args.pendingId);
  assert.equal(waiting.pending, true);
  assert.equal(f.events.includes("watch"), false);
  f.candidate = song;
  f.page.ref.doc = "reopened";
  f.page.credits -= 12;
  const result = await f.call("collect", args);
  assert.deepEqual(result, {pending:false, audio:{title:song.title}, project:{id:projectId}});
  assert.deepEqual(f.events.slice(-6), ["locate", "find", "watch", "download", "save", "cancel"]);
  assert.equal(f.saved.length, 1);
  const [{result:track, id, title, jobId}] = f.saved;
  assert.equal(id, projectId);
  assert.equal(title, song.title);
  assert.equal(jobId, args.pendingId);
  assert.equal(track.mimeType, "audio/mpeg");
  assert.equal(track.ext, ".mp3");
  assert.deepEqual(track.buffer, mp3);
  assert.ok(Math.abs(track.durationSec - 40*1152/44100) < 0.001);
  assert.equal(fs.existsSync(path.dirname(f.output)), false);
  assert.equal(fs.existsSync(f.journal), false);
  await assert.rejects(f.call("collect", args), /未找到/);
  assert.equal(f.confirmations.length, 1);
  assert.equal(f.saved.length, 1);
});

test("Music cleans the temporary download on mismatch, invalid audio, abort or deleted project and keeps the receipt", async t => {
  for (const [kind, expected] of [["duration", /官网不符/], ["invalid", /完整的 MP3/],
    ["abort", {name:"AbortError"}], ["deleted", /missing project/], ["download", /download error/]]) {
    const f = fixture(t);
    const args = await f.submit();
    const controller = new AbortController();
    if (kind === "duration") f.candidate.durationSec = 17;
    if (kind === "invalid") f.bytes = Buffer.from("not audio");
    if (kind === "abort") f.onDownload = () => controller.abort();
    if (kind === "deleted") f.onDownload = () => { f.deleted = true; };
    if (kind === "download") f.onDownload = () => { throw new Error("download error"); };
    await assert.rejects(f.call("collect", args, controller.signal), expected);
    assert.equal(f.events.at(-1), "cancel");
    assert.equal(fs.existsSync(path.dirname(f.output)), false);
    assert.equal(fs.existsSync(f.journal), true);
    assert.equal(f.saved.length, 0);
    assert.equal(f.confirmations.length, 1);
  }
});

test("Music refuses to save into a replaced job while the download was in flight", async t => {
  const f = fixture(t);
  const args = await f.submit();
  const replacement = "12345678-1234-1234-1234-123456789abc";
  f.onDownload = () => {
    const receipt = JSON.parse(fs.readFileSync(f.journal, "utf8"));
    fs.writeFileSync(f.journal, JSON.stringify({...receipt, id:replacement}));
  };
  await assert.rejects(f.call("collect", args), /失效/);
  assert.equal(f.saved.length, 0);
  assert.equal(f.events.at(-1), "cancel");
  assert.equal(fs.existsSync(path.dirname(f.output)), false);
  assert.equal((await f.call("inspect")).pendingId, replacement);
});

test("Music fails before billing if the folder is unavailable",async t=>{
  const f=fixture(t,async()=>{throw new Error("folder unavailable");});
  const a=await f.prepare();
  await assert.rejects(f.call("confirmSend",a),/folder unavailable/);
  await assert.rejects(f.call("confirmSend",a),/失效/);
  assert.equal(fs.existsSync(f.journal),false);
  assert.deepEqual(f.confirmations,[]);
});

test("Importing an existing track requires a single-use, same-chat review and never creates a receipt",async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"craft-existing-"));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const page={ref:{pid:1,window:"w",doc:"d",url:"chat"},profile:"composer"};
  const candidate={id:"track",title:"Sample",durationSec:1};
  let time=1, output, clicks=0;
  const service=createFlowMusic({directory,verifyProject:()=>{},now:()=>time,
    driver:async(q,signal,arm)=>{
      if(q.op==="locate")return structuredClone(page);
      if(q.op==="reviewExisting")return {candidate,promptHash:sha(prompt)};
      assert.equal(q.op,"download");
      assert.deepEqual(q.candidate,candidate);
      assert.equal(q.promptHash,sha(prompt));
      arm();clicks++;
      fs.writeFileSync(output,mp3);
      return {downloaded:true};
    },
    watch:(name,file)=>{output=file;return {result:Promise.resolve(),cancel(){}};},
    save:(id,info,title)=>({audio:{title},project:{id}})
  });
  const review=()=>service({action:"reviewExisting",projectId});
  const receive=({selectionId},id=projectId)=>service({action:"collectExisting",projectId:id,selectionId});
  const first=await review();
  assert.deepEqual(Object.keys(first).sort(),["durationSec","profile","selectionId","title"]);
  await assert.rejects(receive(first,"other"),/失效/);
  const second=await review();
  page.ref.doc="changed";
  await assert.rejects(receive(second),/失效/);
  const old=await review();time+=120000;
  await assert.rejects(receive(old),/失效/);
  const changed=await review();
  await assert.rejects(service({action:"collectExisting",projectId,selectionId:changed.selectionId,candidateId:"old-id"}),/失效/);
  assert.equal(clicks,0);
  const good=await review();
  assert.equal((await receive(good)).audio.title,"Sample");
  await assert.rejects(receive(good),/失效/);
  assert.equal(clicks,1);
  assert.equal(fs.readdirSync(directory).filter(f=>f.endsWith(".json")).length,0);
});

test("Multi-take reviewExisting and collect require explicit candidateId without guessing", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "craft-multi-"));
  t.after(() => fs.rmSync(directory, {recursive:true, force:true}));
  const page = {ref:{pid:1, window:"w", doc:"d", url:"https://www.flowmusic.app/session/12345678-1234-1234-1234-123456789abc"}, profile:"composer", model:"Lyria 4", credits:100, plan:"MEMBER", grantPending:false};
  const take1 = {id:"11111111-1111-4111-8111-111111111111", title:"Obsidian Woods", durationSec:1};
  const take2 = {id:"22222222-2222-4222-8222-222222222222", title:"Obsidian Forest", durationSec:1};
  let output, downloaded;
  const service = createFlowMusic({
    directory, verifyProject:() => {}, now:() => 1,
    driver: async (q, signal, arm) => {
      if (q.op === "locate") return structuredClone(page);
      if (q.op === "inspect") return structuredClone(page);
      if (q.op === "draft") return {...structuredClone(page), drafted:true};
      if (q.op === "confirmSend") return {sent:true};
      if (q.op === "reviewExisting") return {candidate:null, candidates:[take1, take2], promptHash:sha(prompt)};
      if (q.op === "find") return {candidate:null, candidates:[take1, take2]};
      assert.equal(q.op, "download");
      downloaded = q.candidate;
      arm();
      fs.writeFileSync(output, mp3);
      return {downloaded:true};
    },
    watch: (name, file) => { output = file; return {result:Promise.resolve(), cancel(){}}; },
    save: (id, info, title) => ({audio:{title, path:"saved.mp3"}, project:{id}})
  });

  // Multi-take reviewExisting returns candidates list and requires valid candidateId
  const rev = await service({action:"reviewExisting", projectId});
  assert.deepEqual(rev.candidates, [take1, take2]);
  await assert.rejects(service({action:"collectExisting", projectId, selectionId:rev.selectionId}), /失效/);
  const rev2 = await service({action:"reviewExisting", projectId});
  await assert.rejects(service({action:"collectExisting", projectId, selectionId:rev2.selectionId, candidateId:"unknown"}), /失效/);
  const rev3 = await service({action:"reviewExisting", projectId});
  const got = await service({action:"collectExisting", projectId, selectionId:rev3.selectionId, candidateId:take2.id});
  assert.equal(got.audio.title, "Obsidian Forest");
  assert.deepEqual(downloaded, take2);

  // Multi-take collect pauses with needsChoice:true and never guesses
  const {connectionId} = await service({action:"inspect", projectId});
  const {approvalId} = await service({action:"draft", projectId, connectionId, prompt});
  const {pendingId} = await service({action:"confirmSend", projectId, approvalId, prompt, acceptUnpriced:true});
  const choice = await service({action:"collect", projectId, pendingId});
  assert.equal(choice.pending, true);
  assert.equal(choice.needsChoice, true);
  assert.equal(choice.retryable, false);
  assert.deepEqual(choice.candidates, [take1, take2]);
  const done = await service({action:"collect", projectId, pendingId, candidateId:take1.id});
  assert.equal(done.audio.title, "Obsidian Woods");
  assert.deepEqual(downloaded, take1);
});

test("Single-candidate collect with mismatched candidateId keeps receipt without downloading", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "craft-single-mismatch-"));
  t.after(() => fs.rmSync(directory, {recursive:true, force:true}));
  const page = {ref:{pid:1, window:"w", doc:"d", url:"https://www.flowmusic.app/session/12345678-1234-1234-1234-123456789abc"}, profile:"composer", model:"Lyria 4", credits:100, plan:"MEMBER", grantPending:false};
  const sole = {id:"11111111-1111-4111-8111-111111111111", title:"Obsidian Woods", durationSec:1};
  let downloads = 0;
  const service = createFlowMusic({
    directory, verifyProject:() => {}, now:() => 1,
    driver: async (q) => {
      if (q.op === "locate" || q.op === "inspect") return structuredClone(page);
      if (q.op === "draft") return {...structuredClone(page), drafted:true};
      if (q.op === "confirmSend") return {sent:true};
      if (q.op === "find") return {candidate:sole};
      downloads++;
      return {downloaded:true};
    },
    watch: () => ({result:Promise.resolve(), cancel(){}}),
    save: (id, info, title) => ({audio:{title}, project:{id}})
  });
  const {connectionId} = await service({action:"inspect", projectId});
  const {approvalId} = await service({action:"draft", projectId, connectionId, prompt});
  const {pendingId} = await service({action:"confirmSend", projectId, approvalId, prompt, acceptUnpriced:true});
  const mismatch = await service({action:"collect", projectId, pendingId, candidateId:"22222222-2222-4222-8222-222222222222"});
  assert.equal(mismatch.pending, true);
  assert.equal(mismatch.pendingId, pendingId);
  assert.equal(mismatch.retryable, false);
  assert.equal(downloads, 0);
  assert.equal(fs.readdirSync(directory).filter(f => f.endsWith(".json")).length, 1);
});

test("Pending music choices stay in the original chat and require a fresh, unchanged take", async t => {
  const f = fixture(t);
  const job = await f.submit();
  const first = f.candidate;
  const second = {...first, id:"track-2", title:"Evening"};
  f.candidate = [first, second];
  const choice = await f.call("collect", job);
  const before = [...f.events];
  assert.deepEqual(f.service.peekChoice(projectId, job.pendingId).candidates, choice.candidates);
  assert.equal(f.service.peekChoice("project-b", job.pendingId), undefined);
  assert.equal(f.service.peekChoice(projectId, "unknown"), undefined);
  assert.deepEqual(f.events, before);
  assert.deepEqual((await f.call("inspect")).candidates, choice.candidates);
  const profile = f.page.profile, url = f.page.ref.url;
  f.page.profile = "DifferentArtist";
  assert.equal((await f.call("inspect")).candidates, undefined);
  assert.equal(f.service.peekChoice(projectId, job.pendingId), undefined);
  f.page.profile = profile;
  await f.call("collect", job);
  f.page.ref.url += "different";
  assert.equal((await f.call("inspect")).candidates, undefined);
  f.page.ref.url = url;
  await f.call("collect", job);
  f.time += 120000;
  assert.equal(f.service.peekChoice(projectId, job.pendingId), undefined);
  assert.equal((await f.call("inspect")).candidates, undefined);
  assert.equal((await f.call("collect", {...job, candidateId:first.id})).needsChoice, true);
  f.candidate = [{...first, title:"Changed"}, second];
  const refreshed = await f.call("collect", {...job, candidateId:first.id});
  assert.equal(refreshed.needsChoice, true);
  assert.equal(refreshed.candidates[0].title, "Changed");
  f.candidate = first;
  assert.equal((await f.call("collect", {...job, candidateId:first.id})).pending, true);
  assert.equal((await f.call("inspect")).candidates, undefined);
  assert.equal(f.events.includes("download"), false);
  assert.equal(f.confirmations.length, 1);
  assert.ok(fs.existsSync(f.journal));
});
