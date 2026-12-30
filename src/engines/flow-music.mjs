import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { acquirePackLock } from "./workflows.mjs";
import { inspectMusic } from "./music-file.mjs";
import { musicDownloadName, readDirectMusicOriginal, watchMusicOriginal } from "./flow-download.mjs";
import { createMusicWindows } from "./flow-music-windows.mjs";
import { createMusicMac } from "./flow-music-mac.mjs";
import { createMusicCdp } from "./flow-music-cdp.mjs";

const digest = value => createHash("sha256").update(value).digest("hex");
const identity = page => digest(JSON.stringify([page.profile, page.ref.url]));
const stale = "音乐对话或本次确认已失效，请重新连接。";
const pendingMessage = "请在原工程检查这次配乐。请勿重复发送。";
const uncertain = "无法确定制作人是否收到了这条消息。请核对原对话，未自动重发。";
const hash = /^[0-9a-f]{64}$/;
const samePage = (a, b) => a.profile === b.profile && a.model === b.model &&
  a.ref.pid === b.ref.pid && a.ref.doc === b.ref.doc && a.ref.window === b.ref.window && a.ref.url === b.ref.url;

export function readMusicReceipt(file) {
  const st = fs.lstatSync(file, {throwIfNoEntry:false});
  if (!st) return null;
  try {
    if (!st.isFile() || st.nlink !== 1 || st.size > 2048 || (process.platform !== "win32" && (st.mode & 0o077)) ||
        (process.getuid && st.uid !== process.getuid())) throw new Error();
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const check = fs.fstatSync(fd);
      if (st.ino !== check.ino || st.dev !== check.dev || st.size !== check.size) throw new Error();
      const job = JSON.parse(fs.readFileSync(fd,"utf8"));
      if (typeof job.session !== "string" || typeof job.promptHash !== "string" || typeof job.id !== "string" ||
          !hash.test(job.session) || !hash.test(job.promptHash) || !/^[a-f0-9-]{36}$/.test(job.id) ||
          !Number.isSafeInteger(job.createdAt)) throw new Error();
      return job;
    } finally { fs.closeSync(fd); }
  } catch { throw new Error("无法核实本地音乐任务，请查看原对话，避免重复生成。"); }
}

// Bind all billing decisions to a private in-memory record. The UI never
// supplies a Chrome target, a download path, a balance or a site account.
export function createFlowMusic({directory, verifyProject, save, mac,
    driver = mac ?? (process.platform==="win32" ? createMusicWindows() : process.platform==="linux" ? createMusicCdp({dataDir:directory}) : createMusicMac()),
    downloads, preflight, directDownload = false,
    now = Date.now, watch = watchMusicOriginal, results = {
      async find(page, job, signal) {
        const reply = await driver({...page, op:"find", promptHash:job.promptHash}, signal);
        if (reply.candidate) return reply.candidate;
        return Array.isArray(reply.candidates) ? reply.candidates : null;
      },
      async download(page, job, candidate, signal, arm, outputPath) {
        const reply = await driver({...page, op:"download", promptHash:job.promptHash, candidate, ...(outputPath ? {outputPath} : {})}, signal, arm);
        if (!reply.downloaded) throw new Error("未能确认下载结果，请检查原曲，切勿重复生成。");
        return reply;
      },
    }} = {}) {
  let connection, approval, selection;
  // Both background and foreground checks pass through here, under the same
  // lock. Only restore candidates after verifying the receipt and current chat.
  const choices = new Map();
  function rememberChoices(projectId, job, found) {
    const candidates = found.map(({id, title, durationSec}) => ({id, title, durationSec}));
    const reply = { retryable:false, needsChoice:true, candidates,
      message:"本次回复生成了多首候选曲目，请选择要取回的一首。" };
    choices.delete(job.id);
    if (choices.size >= 16) choices.delete(choices.keys().next().value);
    choices.set(job.id, {projectId, session:job.session, reply:structuredClone(reply), expiresAt:now()+120_000});
    return reply;
  }
  let inFlight = false;
  const isDirect = async signal => typeof directDownload === "function" ? Boolean(await directDownload(signal)) : Boolean(directDownload);
  function connect(page, projectId, pending) {
    const {profile, model, credits, plan, grantPending} = page;
    const connectionId = randomUUID();
    connection = {page, projectId, connectionId, expiresAt:now() + 15*60_000};
    return {connectionId, profile, model, credits, plan, grantPending, ...pending};
  }
  async function request(args, signal) {
    const {projectId, action} = args;
    signal?.throwIfAborted();
    if (typeof projectId !== "string" || !/^[a-zA-Z0-9_-]{3,80}$/.test(projectId))
      throw new Error("请先选择一个本地工程。");
    verifyProject(projectId);
    const release = acquirePackLock(directory, "flow-music");
    inFlight = true;
    try {
      const file = path.join(directory, "flow-music-" + digest(projectId) + ".json");
      const job = readMusicReceipt(file);
      const selected = selection;
      selection = null;
      const pending = job ? {pending:true, pendingId:job.id} : {};
      if (action === "inspect") {
        connection = approval = null;
        const page = await driver({op:"inspect"}, signal);
        const choice = job && choices.get(job.id);
        if (choice && (choice.expiresAt <= now() || identity(page) !== job.session)) choices.delete(job.id);
        else if (choice && choice.projectId === projectId && choice.session === job.session) {
          Object.assign(pending, structuredClone(choice.reply));
        }
        return connect(page, projectId, pending);
      }
      // A song from a different device has no local submission receipt.
      // Keep the preview in memory, separate from all send approvals and jobs.
      if (action === "reviewExisting") {
        if (job) throw new Error(pendingMessage);
        connection = approval = null;
        const page = await driver({op:"locate"}, signal);
        const {candidate, candidates, promptHash} = await driver({...page,op:"reviewExisting"}, signal);
        const list = Array.isArray(candidates) && candidates.length >= 2 ? candidates : null;
        if ((!candidate && !list) || !hash.test(promptHash)) throw new Error("请选中原对话，最后一条请求需有一首可核对的歌曲。");
        const selectionId = randomUUID();
        selection = {
          page, projectId, selectionId, promptHash,
          ...(candidate ? {candidate} : {candidates:list}),
          expiresAt:now()+120_000,
        };
        if (candidate) {
          return {selectionId, title:candidate.title, durationSec:candidate.durationSec, profile:page.profile};
        }
        return {
          selectionId,
          profile: page.profile,
          candidates: list.map(({id, title, durationSec}) => ({id, title, durationSec})),
        };
      }
      if (action === "collectExisting") {
        if (job || !selected || selected.selectionId !== args.selectionId || selected.projectId !== projectId ||
            selected.expiresAt <= now()) throw new Error(stale);
        const picked = selected.candidate
          ? selected.candidate
          : (typeof args.candidateId === "string" && selected.candidates?.find(c => c.id === args.candidateId)) || null;
        if (!picked || (args.candidateId !== undefined && picked.id !== args.candidateId)) throw new Error(stale);
        const page = await driver({op:"locate"}, signal);
        if (!samePage(page,selected.page)) throw new Error(stale);
        const id = digest(JSON.stringify([identity(page),picked.id]));
        const current = (arming=false) => !readMusicReceipt(file) && (!arming || now() < selected.expiresAt);
        return await receive(page, {id,promptHash:selected.promptHash}, picked, current);
      }
      if (action === "forget" || action === "collect") {
        if (!job || job.id !== args.pendingId) throw new Error("未找到对应的本机音乐任务。请重新连接。");
        if (action === "forget") {
          fs.unlinkSync(file);
          choices.delete(job.id);
          connection = approval = null;
          return {pending:false, forgotten:true};
        }
        // Poll only the selected conversation. Opening the settings menus on
        // each tick can interrupt Producer while it is still composing.
        const page = await driver({op:"locate"}, signal);
        if (identity(page) !== job.session) throw new Error("请先选中原来的 Flow Music 账号和对话。");
        const found = await results.find(page, job, signal);
        const choice = choices.get(job.id);
        // A fresh lookup replaces any older picker, even when the result is
        // now empty, a single track, or a different set of takes.
        choices.delete(job.id);
        const requested = choice && choice.projectId === projectId && choice.session === job.session && choice.expiresAt > now()
          ? choice.reply.candidates.find(c => c.id === args.candidateId) : null;
        const matches = c => requested && c.id === requested.id && c.title === requested.title &&
          c.durationSec === requested.durationSec;
        let candidate = found;
        if (Array.isArray(found)) {
          if (found.length < 2 || found.length > 4) return {...pending, retryable:true, message:"尚未识别到唯一匹配的歌曲。可稍后再检查或从官网手动导入，请勿重复生成。"};
          candidate = found.find(matches);
          if (!candidate) return {...pending, ...rememberChoices(projectId, job, found)};
        } else if (!found) {
          return {...pending, retryable:true, message:"尚未识别到唯一匹配的歌曲。可稍后再检查或从官网手动导入，请勿重复生成。"};
        } else if (args.candidateId !== undefined && !matches(found)) {
          return {...pending, retryable:false, message:"候选曲目已变化或过期，请重新检查，未下载。"};
        }
        const current = (arming=false) => readMusicReceipt(file)?.id === job.id &&
          (!arming || !requested || now() < choice.expiresAt);
        const result = await receive(page,job,candidate,current);
        fs.unlinkSync(file);
        return result;
      }
      async function receive(page, source, candidate, current) {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(),"craft-music-"));
        const output = path.join(dir,"original.mp3");
        let listener;
        try {
          const direct = await isDirect(signal);
          if (direct) {
            signal?.throwIfAborted();
            if (!release.isStillHeld() || !current(true)) throw new Error(stale);
            const reply = await results.download(page, source, candidate, signal, undefined, output);
            signal?.throwIfAborted();
            let validName = false;
            try { validName = reply?.savedDirect === true && musicDownloadName(candidate.title, "mp3")(reply.filename); } catch {}
            if (!validName) throw new Error("未能确认下载结果，请检查原曲，切勿重复生成。");
          } else {
            const directory = await downloads?.(signal);
            await results.download(page, source, candidate, signal, () => {
              signal?.throwIfAborted();
              if (listener || !release.isStillHeld() || !current(true)) throw new Error(stale);
              listener = watch(candidate.title, output, {signal, format:"mp3", ...(directory ? {directory} : {})});
            });
            if (!listener) throw new Error("未启动本次 MP3 接收，请核对原作品。");
            await listener.result;
          }
          signal?.throwIfAborted();
          const buffer = direct ? readDirectMusicOriginal(output) : fs.readFileSync(output);
          const info = inspectMusic(buffer);
          if (info.ext !== ".mp3" || (candidate.durationSec &&
              Math.abs(candidate.durationSec-info.durationSec) > 1.2))
            throw new Error("下载的音轨与官网不符，未导入。");
          verifyProject(projectId);
          if (!release.isStillHeld() || !current()) throw new Error(stale);
          const saved = save(projectId, {buffer,...info}, candidate.title, source.id);
          return {...saved, pending:false};
        } finally {
          listener?.cancel();
          fs.rmSync(dir, {recursive:true,force:true});
        }
      }
      if (job) throw new Error(pendingMessage);
      if (action === "draft") {
        approval = null;
        const c = connection;
        if (!c || c.connectionId !== args.connectionId || c.projectId !== projectId ||
            c.expiresAt <= now() || !c.page.model) throw new Error(stale);
        const prompt = args.prompt?.trim();
        if (!prompt || prompt.length > 4000) throw new Error("请输入不超过 4000 字的配乐描述。");
        const page = await driver({...c.page, op:"draft", prompt},signal);
        if (!page.drafted || !samePage(c.page,page)) throw new Error(stale);
        const data = connect(page, projectId);
        if (!Number.isSafeInteger(page.credits) || page.credits <= 0 ||
            !["MEMBER","PLUS","STARTER","FREE"].includes(page.plan)) return data;
        approval = {projectId, prompt, page, id:randomUUID(), expiresAt:now()+120_000};
        return {...data, approvalId:approval.id, expiresAt:approval.expiresAt};
      }
      if (action !== "confirmSend") throw new Error("不支持的音乐操作。");
      const a = approval;
      approval = null;
      if (!a || a.id !== args.approvalId || projectId !== a.projectId || args.acceptUnpriced !== true ||
          a.expiresAt <= now() || a.prompt !== args.prompt?.trim()) throw new Error(stale);
      signal?.throwIfAborted();
      if (preflight && !(await isDirect(signal))) await preflight(signal);
      signal?.throwIfAborted();
      if (a.expiresAt <= now()) throw new Error(stale);
      const record = {id:randomUUID(), session:identity(a.page), promptHash:digest(a.prompt), createdAt:now()};
      // Write first: even if the process exits on the next line we never
      // automatically replay a potentially chargeable click on reconnect.
      fs.writeFileSync(file, JSON.stringify(record), {flag:"wx", mode:0o600});
      connection = null;
      try {
        const result = await driver({...a.page, op:"confirmSend", prompt:a.prompt, approvedOnce:true,
          expiresAt:a.expiresAt}, signal);
        if (!result.sent) throw new Error(uncertain);
      } catch (err) {
        if (err?.beforeSend === true) {
          fs.unlinkSync(file);
          throw err;
        }
        throw new Error(uncertain);
      }
      return {pending:true,pendingId:record.id};
    } finally { inFlight = false; release(); }
  }
  // The existing project revision poll may reveal a pending picker, never
  // start a browser operation, take over a monitor or authorize a download.
  request.peekChoice = (projectId, pendingId) => {
    const choice = choices.get(pendingId);
    if (!choice || choice.projectId !== projectId || choice.expiresAt <= now() || inFlight) return;
    const receipt = readMusicReceipt(path.join(directory, "flow-music-" + digest(projectId) + ".json"));
    if (receipt?.id !== pendingId || receipt.session !== choice.session) return;
    return {pendingId, expiresAt:choice.expiresAt, candidates:structuredClone(choice.reply.candidates)};
  };
  request.busy = () => inFlight;
  request.reset = () => { connection = approval = selection = null; choices.clear(); };
  return request;
}
