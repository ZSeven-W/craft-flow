import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const LIMIT = 128 * 1024 * 1024;
const MUSIC_LIMIT = 64 * 1024 * 1024;
const unavailable = "无法确认这次下载的原件。请将官网下载的图片或 MP4 拖入插件，无需重新生成。";
const musicUnavailable = "无法确认这次下载的配乐。请将下载的 MP3 或 WAV 导入音轨工坊，无需重新生成。";

// Only these fixed messages may cross the recovery boundary. Native errors
// can contain a private path and must never be forwarded to the panel.
export class OriginalDownloadError extends Error {
  constructor(reason) {
    super(reason === "folder"
      ? "无法使用下载目录。请点「选择文件夹」，选中浏览器实际下载位置，再查找已生成的作品。本次未发起下载，无需重新生成。"
      : "60 秒内未匹配到原件。请检查浏览器下载位置。若文件已下载，直接拖入工程，否则请核对文件夹后查找作品。无需重新生成。");
    this.reason = reason;
  }
}

// Match only the observed Flow naming convention. No path, URL or wildcard from the page.
function portableTitle(text) {
  return typeof text === "string" && /^[\p{L}\p{N}“‘「『《【（('][\p{L}\p{M}\p{N} _.,!;、。，！？；：“”‘’「」『』《》【】（）()'&+·—–-]{0,159}$/u.test(text) &&
    /[\p{L}\p{N}]/u.test(text);
}
export function validMusicTitle(title) {
  return portableTitle(title) && title.trim() === title &&
    !/(?:\.{2,}| \(\d+\)|\.[a-z0-9]{1,10})$/i.test(title);
}
export function flowDownloadStem(title, tile = false) {
  // Flow keeps the literal ellipsis in a clipped tile's downloaded filename.
  // Require all 32 displayed characters and the ellipsis, never a prefix match.
  const clipped = tile && typeof title === "string" && /^.{32}…$/u.test(title);
  // Flow keeps punctuation such as the final 。 in the literal filename.
  // Limit this to portable punctuation. Never remove characters to get a match.
  const text = clipped ? title.slice(0,-1) : title;
  if (!portableTitle(text)) {
    throw new Error("无法匹配这件作品的文件名。请下载原件后手动导入。");
  }
  return title.normalize("NFC").trim().replace(/ +/g, "_");
}

export function flowDownloadName(title, mode = "video", tile = false) {
  const prefix = flowDownloadStem(title, tile) + "_";
  return name => {
    if (typeof name !== "string") return false;
    const normalized = name.normalize("NFC");
    const suffix = mode === "image" ? /^[a-f0-9]{8}(?: \([1-9]\d{0,5}\))?\.(?:jpe?g|png|webp)$/
      : /^[a-f0-9]{8}(?: \([1-9]\d{0,5}\))?\.mp4$/;
    return normalized.startsWith(prefix) && suffix.test(normalized.slice(prefix.length));
  };
}

function regular(info) {
  return info.isFile() && info.nlink === 1 && info.size > 0 && info.size <= LIMIT &&
    (typeof process.getuid !== "function" || info.uid === process.getuid());
}
function sameFile(a, b) {
  return regular(b) && a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

function copyOriginal(file, expected, output, mode = "video") {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    if (!sameFile(expected, fs.fstatSync(fd))) throw new Error(unavailable);
    const buffer = Buffer.allocUnsafe(Math.min(1024 * 1024, expected.size));
    const dest = fs.openSync(output, "wx", 0o600);
    try {
      let offset = 0;
      while (offset < expected.size) {
        const bytes = fs.readSync(fd, buffer, 0, Math.min(buffer.length, expected.size - offset), offset);
        if (!bytes || (mode === "video" && !offset && (bytes < 12 || buffer.toString("latin1", 4, 8) !== "ftyp"))) throw new Error(unavailable);
        if (fs.writeSync(dest, buffer, 0, bytes) !== bytes) throw new Error(unavailable);
        offset += bytes;
      }
      if (!sameFile(expected, fs.fstatSync(fd)) || !sameFile(expected, fs.lstatSync(file))) throw new Error(unavailable);
    } finally { fs.closeSync(dest); }
  } finally { fs.closeSync(fd); }
}

// The built-in browser reports one approved download. Never enumerate the
// directory or let a browser message pick a path or an older local asset.
export function copyNamedFlowDownload({ title, filename, mode, started }, output, directory = path.join(os.homedir(), "Downloads")) {
  try {
    if (!["image", "video"].includes(mode) || !Number.isFinite(started) ||
        !flowDownloadName(title, mode)(filename) || !fs.lstatSync(directory).isDirectory()) throw new Error();
    const file = path.join(directory, filename);
    const info = fs.lstatSync(file);
    if (!regular(info) || info.birthtimeMs < started || info.mtimeMs < started ||
        (mode === "image" && info.size > 6 * 1024 * 1024)) throw new Error();
    copyOriginal(file, info, output, mode);
  } catch {
    throw new Error("未找到这次下载的作品。请将下载的原图或 MP4 拖入插件，无需重新生成。");
  }
}

// Arm immediately before one explicitly requested original-size download.
// Never enumerate Downloads, inspect browser history, or fall back to the newest MP4.
export function watchFlowOriginal(title, output, {signal, mode = "video", tile = false, directory = path.join(os.homedir(), "Downloads"), timeout = 60_000} = {}) {
  signal?.throwIfAborted();
  if (mode !== "image" && mode !== "video") throw new Error(unavailable);
  const matches = flowDownloadName(title, mode, tile);
  return watchOriginal(matches, output, {signal, mode, directory, timeout});
}

// Match only one exact, untruncated track title and the requested download format.
export function musicDownloadName(title, format = "mp3") {
  if ((format !== "mp3" && format !== "wav") || !validMusicTitle(title)) {
    throw new Error(musicUnavailable);
  }
  const expected = title.normalize("NFC");
  return name => {
    if (typeof name !== "string" || !name.endsWith("." + format)) return false;
    const stem = name.slice(0, -4).normalize("NFC");
    return stem === expected || (stem.startsWith(expected) && /^ \([1-9]\d{0,5}\)$/.test(stem.slice(expected.length)));
  };
}

// Direct-save adapters write to a private temporary location. Keep the
// size and identity checks on the same descriptor we read, and never expose
// the temporary path if the browser reports success without saving anything.
export function readDirectMusicOriginal(file) {
  try {
    const info = fs.lstatSync(file);
    if (!regular(info) || info.size > MUSIC_LIMIT) throw new Error();
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      if (!sameFile(info, fs.fstatSync(fd))) throw new Error();
      const buffer = Buffer.allocUnsafe(info.size);
      for (let offset = 0; offset < buffer.length;) {
        const n = fs.readSync(fd, buffer, offset, buffer.length - offset, offset);
        if (!n) throw new Error();
        offset += n;
      }
      if (!sameFile(info, fs.fstatSync(fd)) || !sameFile(info, fs.lstatSync(file))) throw new Error();
      return buffer;
    } finally { fs.closeSync(fd); }
  } catch { throw new Error(musicUnavailable); }
}

// Only arm this when the caller can identify one exact, untruncated track title
// and the requested download format. The caller still verifies the audio bytes.
export function watchMusicOriginal(title, output, {signal, format = "mp3", directory = path.join(os.homedir(), "Downloads"), timeout = 60_000} = {}) {
  signal?.throwIfAborted();
  const matches = musicDownloadName(title, format);
  return watchOriginal(matches, output, {signal, mode:"music", directory, timeout});
}

function watchOriginal(matches, output, {signal, mode, directory, timeout}) {
  const music = mode === "music";
  const maxBytes = music ? MUSIC_LIMIT : mode === "image" ? 6 * 1024 * 1024 : LIMIT;
  const start = Date.now();
  const limit = Math.min(timeout, 60_000);
  let watcher, deadline, settle, candidate, stopped = false;
  let resolve, reject;
  const result = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  // The page may be cancelled or disconnected while acknowledging its download.
  result.catch(() => {});
  function stop(error) {
    if (stopped) return;
    stopped = true;
    clearTimeout(deadline);
    clearTimeout(settle);
    watcher?.close();
    signal?.removeEventListener("abort", cancel);
    if (error) reject(error);
    else resolve();
  }
  const cancel = () => stop(new Error(music ? musicUnavailable : unavailable));
  function inspect(name) {
    if (stopped || !matches(name)) return;
    try {
      const file = path.join(directory, name);
      const info = fs.lstatSync(file, {throwIfNoEntry:false});
      if (!info || info.birthtimeMs < start || info.mtimeMs < start || !info.size) return;
      if (!regular(info) || info.size > maxBytes || (candidate &&
          (candidate.name !== name || candidate.dev !== info.dev || candidate.ino !== info.ino))) return cancel();
      candidate = {name, dev:info.dev, ino:info.ino};
      clearTimeout(settle);
      settle = setTimeout(() => {
        if (stopped) return;
        try {
          if (Date.now() >= start + limit || !sameFile(info, fs.lstatSync(file))) return cancel();
          watcher.close();
          copyOriginal(file, info, output, mode);
          stop();
        } catch { cancel(); }
      }, 650);
    } catch { cancel(); }
  }
  try {
    if (!fs.lstatSync(directory).isDirectory()) throw new Error();
    watcher = fs.watch(directory, {recursive:false}, (_, name) => inspect(name));
    watcher.on("error", cancel);
  } catch {
    throw music ? new Error(musicUnavailable) : new OriginalDownloadError("folder");
  }
  deadline = setTimeout(() => stop(music ? new Error("60 秒内未收到配乐。请将下载的 MP3 或 WAV 导入音轨工坊，无需重新生成。") :
    new OriginalDownloadError("timeout")), limit);
  signal?.addEventListener("abort", cancel, {once:true});
  return {result, cancel};
}
