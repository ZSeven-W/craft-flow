import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openBrowser } from "./system-browser.mjs";
import { openWindowsMusic } from "./flow-windows-client.mjs";
import { createCdpFlowDriver } from "./flow-cdp-driver.mjs";
import { MAX_AUDIO_PREVIEW_BYTES as MAX_MUSIC_BYTES } from "../audio-preview.mjs";

// Let the site restore the selected account's conversation. Never persist a
// private chat URL or treat opening the studio as proof of a connection.
const FLOW_MUSIC_URL = "https://www.flowmusic.app/session";

function defaultLinuxDataDir() {
  const envDir = (process.env.CRAFT_FLOW_DATA_DIR || "").trim();
  if (!envDir) return path.join(os.homedir(), ".gemini", "antigravity", "plugin_data", "craft-flow");
  if (envDir === "~") return os.homedir();
  if (envDir.startsWith("~/")) return path.join(os.homedir(), envDir.slice(2));
  return path.resolve(envDir);
}

async function openLinuxMusic(url) {
  const driver = createCdpFlowDriver({ dataDir: defaultLinuxDataDir() });
  try {
    await driver.openMusic(url);
  } finally {
    driver.close();
  }
}

export async function openFlowMusic(open = process.platform === "win32" ? openWindowsMusic
  : process.platform === "linux" ? openLinuxMusic
  : url => openBrowser(url, {macChrome:true}), { browser } = {}) {
  try {
    const result = await open(FLOW_MUSIC_URL);
    return browser === "ego-lite" && result?.reused === true ? { opened: true, reused: true } : { opened: true };
  } catch (error) {
    if (error?.name === "AbortError" || (browser === "ego-lite" && error?.detailed === true && error.macCode === "CONNECT")) throw error;
    const hint = browser === "ego-lite"
      ? "请在 Ego-lite 的 Craft Flow 工作区打开 "
      : process.platform === "win32" ? "请在 Chrome 或 Edge 打开 "
      : process.platform === "linux" ? "请在 Chrome、Chromium 或 Edge 打开 "
      : process.platform === "darwin" ? "请在常用 Chrome 打开 "
      : "请在浏览器打开 ";
    throw new Error(hint + FLOW_MUSIC_URL);
  }
}

// Inspect the chosen bytes locally. No decoder, gateway or user-supplied path
// is needed just to import an original or check the length of a reference.
function wavSeconds(b) {
  if (b.toString("latin1", 0, 4) !== "RIFF" || b.toString("latin1", 8, 12) !== "WAVE") return 0;
  const end = b.readUInt32LE(4) + 8;
  if (end > b.length) return 0;
  let rate = 0;
  for (let pos = 12; pos + 8 <= end;) {
    const kind = b.toString("latin1", pos, pos + 4);
    const size = b.readUInt32LE(pos + 4);
    pos += 8;
    if (size > end - pos) return 0;
    if (kind === "fmt " && size >= 16) {
      const format = b.readUInt16LE(pos);
      const channels = b.readUInt16LE(pos + 2);
      const sampleRate = b.readUInt32LE(pos + 4);
      const block = b.readUInt16LE(pos + 12);
      const bits = b.readUInt16LE(pos + 14);
      if (![1, 3, 65534].includes(format) || !channels || channels > 8 || !bits ||
          sampleRate < 8000 || sampleRate > 384000 || block !== channels * Math.ceil(bits / 8)) return 0;
      rate = sampleRate * block;
    }
    if (kind === "data" && rate) return size / rate;
    pos += size + (size & 1);
  }
  return 0;
}

// Count MPEG Layer III frames, including variable bitrate streams. Do not
// mistake an ID3 tag or an arbitrary renamed download for playable audio.
const MPEG1_KBPS = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320];
const MPEG2_KBPS = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
function mp3Seconds(b) {
  let pos = 0, frames = 0, seconds = 0;
  if (b.toString("latin1", 0, 3) === "ID3" && b.length >= 10) {
    const size = b.subarray(6, 10);
    if (size.some(v => v > 127)) return 0;
    pos = 10 + size.reduce((n, v) => n * 128 + v, 0);
    if (b[3] === 4 && (b[5] & 16)) pos += 10;
  }
  while (pos + 4 <= b.length) {
    if (b[pos] !== 255 || (b[pos + 1] & 0xe6) !== 0xe2) break;
    const version = (b[pos + 1] >>> 3) & 3;
    const kbps = (version === 3 ? MPEG1_KBPS : MPEG2_KBPS)[b[pos + 2] >>> 4];
    const hz = [44100, 48000, 32000][(b[pos + 2] >>> 2) & 3] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    if (version === 1 || !kbps || !hz) return 0;
    const samples = version === 3 ? 1152 : 576;
    const frameLength = Math.floor(samples * 125 * kbps / hz) + ((b[pos + 2] >>> 1) & 1);
    pos += frameLength;
    if (pos > b.length) return 0;
    seconds += samples / hz;
    frames++;
  }
  return frames >= 2 ? Math.round(seconds * 1e6) / 1e6 : 0;
}

export function inspectMusic(buffer) {
  if (Buffer.isBuffer(buffer) && buffer.length > 0 && buffer.length <= MAX_MUSIC_BYTES) {
    const wav = wavSeconds(buffer);
    if (wav > 0) return { mimeType: "audio/wav", ext: ".wav", durationSec: wav };
    const mp3 = mp3Seconds(buffer);
    if (mp3 > 0) return { mimeType: "audio/mpeg", ext: ".mp3", durationSec: mp3 };
  }
  throw new Error("未识别到完整的 MP3 或 WAV 配乐。请检查下载是否完成，文件上限为 64 MiB。");
}

export function referencePart(dataUrl) {
  if (typeof dataUrl !== "string" || dataUrl.length > 8 * 1024 * 1024 + 64)
    throw new Error("参考音乐上限为 6 MiB，请截取一段纯器乐片段。");
  const prefix = /^data:audio\/(wav|x-wav|mpeg|mp3);base64,/i.exec(dataUrl);
  if (!prefix) throw new Error("参考音乐需要 MP3 或 WAV。");
  const data = dataUrl.slice(prefix[0].length);
  const bytes = Buffer.from(data, "base64");
  if (bytes.length > 6 * 1024 * 1024 || bytes.toString("base64") !== data)
    throw new Error("参考音乐数据无效，文件上限为 6 MiB。");
  const { mimeType, durationSec } = inspectMusic(bytes);
  if (durationSec < 3 || durationSec > 307) throw new Error("请选取 3 秒至 5 分钟的纯器乐参考，建议 30 秒以内。");
  return { inlineData: { mimeType, data } };
}

const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

// Only the local engine can access these opaque, multi-megabyte edit records.
// The project, model tools, previews and exports receive just canEdit + track ID.
export function saveEditRecord(file, result) {
  if (!result.signature) return false;
  try {
    fs.writeFileSync(file + ".lyria.json", JSON.stringify({
      signature: result.signature, sha256: digest(result.buffer), endpoint: digest(result.endpoint)
    }), { flag: "wx", mode: 0o600 });
    return true;
  } catch {
    // Return the paid original even when the extra local edit record could not be saved.
    return false;
  }
}

export function readEditPart(dir, track, endpoint) {
  if (track?.kind !== "music" || track.model !== "lyria-4" || !track.canEdit ||
      typeof track.path !== "string" || path.dirname(track.path) !== dir ||
      !/^(?:wf_)?music_[a-z0-9_-]+\.(mp3|wav)$/.test(path.basename(track.path))) {
    throw new Error("请选择当前工程中支持继续修改的 Lyria 4 配乐。");
  }
  const file = track.path, sidecar = file + ".lyria.json";
  try {
    for (const [p, limit] of [[file, MAX_MUSIC_BYTES], [sidecar, 10 * 1024 * 1024]]) {
      const st = fs.lstatSync(p);
      if (!st.isFile() || st.size > limit) throw new Error();
    }
    const record = JSON.parse(fs.readFileSync(sidecar, "utf8"));
    const buffer = fs.readFileSync(file);
    if (record.endpoint !== digest(endpoint) || record.sha256 !== digest(buffer) ||
        typeof record.signature !== "string" || !record.signature) throw new Error();
    return { inlineData: { mimeType: track.mimeType, data: buffer.toString("base64") }, thoughtSignature: record.signature };
  } catch {
    throw new Error("原配乐、编辑记录或生成服务地址已变化。本次未提交，请恢复原文件与服务设置。");
  }
}
