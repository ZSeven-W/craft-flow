import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { ACTIVE_MODULE_IDS, STUDIO_MODULES } from "./engines/registry.mjs";
import {
  getMimeByPath,
  inspectPngBuffer,
  isSupportedImage,
  readImageDimensions,
} from "./engines/png-inspect.mjs";
import {
  getPublicApiStatus,
  resolveGeminiConfig,
  runBlueprintAnalyze,
  runBlueprintRender,
  runFormFill,
  runImageBrush,
  runImageExtract,
  runLayerEdit,
  runPolishComposite,
  runStickerSheet,
  runSvgLayering,
  validateApiBaseUrl,
} from "./engines/gemini.mjs";
import {
  dehydrateLargeSvgAssets,
  externalizeInlineSvgRasters,
  extractSvgEmbeddedImage,
  hasUnresolvedLiveDefsUse,
  hasUntaggedExternalizedSvgAssets,
  hydrateExternalizedSvgAssets,
  inspectSvgDocument,
  patchSvgDocument,
  replaceSvgEmbeddedImage,
  sanitizeSvg,
  stripInternalSvgAttributes,
  unwrapDefsUsesServer,
} from "./engines/svg-dom.mjs";
import { inspectMp4Compatibility } from "./engines/media-verify.mjs";
import { resolveBgmTiming } from "./engines/bgm-timing.mjs";
import { readAudioPreviewChunk } from "./engines/audio-preview.mjs";
import { getRuntimeHealth, refreshRuntimeHealth } from "./engines/runtime-env.mjs";
import {
  buildSceneTimelineVideo,
  burnSubtitlesIntoVideo,
  compositeExtractProject,
  cropImageFile,
  rasterizeSvgToPng,
  renderBlueprintDiagramPng,
  renderParallaxVideo,
  sliceStickerSheet,
} from "./engines/compositor.mjs";
import { runGeminiTts, runLyriaMusic, resolveLyriaConfig, runMediaTranscribe, LYRIA_MODEL, LYRIA_MODELS, LEGACY_LYRIA_MODEL, TTS_VOICES } from "./engines/audio.mjs";
import { generateStudioVideo } from "./engines/video.mjs";
import {
  clearVertexTokenCache,
  normalizeVertexLocation,
  runInteractiveVertexAdcLogin,
  validateVertexProjectId,
} from "./engines/vertex-auth.mjs";
import {
  acquirePackLock,
  assertHardlinkCapableStorage,
  claimRevisionMarker,
  cleanupPreparedFlowPack,
  computePackTreeDigest,
  discoverFlowPacks,
  executeFlowPack,
  loadWorkflowState,
  MAX_AUDIT_PREVIEW_BYTES,
  mutateWorkflowState,
  preflightFlowPack,
  hasPlannedMusicModel,
  recordTrustedScript,
  saveWorkflowState,
  scaffoldFlowPack,
} from "./engines/workflows.mjs";
import {
  inspectFlowPackSource,
  inspectCommunityFlowPack,
  installFlowPack,
  loadPlazaCatalog,
  uninstallFlowPack,
} from "./engines/plaza.mjs";
import { previewRecipe, saveRecipe, portableSettings } from "./engines/flow-recipes.mjs";
import { createFlowStudio } from "./engines/flow-studio.mjs";
import { resultMonitor, trackMusic, trackOriginal } from "./engines/flow-background.mjs";
import { createUpdater } from "./engines/plugin-update.mjs";
import { createMacFlow } from "./engines/flow-mac.mjs";
import { checkDownloadFolder, macDownloads, windowsDownloads, linuxDownloads } from "./engines/flow-windows-downloads.mjs";
import { OriginalDownloadError } from "./engines/flow-download.mjs";
import { createWindowsFlowDriver } from "./engines/flow-windows.mjs";
import { createCdpFlowDriver } from "./engines/flow-cdp-driver.mjs";
import { createMusicCdp } from "./engines/flow-music-cdp.mjs";
import { createMusicMac } from "./engines/flow-music-mac.mjs";
import { createMusicEgo } from "./engines/flow-music-ego.mjs";
import { createBrowserBackendStore, createBrowserMultiplexer } from "./engines/flow-browser-backend.mjs";
import { createEdgeFlowDriver } from "./engines/flow-edge-driver.mjs";
import { createEgoFlowDriver, findEgoBrowser } from "./engines/flow-ego-driver.mjs";
import { accountBook } from "./engines/flow-account-book.mjs";
import { macProjectBookmark } from "./engines/flow-mac-start.mjs";
import { flowTasks, flowSetup } from "./engines/flow-tasks.mjs";
import { macReceipt } from "./engines/flow-receipt.mjs";
import { createGoogleAccount } from "./engines/google-account.mjs";
import { createFlowMusic } from "./engines/flow-music.mjs";
import { inspectMusic, openFlowMusic, saveEditRecord } from "./engines/music-file.mjs";
import { createFlowMusicImport, createFlowVideoImport, openGoogleFlow, commitFlowMp4, canImportFlowVideo } from "./engines/google-flow.mjs";
import { createFlowBrowser } from "./engines/flow-browser.mjs";
import { completeFlowImage } from "./engines/flow-image.mjs";
import { isFlagship, prepareFlagship } from "./engines/flagships.mjs";

const APP_URI = "ui://craft-flow/app.html";
const APP_MIME = "text/html;profile=mcp-app";
const MAX_ASSET_BYTES = 48 * 1024 * 1024;
// Consistent on-disk SVG ceiling enforced identically on save AND reopen (dehydrated before Stdio transfer)
const MAX_SVG_DISK_BYTES = 128 * 1024 * 1024;
// Safe inline Base64 upload ceiling (~8 MiB JSON-RPC frame, well below MCP StdioServerTransport's 10 MiB buffer limit!)
const MAX_INLINE_UPLOAD_BYTES = 6 * 1024 * 1024;

function computeUiBuildId() {
  try {
    const baseDir =
      typeof __dirname !== "undefined" ? __dirname : path.resolve(process.cwd(), "dist");
    const candidates = [
      process.env.CRAFT_FLOW_HTML,
      path.join(baseDir, "app.html"),
      path.join(baseDir, "..", "dist", "app.html"),
    ].filter(Boolean);
    for (const c of candidates) {
      if (fs.existsSync(c)) {
        return crypto.createHash("sha256").update(fs.readFileSync(c)).digest("hex").slice(0, 8);
      }
    }
  } catch {}
  return "dev";
}
const UI_BUILD_ID = computeUiBuildId();

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".cache",
  ".turbo",
  "dist",
  "build",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  ".system_generated",
]);

function expandHome(p) {
  if (!p || typeof p !== "string") return "";
  const trimmed = p.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/")) return path.join(os.homedir(), trimmed.slice(2));
  return trimmed;
}

function parseArgs(argv) {
  let dataDir =
    (process.env.CRAFT_FLOW_DATA_DIR && process.env.CRAFT_FLOW_DATA_DIR.trim()) ||
    path.join(os.homedir(), ".gemini", "antigravity", "plugin_data", "craft-flow");
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--data-dir=")) {
      dataDir = arg.slice("--data-dir=".length);
    } else if (arg === "--data-dir" && argv[i + 1]) {
      dataDir = argv[++i];
    }
  }
  return { dataDir: path.resolve(expandHome(dataDir)) };
}

const { dataDir: DATA_DIR } = parseArgs(process.argv);
const CONFIG_FILE = path.join(DATA_DIR, "config.json");
const googleAccount = createGoogleAccount(DATA_DIR);
const importFlowVideo = createFlowVideoImport();
const importFlowMusic = createFlowMusicImport();
function musicProject(projectId) {
  const project = resolveOrCreateProject(projectId, "audio");
  if (project.id !== projectId) throw new Error("请重新选择原工程。");
  return project;
}
const mediaMonitor=resultMonitor();
const musicMonitor=resultMonitor();
let activeMediaTarget = null;
let activeMusicTarget = null;
const shutdownAbortController = new AbortController();
let shuttingDown = false;
const pluginInfo = { name: "craft-flow", version: "0.7.0" };
let activeCalls = 0;
const activeCallPromises = new Set();
const updatePlugin = createUpdater({
  root: path.resolve(typeof __dirname === "string" ? __dirname : path.dirname(process.argv[1]), ".."),
  current: pluginInfo.version,
  dataDir: DATA_DIR,
  inUse: () => activeCalls > 0 || mediaMonitor.busy() || musicMonitor.busy(),
});
async function checkDesktopDownloads(signal) {
  const dir = bridgeFlow ? await bridgeFlow.downloadsDirectory(signal)
    : desktopFolders?.resolve() ?? path.join(os.homedir(), "Downloads");
  signal?.throwIfAborted();
  return checkDownloadFolder(dir);
}
const desktopReceipt=macReceipt(DATA_DIR,atomicWriteJson);
const tasks=flowTasks({directory:DATA_DIR,write:atomicWriteJson,receipt:desktopReceipt,
  mediaMonitor,musicMonitor,projects:listAllProjectIds,load:loadProject});
const linuxFolders = process.platform==="linux" ? linuxDownloads(DATA_DIR, atomicWriteJson) : null;
const linuxFlow = linuxFolders ? createCdpFlowDriver({ dataDir: DATA_DIR, folders: linuxFolders }) : null;
const flowStudio = createFlowStudio(DATA_DIR);
const windowsFolders=process.platform==="win32" ? windowsDownloads(DATA_DIR,atomicWriteJson) : null;
const windowsFlow=windowsFolders ? createWindowsFlowDriver({folders:windowsFolders}) : null;
const bridgeFlow=windowsFlow || linuxFlow;
const desktopFolders=windowsFolders || linuxFolders || (process.platform==="darwin" ? macDownloads(DATA_DIR,atomicWriteJson) : null);
const folderActions=windowsFolders ? ["windowsPickDownloads","windowsResetDownloads"] :
  linuxFolders ? ["linuxPickDownloads","linuxResetDownloads"] :
  desktopFolders ? ["macPickDownloads","macResetDownloads"] : [];
const desktopCommon = {
  book: accountBook(DATA_DIR, atomicWriteJson),
  bookmark: macProjectBookmark(DATA_DIR, atomicWriteJson),
  receipt: desktopReceipt,
};
const chromeDriver = createMacFlow({
  folders: bridgeFlow ? undefined : desktopFolders,
  preflight: checkDesktopDownloads,
  ...bridgeFlow,
  ...desktopCommon,
});
const browserBackendStore = process.platform === "darwin" ? createBrowserBackendStore(DATA_DIR, atomicWriteJson) : null;
const edgeTransport = browserBackendStore ? createEdgeFlowDriver({ dataDir: DATA_DIR }) : null;
const egoTransport = browserBackendStore ? createEgoFlowDriver() : null;
const desktopDriver = browserBackendStore ? createBrowserMultiplexer({
  store: browserBackendStore,
  onSwitch: () => requestMusic?.reset?.(),
  switchBlocked: () => musicMonitor.busy() || requestMusic.busy(),
  drivers: {
    chrome: chromeDriver,
    edge: createMacFlow({
      folders: desktopFolders,
      preflight: checkDesktopDownloads,
      run: edgeTransport.run,
      open: edgeTransport.open,
      ...desktopCommon,
    }),
    "ego-lite": createMacFlow({
      folders: desktopFolders,
      run: egoTransport.run,
      open: egoTransport.open,
      directDownload: true,
      ...desktopCommon,
    }),
  },
}) : chromeDriver;
const desktopFlow={...desktopDriver,async request(args,options){
  try{
    const result=await desktopDriver.request(args,options);
    tasks.note(args,result);
    return result;
  }catch(error){
    if(["generate","macTrack","macCollect","macImport","macRecover","latest"].includes(args.action))tasks.failure(args,error);
    throw error;
  }
}};
const macMusicDriver = browserBackendStore ? createMusicMac() : null;
const egoMusicDriver = browserBackendStore ? createMusicEgo() : null;
async function resolveMacMusicBackend(signal) {
  if (!browserBackendStore) return "chrome";
  const current = desktopDriver.getBackend();
  if (
    current === "chrome" &&
    !browserBackendStore.hasExplicit() &&
    !desktopDriver.active() &&
    !getRuntimeHealth().chromePath &&
    findEgoBrowser()
  ) {
    await desktopDriver.statuses(signal);
    return desktopDriver.getBackend();
  }
  return current;
}
const requestMusic = createFlowMusic({
  directory: DATA_DIR,
  driver: linuxFlow
    ? createMusicCdp({ cdp: linuxFlow })
    : browserBackendStore
      ? (req, signal, arm) => (desktopDriver.getBackend() === "ego-lite" ? egoMusicDriver : macMusicDriver)(req, signal, arm)
      : undefined,
  directDownload: browserBackendStore ? () => desktopDriver.getBackend() === "ego-lite" : false,
  verifyProject: musicProject,
  downloads: checkDesktopDownloads,
  preflight: checkDesktopDownloads,
  save(projectId, result, title, musicJobId) {
    const project = musicProject(projectId);
    const found = project.audioTracks?.find(track => track.musicJobId === musicJobId);
    if (found) return { audio: found, project };
    const saved=storeAudioTrack(project, result, { kind: "music", title, imported: true, musicJobId });
    tasks.record(projectId,"music","saved");
    return saved;
  },
});
async function studioMusic(args,signal){
  try{
    // Discover a fallback before acquiring the music lock. Once in flight,
    // the same backend handles approval, send, polling and download.
    if (browserBackendStore && args.action !== "forget") await resolveMacMusicBackend(signal);
    const result=await requestMusic(args,signal);
    tasks.note({...args,mode:"music"},result);
    return result;
  }catch(error){
    if(["confirmSend","collect","collectExisting"].includes(args.action))tasks.failure({...args,mode:"music"},error);
    throw error;
  }
}
const checkSetup=signal=>flowSetup({platform:process.platform,support:desktopFlow.support,
  downloads:checkDesktopDownloads,health:getRuntimeHealth,video:canImportFlowVideo},signal);
const flowBrowser = createFlowBrowser();
const INDEX_FILE = path.join(DATA_DIR, "index.json");
const INGREDIENTS_FILE = path.join(DATA_DIR, "ingredients.json");
const PROJECTS_DIR = path.join(DATA_DIR, "projects");
const EXPORTS_DIR = path.join(DATA_DIR, "exports");

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function atomicWriteJson(filePath, data, mode, { preCommitCheck = null } = {}) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", {
      encoding: "utf8",
      ...(mode ? { mode } : {}),
    });
    if (typeof preCommitCheck === "function") preCommitCheck();
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
}

async function acquireLockAsync(baseDir, slug, { maxWaitMs = 2500, stepMs = 15 } = {}) {
  const deadline = Date.now() + maxWaitMs;
  while (true) {
    try {
      return acquirePackLock(baseDir, slug);
    } catch (err) {
      if (err?.code === "PACK_LOCKED" && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, stepMs));
        continue;
      }
      throw err;
    }
  }
}

function loadIndex({ strict = false } = {}) {
  try {
    const raw = fs.readFileSync(INDEX_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return {
        activeProjectId: parsed.activeProjectId || null,
        projectIds: Array.isArray(parsed.projectIds) ? parsed.projectIds : [],
        recentDirs: Array.isArray(parsed.recentDirs) ? parsed.recentDirs : [],
      };
    }
    if (strict) {
      throw new Error("工程索引文件内容无效（非 JSON 对象）");
    }
  } catch (err) {
    if (err?.code === "ENOENT") {
      return { activeProjectId: null, projectIds: [], recentDirs: [] };
    }
    if (strict) {
      throw new Error(`读取工程索引失败（${err?.message || err}），已中止写入以防丢失其他工程记录。`);
    }
  }
  return { activeProjectId: null, projectIds: [], recentDirs: [] };
}

function saveIndex(idx, { preCommitCheck = null } = {}) {
  atomicWriteJson(INDEX_FILE, idx, undefined, { preCommitCheck });
}

function mutateIndex(mutatorFn) {
  ensureDir(DATA_DIR);
  const releaseIndexLock = acquirePackLock(DATA_DIR, "projects-index");
  const assertOwned = () => {
    if (!releaseIndexLock.isStillHeld()) {
      const err = new Error("工程索引锁已失效，已中止写入以防并发覆盖。");
      err.code = "PACK_LOCKED";
      throw err;
    }
  };
  try {
    const idx = loadIndex({ strict: true });
    mutatorFn(idx);
    assertOwned();
    saveIndex(idx, { preCommitCheck: assertOwned });
    return idx;
  } finally {
    releaseIndexLock();
  }
}

function loadIngredients({ strict = false } = {}) {
  try {
    const parsed = JSON.parse(fs.readFileSync(INGREDIENTS_FILE, "utf8"));
    if (!Array.isArray(parsed) || parsed.some(item => !item || typeof item !== "object" || Array.isArray(item))) {
      throw new Error("素材列表格式无效");
    }
    return parsed;
  } catch (err) {
    if (strict && err.code !== "ENOENT") {
      throw new Error(`无法读取参考素材库（${err.message}），保留原有 ingredients.json，已停止写入。`);
    }
  }
  return [];
}

function assertStudioStorageReady(targetProjectId = null) {
  assertHardlinkCapableStorage(DATA_DIR);
  if (fs.existsSync(PROJECTS_DIR)) {
    assertHardlinkCapableStorage(PROJECTS_DIR);
  }
  let candidateId =
    typeof targetProjectId === "string" && targetProjectId.trim() ? targetProjectId.trim() : null;
  if (!candidateId) {
    const idx = loadIndex();
    candidateId = idx.activeProjectId || (Array.isArray(idx.projectIds) ? idx.projectIds[0] : null) || null;
  }
  if (candidateId && VALID_PROJECT_ID_RE.test(candidateId)) {
    const pDir = projectDir(candidateId);
    if (fs.existsSync(pDir)) {
      assertHardlinkCapableStorage(pDir);
    }
  }
}

function saveIngredients(list, { preCommitCheck = null } = {}) {
  assertStudioStorageReady();
  atomicWriteJson(INGREDIENTS_FILE, list, undefined, { preCommitCheck });
  return list;
}

function mutateIngredients(mutatorFn) {
  assertStudioStorageReady();
  const releaseIngLock = acquirePackLock(DATA_DIR, "ingredients");
  const assertOwned = () => {
    if (!releaseIngLock.isStillHeld()) {
      const err = new Error("参考素材库锁已失效，已中止写入以防并发覆盖。");
      err.code = "PACK_LOCKED";
      throw err;
    }
  };
  try {
    const list = loadIngredients({ strict: true });
    const result = mutatorFn(list);
    const next = Array.isArray(result) ? result : list;
    assertOwned();
    saveIngredients(next, { preCommitCheck: assertOwned });
    return next;
  } finally {
    releaseIngLock();
  }
}

function getActiveIngredients(useIngredients = true) {
  if (!useIngredients) return [];
  return loadIngredients().filter((i) => i.active && i.path && fs.existsSync(i.path)).slice(0, 14);
}

const VALID_PROJECT_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;
const ALLOWED_MEDIA_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".svg",
  ".mp4",
  ".m4v",
  ".mov",
  ".webm",
  ".mp3",
  ".mpeg",
  ".wav",
]);

function assertValidProjectId(projectId) {
  const s = typeof projectId === "string" ? projectId.trim() : "";
  if (!VALID_PROJECT_ID_RE.test(s)) {
    throw new Error(`无效的工程 ID：${String(projectId || "(空)")}`);
  }
  return s;
}

function projectDir(projectId) {
  const safe = assertValidProjectId(projectId);
  const full = path.join(PROJECTS_DIR, safe);
  if (path.dirname(full) !== PROJECTS_DIR) {
    throw new Error(`非法工程目录路径：${safe}`);
  }
  return full;
}

function projectFile(projectId) {
  return path.join(projectDir(projectId), "project.json");
}

function collectReferencedAssetPaths() {
  const allowed = new Set();
  const add = (p) => {
    if (!p || typeof p !== "string") return;
    try {
      const abs = path.resolve(expandHome(p));
      allowed.add(abs);
      if (fs.existsSync(abs)) allowed.add(fs.realpathSync(abs));
    } catch {}
  };
  for (const ing of loadIngredients()) add(ing?.path);
  for (const id of listAllProjectIds()) {
    const p = loadProject(id);
    if (!p) continue;
    add(p.sourceImagePath);
    add(p.svgPath);
    add(p.svgPreviewPath);
    add(p.polishedPath);
    add(p.latestPreviewPath);
    add(p.stickerSheetPath);
    add(p.formFillPath);
    add(p.brushBasePath);
    add(p.brushResultPath);
    if (p.blueprint) {
      add(p.blueprint.sourcePath);
      add(p.blueprint.diagramPath);
      add(p.blueprint.renderedPath);
    }
    for (const l of p.layers || []) {
      add(l?.path);
      for (const h of l?.history || []) add(h);
    }
    for (const s of p.stickers || []) add(s?.path);
    for (const v of p.parallaxVideos || []) add(v?.path);
    for (const v of p.videoClips || []) {
      add(v?.path);
      add(v?.keyframePath);
    }
    for (const a of p.audioTracks || []) add(a?.path);
    if (p.timeline) {
      add(p.timeline.bgmPath);
      add(p.timeline.voicePath);
      add(p.timeline.renderedPath);
      add(p.timeline.captionedPath);
      for (const c of p.timeline.clips || []) add(c?.path);
    }
    for (const r of p.workflowRuns || []) {
      add(r?.previewImagePath);
      add(r?.videoPath);
      for (const o of r?.outputs || []) add(o?.path);
    }
    for (const e of p.latestExports || []) add(e?.path);
  }
  return allowed;
}

function sanitizeCanvasBg(raw, fallback = "#0d0e12") {
  const s = String(raw || "").trim();
  if (!s) return fallback;
  if (
    /^(?:transparent|#[0-9a-fA-F]{3,8}|rgba?\(\s*[\d.,%\s/]+\)|hsla?\(\s*[\d.,%\s/deg]+\)|[a-zA-Z]{3,20})$/.test(s)
  ) {
    return s;
  }
  return fallback;
}

function isAllowedAssetPath(absPath, { includeProjects = true } = {}) {
  if (!absPath) return false;
  let exists = false;
  try {
    fs.statSync(absPath);
    exists = true;
  } catch (err) {
    if (err?.code === "ENOENT" || err?.code === "ENOTDIR") return false;
    throw new Error(`无法读取素材路径元数据（${err?.message || err}），已中止操作以防素材丢失。`);
  }
  if (!exists) return false;
  const ext = path.extname(absPath).toLowerCase();
  if (!ALLOWED_MEDIA_EXTS.has(ext)) return false;
  let realPath;
  try {
    realPath = fs.realpathSync(absPath);
  } catch (err) {
    if (err?.code === "ENOENT" || err?.code === "ENOTDIR") return false;
    throw new Error(`无法解析素材真实路径（${err?.message || err}），已中止操作以防素材丢失。`);
  }

  // Always allow media files inside Craft Flow's managed subdirs (never config.json / index.json)
  const managedRoots = [PROJECTS_DIR, EXPORTS_DIR, path.join(DATA_DIR, "uploads"), path.join(DATA_DIR, "ingredients")];
  for (const root of managedRoots) {
    let realRoot;
    try {
      realRoot = fs.realpathSync(root);
    } catch (err) {
      if (err?.code === "ENOENT" || err?.code === "ENOTDIR") {
        realRoot = path.resolve(root);
      } else {
        throw new Error(`无法校验受管素材目录路径（${err?.message || err}），已中止操作以防素材丢失。`);
      }
    }
    if (realPath.startsWith(realRoot + path.sep)) return true;
  }

  // Allow files inside recently scanned / quick browser directories (fail-closed on EIO / EACCES!)
  const idx = loadIndex({ strict: true });
  for (const dir of idx.recentDirs || []) {
    if (!dir) continue;
    const absDir = path.resolve(expandHome(dir));
    let realRoot;
    try {
      realRoot = fs.realpathSync(absDir);
    } catch (err) {
      if (err?.code === "ENOENT" || err?.code === "ENOTDIR") continue;
      throw new Error(`无法校验最近访问目录路径（${err?.message || err}），已中止操作以防素材丢失。`);
    }
    if (realPath.startsWith(realRoot + path.sep)) return true;
  }
  const defaultQuickDirs = [
    process.cwd(),
    path.join(os.homedir(), "Desktop"),
    path.join(os.homedir(), "Downloads"),
    EXPORTS_DIR,
  ];
  for (const dir of defaultQuickDirs) {
    if (!dir || dir === path.parse(dir).root || dir === os.homedir()) continue;
    const absDir = path.resolve(expandHome(dir));
    let realRoot;
    try {
      realRoot = fs.realpathSync(absDir);
    } catch (err) {
      if (err?.code === "ENOENT" || err?.code === "ENOTDIR") continue;
      if ((err?.code === "EACCES" || err?.code === "EPERM") && !realPath.startsWith(absDir + path.sep)) continue;
      throw new Error(`无法校验常用素材目录路径（${err?.message || err}），已中止操作以防素材丢失。`);
    }
    if (realPath.startsWith(realRoot + path.sep)) return true;
  }

  if (!includeProjects) return false;
  // Allow any file explicitly referenced by an existing server-managed project or ingredient
  const referenced = collectReferencedAssetPaths();
  return referenced.has(absPath) || referenced.has(realPath);
}

function isInsideOtherProjectDir(absPath, targetProjDir) {
  if (!absPath || !targetProjDir) return false;
  const resolveStrictPath = (p) => {
    const resolved = path.resolve(p);
    try {
      return fs.realpathSync(resolved);
    } catch (err) {
      if (err?.code === "ENOENT" || err?.code === "ENOTDIR") {
        return resolved;
      }
      throw new Error(`无法判定素材路径归属（${err?.message || err}），已拒绝不安全保存。`);
    }
  };
  const realProjects = resolveStrictPath(PROJECTS_DIR);
  const realTarget = resolveStrictPath(targetProjDir);
  const realAbs = resolveStrictPath(absPath);
  return realAbs.startsWith(realProjects + path.sep) && !realAbs.startsWith(realTarget + path.sep);
}

function pathsEqual(a, b) {
  if (!a || !b) return false;
  const pa = path.resolve(a);
  const pb = path.resolve(b);
  if (pa === pb) return true;
  try {
    if (fs.existsSync(pa) && fs.existsSync(pb)) {
      return fs.realpathSync(pa) === fs.realpathSync(pb);
    }
  } catch {}
  return false;
}

function sanitizeClientPathField(incomingVal, existingVal, targetProjDir = null) {
  if (!incomingVal || typeof incomingVal !== "string") return incomingVal ?? null;
  if (incomingVal === existingVal) {
    if (targetProjDir && isInsideOtherProjectDir(existingVal, targetProjDir)) {
      return localizeProjectAsset(targetProjDir, existingVal, "ref", { strict: true });
    }
    return existingVal;
  }
  const abs = path.resolve(expandHome(incomingVal));
  if (isAllowedAssetPath(abs, { includeProjects: false })) {
    if (targetProjDir && isInsideOtherProjectDir(abs, targetProjDir)) {
      return localizeProjectAsset(targetProjDir, abs, "ref", { strict: true });
    }
    return abs;
  }
  return existingVal ?? null;
}

function sanitizeIncomingProjectFromClient(incoming, existing) {
  const clean = { ...incoming };
  const targetProjDir = existing?.id ? projectDir(existing.id) : null;
  clean.canvasBg = sanitizeCanvasBg(incoming.canvasBg, existing?.canvasBg || "#0d0e12");
  // NEVER trust client-supplied svgPath or external sync SHAs; preserve strictly from server disk state!
  clean.svgPath = existing?.svgPath || null;
  clean.externalSvgSyncedSha = existing?.externalSvgSyncedSha ?? null;
  clean.internalSvgSyncedSha = existing?.internalSvgSyncedSha ?? null;

  const topPathFields = [
    "sourceImagePath",
    "latestPreviewPath",
    "polishedPath",
    "svgPreviewPath",
    "stickerSheetPath",
    "formFillPath",
    "brushBasePath",
    "brushResultPath",
  ];
  for (const f of topPathFields) {
    clean[f] = sanitizeClientPathField(incoming[f], existing?.[f] ?? null, targetProjDir);
  }

  if (Array.isArray(incoming.layers)) {
    const existingById = new Map((existing?.layers || []).map((l) => [l.id, l]));
    clean.layers = incoming.layers.map((l) => {
      if (!l || typeof l !== "object") return l;
      const prev = existingById.get(l.id);
      return {
        ...l,
        path: sanitizeClientPathField(l.path, prev?.path ?? null, targetProjDir),
        originalPath: sanitizeClientPathField(l.originalPath, prev?.originalPath ?? null, targetProjDir),
        // Server-owned edit history: client autosave can NEVER inject arbitrary file paths into history!
        history: Array.isArray(prev?.history) ? prev.history : [],
      };
    });
  }

  // Server-owned artifact collections: preserve strictly from disk so client saves cannot smuggle paths into asset allowlist!
  for (const serverOwnedArr of ["stickers", "parallaxVideos", "videoClips", "audioTracks", "workflowRuns", "latestExports"]) {
    clean[serverOwnedArr] = Array.isArray(existing?.[serverOwnedArr]) ? existing[serverOwnedArr] : [];
  }

  if (incoming.timeline && typeof incoming.timeline === "object") {
    const prevTl = existing?.timeline || {};
    const prevClipsById = new Map((prevTl.clips || []).map((c) => [c.id, c]));
    clean.timeline = {
      ...incoming.timeline,
      bgmPath: sanitizeClientPathField(incoming.timeline.bgmPath, prevTl.bgmPath ?? null, targetProjDir),
      voicePath: sanitizeClientPathField(incoming.timeline.voicePath, prevTl.voicePath ?? null, targetProjDir),
      renderedPath: sanitizeClientPathField(incoming.timeline.renderedPath, prevTl.renderedPath ?? null, targetProjDir),
      captionedPath: sanitizeClientPathField(incoming.timeline.captionedPath, prevTl.captionedPath ?? null, targetProjDir),
      srtPath: sanitizeClientPathField(incoming.timeline.srtPath, prevTl.srtPath ?? null, targetProjDir),
      clips: Array.isArray(incoming.timeline.clips)
        ? incoming.timeline.clips.map((c) => {
            if (!c || typeof c !== "object") return c;
            const prevClip = prevClipsById.get(c.id);
            return { ...c, path: sanitizeClientPathField(c.path, prevClip?.path ?? null, targetProjDir) };
          })
        : [],
    };
  }

  if (incoming.blueprint && typeof incoming.blueprint === "object") {
    const prevBp = existing?.blueprint || {};
    clean.blueprint = {
      ...incoming.blueprint,
      blueprintId: prevBp.blueprintId || incoming.blueprint.blueprintId || null,
      sourcePath: sanitizeClientPathField(incoming.blueprint.sourcePath, prevBp.sourcePath ?? null, targetProjDir),
      diagramPath: sanitizeClientPathField(incoming.blueprint.diagramPath, prevBp.diagramPath ?? null, targetProjDir),
      renderedPath: sanitizeClientPathField(incoming.blueprint.renderedPath, prevBp.renderedPath ?? null, targetProjDir),
    };
  }

  return clean;
}

function pruneProjectPreBackups(projId, keepMax = 10) {
  try {
    const dir = projectDir(projId);
    if (!fs.existsSync(dir)) return;
    const backups = fs
      .readdirSync(dir)
      .filter((n) => n.startsWith("project.pre-") && n.endsWith(".json"))
      .map((n) => ({ name: n, full: path.join(dir, n), mtimeMs: fs.statSync(path.join(dir, n)).mtimeMs }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const stale of backups.slice(keepMax)) {
      try {
        fs.rmSync(stale.full, { force: true });
      } catch {}
    }
  } catch {}
}

function loupeHint(imagePaths = []) {
  const unique = [...new Set((imagePaths || []).filter((p) => p && fs.existsSync(p)))];
  if (unique.length < 2) return "";
  return `\n> 💡 已产出 ${unique.length} 张可对比图片；若已安装兄弟插件 **Craft Loupe**，可直接调用 \`open_review\` 打开这些路径做并排盲评或红框批注。`;
}

function hydrateProjectDefaults(p) {
  if (!p || typeof p !== "object") return null;
  const hydrated = {
    rev: 1,
    layers: [],
    latestExports: [],
    stickers: [],
    stickerSheetPath: null,
    formFillPath: null,
    formFillText: "TOMATO",
    formFillMaterial: "glossy ripe red heirloom tomatoes with green stems",
    brushResultPath: null,
    brushBasePath: null,
    blueprint: null,
    parallaxVideos: [],
    videoClips: [],
    audioTracks: [],
    workflowRuns: [],
    timeline: {
      clips: [],
      bgmPath: null,
      bgmVolume: 0.28,
      voicePath: null,
      voiceVolume: 1.0,
      transitionSec: 0.4,
      renderedPath: null,
    },
    ...p,
  };
  if (!Number.isInteger(hydrated.rev) || hydrated.rev < 1) hydrated.rev = 1;
  // Backward-compatibility recovery for projects affected by the old nb3.stickers object write bug
  if (hydrated.stickers && !Array.isArray(hydrated.stickers)) {
    hydrated.stickers = Array.isArray(hydrated.stickers.stickers) ? hydrated.stickers.stickers : [];
  }
  return hydrated;
}

function loadProject(projectId, { strict = false } = {}) {
  if (!projectId || !VALID_PROJECT_ID_RE.test(String(projectId).trim())) return null;
  const f = projectFile(projectId);
  try {
    const raw = fs.readFileSync(f, "utf8");
    return hydrateProjectDefaults(JSON.parse(raw));
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    if (strict) {
      throw new Error(`读取工程「${projectId}」元数据失败（${err?.message || err}），已中止操作以防覆盖现有工程。`);
    }
  }
  return null;
}

function resolveOrCreateProject(projectId, fallbackMode = "extract", fallbackTitle = "Craft Flow 工程") {
  if (typeof projectId === "string" && projectId.trim()) {
    const p = loadProject(projectId.trim());
    if (!p) {
      const avail = loadIndex().projectIds.slice(0, 6).join(", ") || "（暂无）";
      throw new Error(`找不到指定工程「${projectId}」（不会静默覆盖其他工程）。可用工程 ID：${avail}`);
    }
    assertStudioStorageReady(p.id);
    return p;
  }
  const idx = loadIndex();
  if (idx.activeProjectId) {
    const p = loadProject(idx.activeProjectId);
    if (p) {
      assertStudioStorageReady(p.id);
      return p;
    }
  }
  const fresh = createEmptyProject({ title: fallbackTitle, mode: fallbackMode });
  saveProject(fresh, true);
  return fresh;
}

function resolveActiveProject(projectId) {
  if (typeof projectId === "string" && projectId.trim()) {
    const p = loadProject(projectId.trim());
    if (!p) {
      const avail = loadIndex().projectIds.slice(0, 6).join(", ") || "（暂无）";
      throw new Error(`找不到指定工程「${projectId}」。可用工程 ID：${avail}`);
    }
    return p;
  }
  const idx = loadIndex();
  if (idx.activeProjectId) {
    const p = loadProject(idx.activeProjectId);
    if (p) return p;
  }
  for (const id of idx.projectIds || []) {
    const p = loadProject(id);
    if (p) return p;
  }
  throw new Error("No active Craft Flow project. Call open_studio or a generation tool first.");
}

function listAllProjectIds() {
  const idx = loadIndex();
  const seen = new Set();
  const ordered = [];
  for (const id of idx.projectIds || []) {
    if (typeof id === "string" && id && !seen.has(id)) {
      seen.add(id);
      ordered.push(id);
    }
  }
  try {
    if (fs.existsSync(PROJECTS_DIR)) {
      for (const ent of fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })) {
        if (!ent.isDirectory() || ent.name.startsWith(".") || seen.has(ent.name)) continue;
        if (!/^[a-zA-Z0-9_-]{3,80}$/.test(ent.name)) continue;
        if (fs.existsSync(path.join(PROJECTS_DIR, ent.name, "project.json"))) {
          seen.add(ent.name);
          ordered.push(ent.name);
        }
      }
    }
  } catch {}
  return ordered;
}

function setActiveProjectId(projectId) {
  if (!projectId) return;
  assertValidProjectId(projectId);
  mutateIndex((idx) => {
    idx.projectIds = [projectId, ...idx.projectIds.filter((id) => id !== projectId)];
    idx.activeProjectId = projectId;
  });
}

function atomicWriteFileBuf(destPath, buf, { preCommitCheck = null } = {}) {
  ensureDir(path.dirname(destPath));
  const tmp = path.join(path.dirname(destPath), `.cf-tmp-${crypto.randomBytes(5).toString("hex")}`);
  try {
    fs.writeFileSync(tmp, buf);
    if (typeof preCommitCheck === "function") preCommitCheck();
    fs.renameSync(tmp, destPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
}

/**
 * ENOSPC-safe & crash-safe transactional file replacement (fail-closed hardlink requirement):
 * Stages nextBuf to tmp, preserves any existing file as a zero-data-block sibling hardlink backup
 * WITHOUT ever vacating destPath, then atomically swaps tmp into destPath via renameSync!
 * Filesystems without hardlink support fail closed with UNSUPPORTED_STORAGE before touching destPath.
 */
function beginZeroSpaceFileTx(destPath, nextBuf, { preCommitCheck = null } = {}) {
  ensureDir(path.dirname(destPath));
  const rand = crypto.randomBytes(5).toString("hex");
  const tmpPath = path.join(path.dirname(destPath), `.cf-tx-tmp-${process.pid}-${rand}`);
  const bakPath = path.join(path.dirname(destPath), `.cf-tx-bak-${process.pid}-${rand}`);
  const existedBefore = fs.existsSync(destPath);
  let hasBackup = false;
  let swapped = false;

  try {
    fs.writeFileSync(tmpPath, nextBuf);
    if (typeof preCommitCheck === "function") preCommitCheck();
    if (existedBefore) {
      if (typeof fs.linkSync !== "function") {
        const err = new Error(
          `当前工程目录（${path.dirname(destPath)}）不支持 POSIX 硬链接，已 fail-closed 拒绝替换写入以防崩溃时丢失原工程。`
        );
        err.code = "UNSUPPORTED_STORAGE";
        throw err;
      }
      try {
        fs.linkSync(destPath, bakPath);
        hasBackup = true;
      } catch (linkErr) {
        if (["ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EXDEV", "EPERM"].includes(linkErr?.code)) {
          const err = new Error(
            `当前工程目录（${path.dirname(destPath)}）所在文件系统不支持 POSIX 硬链接（${linkErr.code}），已 fail-closed 拒绝替换写入以防崩溃时丢失原工程。请将 --data-dir / CRAFT_FLOW_DATA_DIR 置于本地 APFS / ext4 / NTFS 磁盘。`
          );
          err.code = "UNSUPPORTED_STORAGE";
          throw err;
        }
        throw linkErr;
      }
      fs.renameSync(tmpPath, destPath);
      swapped = true;
    } else {
      fs.renameSync(tmpPath, destPath);
      swapped = true;
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    if (hasBackup && !swapped) {
      try {
        if (fs.existsSync(bakPath)) fs.unlinkSync(bakPath);
      } catch {}
    }
    throw err;
  }

  return {
    commit() {
      if (hasBackup) {
        try {
          if (fs.existsSync(bakPath)) fs.unlinkSync(bakPath);
        } catch {}
        hasBackup = false;
      }
    },
    rollback() {
      if (!swapped) return;
      if (existedBefore && hasBackup) {
        // Zero-allocation atomic restore — succeeds even under sustained ENOSPC!
        fs.renameSync(bakPath, destPath);
        hasBackup = false;
        swapped = false;
      } else if (!existedBefore) {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
        swapped = false;
      }
    },
  };
}

const MAX_SVG_WIRE_BYTES = 7_500_000;
const MAX_SINGLE_SVG_ASSET_BYTES = MAX_INLINE_UPLOAD_BYTES; // 6 MiB raw (~8 MiB base64) so studio_load_asset ALWAYS stays below MCP SDK's 10 MiB ReadBuffer!
const MAX_STDIO_RAW_ASSET_BYTES = 6_800_000; // ~9.07 MiB base64 + JSON envelope < 10 MiB Stdio ReadBuffer

/**
 * Resolve hydrated externalized assets + auto-cache inline raster <image> elements into
 * projDir/svg_assets/ (coupled to the 7.5 MB MCP Stdio wire budget AND 6 MiB single-asset limit!)
 * so EVERY saved/imported/generated/re-imported SVG is GUARANTEED to reopen cleanly over Stdio!
 */
function prepareProjectSvgForDisk(svgXml, pDir) {
  ensureDir(pDir);
  const realProjDir = fs.realpathSync(pDir);
  const hydrated = hydrateExternalizedSvgAssets(sanitizeSvg(svgXml), (rawAssetPath, expectedSha) => {
    const absAsset = path.resolve(pDir, expandHome(rawAssetPath));
    if (!fs.existsSync(absAsset)) return null;
    const lst = fs.lstatSync(absAsset);
    if (lst.isSymbolicLink() || !lst.isFile()) return null;
    const realAsset = fs.realpathSync(absAsset);
    if (!realAsset.startsWith(realProjDir + path.sep)) {
      throw new Error(`安全拦截：SVG 外置图片必须位于当前工程目录内（${path.basename(absAsset)}）。`);
    }
    const assetBuf = fs.readFileSync(realAsset);
    if (assetBuf.length > MAX_SINGLE_SVG_ASSET_BYTES) {
      throw new Error(
        `SVG 单张外置图片（${(assetBuf.length / 1024 / 1024).toFixed(1)} MB）超过 6 MB 单帧传输安全上限，无法在 MCP Stdio 10 MiB 通道中安全重载，请先压缩图片。`
      );
    }
    const actualSha = crypto.createHash("sha256").update(assetBuf).digest("hex");
    const cleanExpected = String(expectedSha || "").trim().toLowerCase();
    const base = path.basename(realAsset);
    const fnHashMatch =
      base.match(/^svg_img_([0-9a-f]{16,64})\.[a-z0-9]+$/i) ||
      base.match(/_([0-9a-f]{16})_[a-z0-9]+\.[a-z0-9]+$/i);
    if (cleanExpected) {
      if (actualSha !== cleanExpected) {
        throw new Error(
          `安全拦截：SVG 外置图片缓存（${base}）内容与预期 SHA-256 摘要不符，已中止保存以免静默替换原图。`
        );
      }
    } else if (fnHashMatch) {
      if (!actualSha.startsWith(fnHashMatch[1].toLowerCase())) {
        throw new Error(
          `安全拦截：SVG 外置图片缓存（${base}）内容与文件名摘要不符，已中止保存以免静默替换原图。`
        );
      }
    } else {
      throw new Error(
        `安全拦截：SVG 外置图片占位符（${base}）缺少内容摘要校验标识（data-cf-asset-sha），已拒绝水合以免替换原图。`
      );
    }
    const verified = detectVerifiedImageSignature(assetBuf, getMimeByPath(realAsset));
    if (!verified || verified.mimeType === "image/svg+xml") {
      throw new Error(`SVG 外置图片格式校验失败：${path.basename(absAsset)}`);
    }
    return `data:${verified.mimeType};base64,${assetBuf.toString("base64")}`;
  });

  const assetsDir = path.join(pDir, "svg_assets");
  const persistRaster = ({ mimeType, base64, existingPath, existingSha }) => {
    const rasterBuf = Buffer.from(base64, "base64");
    if (rasterBuf.length > MAX_SINGLE_SVG_ASSET_BYTES) {
      throw new Error(
        `SVG 单张内嵌图片（${(rasterBuf.length / 1024 / 1024).toFixed(1)} MB）超过 6 MB 单帧传输安全上限（Base64 将突破 MCP Stdio 10 MiB 缓冲），已拒绝保存以免工程无法重载，请压缩该图片后重试。`
      );
    }
    const verified = detectVerifiedImageSignature(rasterBuf, mimeType);
    if (!verified || verified.mimeType === "image/svg+xml") return null;
    const fullSha = crypto.createHash("sha256").update(rasterBuf).digest("hex");
    const cleanExpectedSha = String(existingSha || "").trim().toLowerCase();
    if (cleanExpectedSha && fullSha !== cleanExpectedSha) {
      throw new Error(
        `安全拦截：SVG 内嵌图片像素摘要与已绑定的 data-cf-asset-sha 不一致（预期 ${cleanExpectedSha.slice(0, 12)}…，实际 ${fullSha.slice(0, 12)}…），已中止保存以免静默替换原图。`
      );
    }
    if (existingPath) {
      try {
        const absEx = path.resolve(pDir, expandHome(existingPath));
        if (fs.existsSync(absEx) && !fs.lstatSync(absEx).isSymbolicLink()) {
          const realEx = fs.realpathSync(absEx);
          if (realEx.startsWith(realProjDir + path.sep)) {
            const exSha = crypto.createHash("sha256").update(fs.readFileSync(realEx)).digest("hex");
            if (exSha === fullSha) return { path: realEx, sha256: fullSha };
          }
        }
      } catch {}
    }
    ensureDir(assetsDir);
    let dest = path.join(assetsDir, `svg_img_${fullSha.slice(0, 16)}${verified.ext}`);
    if (fs.existsSync(dest)) {
      const existingSha = crypto.createHash("sha256").update(fs.readFileSync(dest)).digest("hex");
      if (existingSha !== fullSha) {
        dest = path.join(assetsDir, `svg_img_${fullSha}${verified.ext}`);
      }
    }
    if (!fs.existsSync(dest)) {
      atomicWriteFileBuf(dest, rasterBuf);
    }
    return { path: fs.realpathSync(dest), sha256: fullSha };
  };

  // Couple externalization threshold directly to the 7.5 MB wire budget:
  // start at 131 KB per raster; if many smaller PNGs still push dehydrated SVG over 7.5 MB,
  // progressively externalize smaller rasters down to 0 bytes so ANY saved SVG can ALWAYS reopen!
  let tagged = hydrated;
  const thresholds = [131_072, 16_384, 2_048, 0];
  for (let i = 0; i < thresholds.length; i++) {
    tagged = externalizeInlineSvgRasters(tagged, persistRaster, { minHrefChars: thresholds[i] });
    const wireCheck = dehydrateLargeSvgAssets(tagged, MAX_SVG_WIRE_BYTES);
    if (Buffer.byteLength(wireCheck, "utf8") <= MAX_SVG_WIRE_BYTES) {
      break;
    }
  }

  const finalSvgText = sanitizeSvg(tagged);
  const finalSvgBytes = Buffer.byteLength(finalSvgText, "utf8");
  if (finalSvgBytes > MAX_SVG_DISK_BYTES) {
    throw new Error(
      `SVG 完整体积（${(finalSvgBytes / 1024 / 1024).toFixed(1)} MB）超过 ${Math.round(MAX_SVG_DISK_BYTES / 1024 / 1024)} MB 工程上限，已拒绝保存以确保工程可正常重新打开。`
    );
  }
  const finalWireBytes = Buffer.byteLength(dehydrateLargeSvgAssets(finalSvgText, MAX_SVG_WIRE_BYTES), "utf8");
  if (finalWireBytes > MAX_SVG_WIRE_BYTES) {
    throw new Error(
      `SVG 脱水后正文体积（${(finalWireBytes / 1024 / 1024).toFixed(2)} MB）仍超过 7.5 MB 安全传输上限（通常由超大纯矢量路径引起），已拒绝保存以确保不会产生无法重新打开的工程。`
    );
  }
  return finalSvgText;
}

function saveProject(project, setActive = true, { projectLock = null } = {}) {
  assertValidProjectId(project?.id);
  ensureDir(PROJECTS_DIR);
  const ownLock = projectLock ? null : acquirePackLock(PROJECTS_DIR, `proj-${project.id}`);
  const activeLock = projectLock || ownLock;
  const assertProjLockOwned = () => {
    if (!activeLock.isStillHeld()) {
      const err = new Error(`工程「${project.id}」并发事务锁已失效，已中止提交以防覆盖并发修改。`);
      err.code = "PACK_LOCKED";
      throw err;
    }
  };
  let revClaim = null;
  try {
    const pDir = projectDir(project.id);
    ensureDir(pDir);
    const pFile = projectFile(project.id);
    const now = new Date().toISOString();
    const prevRev = project.rev;
    const prevUpdatedAt = project.updatedAt;
    project.updatedAt = now;
    if (!project.createdAt) project.createdAt = now;
    const existing = loadProject(project.id, { strict: true });
    const baseRev = Math.max(Number.isInteger(project.rev) ? project.rev : 0, existing?.rev || 0);
    const nextRev = baseRev + 1;

    // Crash-recoverable O_EXCL per-revision fencing: guarantees two concurrent writers can NEVER
    // both commit the same revision, while safely recovering abandoned uncommitted markers after SIGKILL!
    try {
      revClaim = claimRevisionMarker({
        dir: pDir,
        prefix: ".cf-rev-",
        nextRev,
        lockToken: activeLock.token,
        isLockHeld: () => activeLock.isStillHeld(),
        getPersistedRev: () => loadProject(project.id, { strict: true })?.rev || 0,
        conflictCode: "REV_CONFLICT",
        conflictMessage: `工程「${project.id}」版本 rev ${nextRev} 已被并发操作抢占，已中止覆盖。`,
      });
    } catch (claimErr) {
      project.rev = prevRev;
      project.updatedAt = prevUpdatedAt;
      throw claimErr;
    }

    project.rev = nextRev;
    const projBuf = Buffer.from(JSON.stringify(project, null, 2) + "\n", "utf8");
    const projTx = beginZeroSpaceFileTx(pFile, projBuf, { preCommitCheck: assertProjLockOwned });

    try {
      mutateIndex((idx) => {
        // Preserve FULL project ownership index (slice only in listProjectSummaries for UI display!)
        idx.projectIds = [project.id, ...idx.projectIds.filter((id) => id !== project.id)];
        if (setActive) idx.activeProjectId = project.id;
      });
    } catch (idxErr) {
      // Zero-allocation rollback of project.json if index.json commit fails (works even under sustained ENOSPC!)
      project.rev = prevRev;
      project.updatedAt = prevUpdatedAt;
      try {
        projTx.rollback();
      } catch (rbErr) {
        idxErr.message = `${idxErr.message}（严重：回滚 project.json 亦失败：${rbErr?.message || rbErr}）`;
      }
      throw idxErr;
    }
    projTx.commit();
    revClaim.markCommitted();
    revClaim.pruneOld();
    return project;
  } finally {
    if (revClaim) revClaim.releaseIfUncommitted();
    if (ownLock) ownLock();
  }
}

/**
 * Reload latest disk project inside a cross-process project lock before committing long-running tool outputs
 * so concurrent UI drags made while Gemini/FFmpeg was running are NEVER silently clobbered by a stale snapshot,
 * deleted projects are NEVER resurrected, and background jobs do NOT hijack activeProjectId!
 */
function commitProject(projectId, mutateFn, { setActive = false, expectedRev = null, projectLock = null } = {}) {
  assertValidProjectId(projectId);
  ensureDir(PROJECTS_DIR);
  const ownLock = projectLock ? null : acquirePackLock(PROJECTS_DIR, `proj-${projectId}`);
  const activeLock = projectLock || ownLock;
  try {
    const latest = loadProject(projectId, { strict: true });
    if (!latest) {
      throw new Error(`工程「${projectId}」已不存在或已被删除，已中止写回（不会复活已删工程）。`);
    }
    if (Number.isInteger(expectedRev) && latest.rev !== expectedRev) {
      const err = new Error(`工程版本冲突（预期 rev ${expectedRev}，磁盘最新 rev ${latest.rev}）。`);
      err.code = "REV_CONFLICT";
      err.serverProject = latest;
      throw err;
    }
    mutateFn(latest);
    return saveProject(latest, setActive, { projectLock: activeLock });
  } finally {
    if (ownLock) ownLock();
  }
}

// Only the original media file and small track metadata belong in the project.
// Edit state stays on disk. A new take never replaces a user's current mix.
function storeAudioTrack(project, result, { kind, title, prompt, voiceName, editTrackId, workflow = false, imported = false, musicJobId }) {
  const stamp = Date.now().toString(36) + "_" + crypto.randomUUID().slice(0, 8);
  const file = path.join(projectDir(project.id), `${workflow ? "wf_" : ""}${kind}_${stamp}${result.ext}`);
  fs.writeFileSync(file, result.buffer, { flag: "wx", mode: 0o600 });
  const entry = {
    id: "aud_" + stamp, kind, title, prompt, voiceName: kind === "tts" ? voiceName : null,
    ...(result.model ? { model: result.model } : {}),
    ...(result.durationSec ? { durationSec: result.durationSec } : {}),
    ...(editTrackId ? { editTrackId } : {}),
    ...(imported ? { operation: "import" } : {}),
    ...(musicJobId ? { musicJobId } : {}),
    canEdit: saveEditRecord(file, result),
    mimeType: result.mimeType, sizeBytes: result.buffer.length, path: file, createdAt: new Date().toISOString(),
  };
  const updated = commitProject(project.id, latest => {
    latest.audioTracks = [...(latest.audioTracks || []), entry].slice(-20);
    latest.timeline ||= { clips: [] };
    if (kind === "music" && !editTrackId && (workflow || !latest.timeline.bgmPath)) {
      latest.timeline.bgmPath = file;
      latest.timeline.bgmStartSec = 0;
    }
    if (kind === "tts" && !latest.timeline.voicePath) latest.timeline.voicePath = file;
  });
  return { audio: entry, project: updated };
}

function listProjectSummaries() {
  const idx = loadIndex();
  const out = [];
  for (const id of idx.projectIds) {
    if (out.length >= 40) break;
    const p = loadProject(id);
    if (!p) continue;
    out.push({
      id: p.id,
      title: p.title,
      mode: p.mode,
      layerCount: Array.isArray(p.layers) ? p.layers.length : 0,
      hasSvg: Boolean(p.svgPath && fs.existsSync(p.svgPath)),
      clipCount: (p.videoClips?.length || 0) + (p.parallaxVideos?.length || 0),
      audioCount: p.audioTracks?.length || 0,
      canvasWidth: p.canvasWidth || 1024,
      canvasHeight: p.canvasHeight || 1024,
      thumbPath:
        p.polishedPath || p.latestPreviewPath || p.svgPreviewPath || p.sourceImagePath || p.layers?.[0]?.path || null,
      updatedAt: p.updatedAt,
    });
  }
  return out;
}

// Cancellation responses may never reach the panel. Return only enough data
// to identify a saved run. Never change activeProjectId or expose its inputs.
function recentInterruptedRuns(workflowId) {
  if (!isFlagship({ source: "builtin", id: workflowId })) return [];
  const found = [];
  for (const projectId of loadIndex().projectIds.slice(0, 40)) {
    const runs = loadProject(projectId)?.workflowRuns;
    if (!Array.isArray(runs)) continue;
    const run = runs.findLast(r => r?.workflowId === workflowId);
    if (!["failed_partial", "cancelled_partial"].includes(run?.status) ||
        !run.planHash || !Number.isInteger(run.reusableCount) || run.reusableCount <= 0 ||
        run.imageHashes?.length !== run.reusableCount || typeof run.runId !== "string") continue;
    const { runId, status, reusableCount, createdAt } = run;
    found.push({ projectId, workflowId, runId, status, reusableCount, createdAt });
  }
  return found;
}

function getAppHtmlPath() {
  if (process.env.CRAFT_FLOW_HTML && fs.existsSync(process.env.CRAFT_FLOW_HTML)) {
    return process.env.CRAFT_FLOW_HTML;
  }
  const baseDir =
    typeof __dirname !== "undefined" ? __dirname : path.resolve(process.cwd(), "dist");
  const candidates = [
    path.join(baseDir, "app.html"),
    path.join(baseDir, "..", "dist", "app.html"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

function decodeDataUrl(dataUrl, maxBytes = MAX_ASSET_BYTES) {
  const raw = String(dataUrl || "");
  const commaIdx = raw.indexOf(",");
  if (commaIdx < 0 || !raw.startsWith("data:")) return null;
  const header = raw.slice(5, commaIdx);
  if (!header.endsWith(";base64")) return null;
  const mimeType = header.slice(0, -7).trim().toLowerCase();
  if (!mimeType) return null;
  const b64 = raw.slice(commaIdx + 1).replace(/\s+/g, "");
  // Pre-decode byte budget check BEFORE allocating large buffers!
  const estBytes = Math.ceil((b64.length * 3) / 4);
  if (estBytes > maxBytes) {
    return { tooLarge: true, mimeType, estimatedBytes: estBytes, buffer: null };
  }
  return { mimeType, buffer: Buffer.from(b64, "base64") };
}

/**
 * Inspect real magic-byte file signature rather than trusting client-declared MIME!
 * Prevents malformed or non-image payloads (e.g. 5-byte "hello" masquerading as image/png)
 * from entering managed asset directories.
 */
function detectVerifiedImageSignature(buf, declaredMime = "") {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR minimum length
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mimeType: "image/png", ext: ".png" };
  }
  // JPEG: FF D8 FF
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mimeType: "image/jpeg", ext: ".jpg" };
  }
  // WebP: RIFF....WEBP
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    return { mimeType: "image/webp", ext: ".webp" };
  }
  // GIF: GIF87a / GIF89a
  if (buf.length >= 10) {
    const hdr6 = buf.toString("ascii", 0, 6);
    if (hdr6 === "GIF87a" || hdr6 === "GIF89a") return { mimeType: "image/gif", ext: ".gif" };
  }
  // SVG text signature (supports both <svg and namespace-prefixed <s:svg root elements)
  const headText = buf.subarray(0, Math.min(buf.length, 1024)).toString("utf8");
  const svgRootRe = /<(?:[a-z0-9_-]+:)?svg[\s>]/i;
  if ((declaredMime === "image/svg+xml" || svgRootRe.test(headText)) && !buf.includes(0) && svgRootRe.test(headText)) {
    return { mimeType: "image/svg+xml", ext: ".svg" };
  }
  return null;
}

/**
 * Copy any external or cross-project source image into the target project's own directory
 * so deleting Project A can NEVER break Project B's sourceImagePath / blueprint.sourcePath!
 * When strict=true (required for cross-project references), I/O errors throw instead of silently keeping Project A's path.
 */
function localizeProjectAsset(pDir, srcPath, prefix = "source", { strict = false } = {}) {
  if (!srcPath) return null;
  const abs = path.resolve(expandHome(srcPath));
  const mustBeStrict = strict || isInsideOtherProjectDir(abs, pDir);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    if (mustBeStrict) {
      throw new Error(`跨工程素材源文件不存在或无法读取：${srcPath}，已拒绝保存悬空引用。`);
    }
    return null;
  }
  try {
    const realProjDir = fs.existsSync(pDir) ? fs.realpathSync(pDir) : path.resolve(pDir);
    const realSrc = fs.realpathSync(abs);
    if (realSrc.startsWith(realProjDir + path.sep)) return abs;
    ensureDir(pDir);
    const buf = fs.readFileSync(abs);
    const hash8 = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 10);
    const ext = path.extname(abs).toLowerCase() || ".png";
    const dest = path.join(pDir, `${sanitizeSlug(prefix, "source")}_${hash8}${ext}`);
    if (!fs.existsSync(dest)) {
      const tmpDest = `${dest}.tmp-${crypto.randomBytes(3).toString("hex")}`;
      try {
        fs.writeFileSync(tmpDest, buf);
        fs.renameSync(tmpDest, dest);
      } catch (wErr) {
        try {
          if (fs.existsSync(tmpDest)) fs.unlinkSync(tmpDest);
        } catch {}
        throw wErr;
      }
    }
    return dest;
  } catch (err) {
    if (mustBeStrict) {
      throw new Error(
        `跨工程素材本地化复制失败（${err?.message || err}），已拒绝保留跨工程路径以防止源工程删除后素材失效。`
      );
    }
    return abs;
  }
}

function sanitizeSlug(name, fallback = "asset") {
  const cleaned = String(name || "")
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9._-\u4e00-\u9fa5]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 44);
  return cleaned || fallback;
}

function discoverQuickDirs(idx) {
  const out = [];
  const seen = new Set();
  const add = (label, dirPath) => {
    const abs = path.resolve(expandHome(dirPath));
    if (seen.has(abs)) return;
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
      seen.add(abs);
      out.push({ label, path: abs });
    }
  };
  for (const r of idx.recentDirs || []) add(path.basename(r), r);
  const cwd = process.cwd();
  if (cwd && cwd !== path.parse(cwd).root && cwd !== os.homedir()) add(`工作区 · ${path.basename(cwd)}`, cwd);
  add("Desktop", path.join(os.homedir(), "Desktop"));
  add("Downloads", path.join(os.homedir(), "Downloads"));
  add("Craft Flow 导出", EXPORTS_DIR);
  return out.slice(0, 8);
}

function scanImagesInDirectory(dirPath, { recursive = true, maxFiles = 36 } = {}) {
  const absDir = path.resolve(expandHome(dirPath));
  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) return [];
  const found = [];

  function walk(curr, depth) {
    if (found.length >= maxFiles * 2 || depth > 3) return;
    let entries;
    try {
      entries = fs.readdirSync(curr, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".") || IGNORED_DIRS.has(ent.name)) continue;
      const full = path.join(curr, ent.name);
      if (ent.isDirectory()) {
        if (recursive) walk(full, depth + 1);
      } else if (ent.isFile() && isSupportedImage(full)) {
        try {
          const st = fs.statSync(full);
          if (st.size > 0 && st.size <= MAX_ASSET_BYTES) {
            found.push({
              path: full,
              name: ent.name,
              dir: curr,
              ext: path.extname(full).toLowerCase(),
              mime: getMimeByPath(full),
              sizeBytes: st.size,
              mtimeMs: st.mtimeMs,
              ...readImageDimensions(full),
            });
          }
        } catch {}
      }
    }
  }

  walk(absDir, 0);
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found.slice(0, maxFiles);
}

function defaultLayerProps(raw, idx) {
  return {
    id: raw.id || `layer_${idx}_${crypto.randomBytes(3).toString("hex")}`,
    name: raw.name || (idx === 0 ? "Background" : `Layer ${idx}`),
    path: raw.path,
    isBackground: Boolean(raw.isBackground),
    width: raw.width || 1024,
    height: raw.height || 1024,
    contentBox: raw.contentBox || { x: 0, y: 0, w: raw.width || 1024, h: raw.height || 1024 },
    x: 0,
    y: 0,
    scale: 1,
    rotation: 0,
    opacity: 1,
    feather: 0,
    brightness: 1,
    contrast: 1,
    saturation: 1,
    blur: 0,
    flipX: false,
    flipY: false,
    visible: true,
    locked: Boolean(raw.isBackground),
    version: 1,
    history: [],
  };
}

function createEmptyProject({ title, mode = "extract", sourceImagePath = null, width = 1280, height = 720 } = {}) {
  const id = `cf_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
  ensureDir(projectDir(id));
  return hydrateProjectDefaults({
    id,
    title: title || "Craft Flow 工程",
    mode,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    sourceImagePath,
    canvasWidth: width,
    canvasHeight: height,
    canvasBg: "#0d0e12",
    layers: [],
    selectedLayerId: null,
    explodeMode: false,
    explodeDepth: 54,
    svgPath: null,
    svgPreviewPath: null,
    svgPrompt: "",
    svgAspectRatio: "16:9",
    polishedPath: null,
    latestPreviewPath: null,
    latestExports: [],
    promptNote: "",
  });
}

function resolveLayerTarget(project, selector = {}, { forDelete = false, hasExpectedRev = false } = {}) {
  const layers = project.layers || [];
  const hasKeyId = Object.prototype.hasOwnProperty.call(selector, "layerId") && selector.layerId !== undefined && selector.layerId !== null;
  const hasKeyIndex = Object.prototype.hasOwnProperty.call(selector, "layerIndex") && selector.layerIndex !== undefined && selector.layerIndex !== null;
  const hasKeyName = Object.prototype.hasOwnProperty.call(selector, "layerName") && selector.layerName !== undefined && selector.layerName !== null;
  const hasExplicit = hasKeyId || hasKeyIndex || hasKeyName;

  if (forDelete && !hasExplicit) {
    return { layer: null, error: "删除图层必须显式提供稳定 layerId、精确 layerName，或附带 expectedRev 的 layerIndex，禁止隐式回退删除当前选中层" };
  }
  if (forDelete && !hasKeyId && !hasKeyName && hasKeyIndex && !hasExpectedRev) {
    return { layer: null, error: "按 layerIndex 删除图层存在并发重排错删风险：请改用稳定 layerId（或精确 layerName），或显式传入 expectedRev 锁定当前工程版本" };
  }

  // Validate EVERY supplied selector independently and require them all to agree on the EXACT same layer!
  const matchedEntries = [];

  if (hasKeyId) {
    const trimmedId = String(selector.layerId).trim();
    if (!trimmedId) {
      return { layer: null, error: "layerId 不能为空白字符串" };
    }
    const byId = layers.find((l) => l.id === trimmedId);
    if (!byId) return { layer: null, error: `找不到 layerId="${selector.layerId}"` };
    matchedEntries.push({ kind: `layerId="${trimmedId}"`, layer: byId });
  }
  if (hasKeyIndex) {
    const idx = Number(selector.layerIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= layers.length) {
      return { layer: null, error: `layerIndex=${selector.layerIndex} 越界（共 ${layers.length} 层）` };
    }
    matchedEntries.push({ kind: `layerIndex=${idx}`, layer: layers[idx] });
  }
  if (hasKeyName) {
    const needle = String(selector.layerName).trim().toLowerCase();
    if (!needle) {
      return { layer: null, error: "layerName 不能为空白字符串" };
    }
    const exact = layers.filter((l) => l.name.toLowerCase() === needle);
    if (exact.length === 1) {
      matchedEntries.push({ kind: `layerName="${selector.layerName}"`, layer: exact[0] });
    } else if (exact.length > 1) {
      return {
        layer: null,
        error: `layerName="${selector.layerName}" 匹配到多个重名图层，请改用 layerId 或 layerIndex：${exact.map((l) => l.id).join(", ")}`,
      };
    } else if (!forDelete && needle.length >= 2) {
      const partial = layers.filter((l) => l.name.toLowerCase().includes(needle));
      if (partial.length === 1) {
        matchedEntries.push({ kind: `layerName="${selector.layerName}"`, layer: partial[0] });
      } else if (partial.length > 1) {
        return {
          layer: null,
          error: `layerName="${selector.layerName}" 模糊匹配到多个图层（${partial.map((l) => `${l.name}[${l.id}]`).join("、")}），请提供更精确名称或 layerId`,
        };
      } else {
        return { layer: null, error: `找不到名为「${selector.layerName}」的图层` };
      }
    } else {
      return { layer: null, error: `找不到名为「${selector.layerName}」的图层` };
    }
  }

  if (matchedEntries.length > 0) {
    const first = matchedEntries[0];
    for (let i = 1; i < matchedEntries.length; i++) {
      const other = matchedEntries[i];
      if (other.layer.id !== first.layer.id) {
        return {
          layer: null,
          error: `选择器冲突：${first.kind} 指向「${first.layer.name}」(${first.layer.id})，但 ${other.kind} 指向「${other.layer.name}」(${other.layer.id})，已中止操作以防误删/误改！`,
        };
      }
    }
    return { layer: first.layer, error: null };
  }

  // Only fall back to selected/top layer when caller omitted all explicit selectors
  if (!hasExplicit) {
    if (project.selectedLayerId) {
      const selected = layers.find((l) => l.id === project.selectedLayerId);
      if (selected) return { layer: selected, error: null };
    }
    if (layers.length > 0) return { layer: layers[layers.length - 1], error: null };
  }
  return { layer: null, error: "当前工程没有任何图层" };
}

function formatAvailableLayersHint(project) {
  return (project.layers || []).map((l, i) => `[${i}] ${l.name} (${l.id})`).join("、") || "（无）";
}

async function renderProjectHeadlessPreview(project, tag = "preview") {
  const pDir = projectDir(project.id);
  ensureDir(pDir);
  const outPng = path.join(pDir, `${tag}_${Date.now().toString(36)}.png`);

  if (project.mode === "svg" && project.svgPath && fs.existsSync(project.svgPath)) {
    await rasterizeSvgToPng(project.svgPath, outPng, project.canvasWidth, project.canvasHeight);
    project.latestPreviewPath = outPng;
    project.svgPreviewPath = outPng;
    return outPng;
  }

  if (Array.isArray(project.layers) && project.layers.some((l) => l.visible)) {
    await compositeExtractProject(project, outPng);
    project.latestPreviewPath = outPng;
    return outPng;
  }
  return null;
}

// ============================================================================
// Shared Operations Across All 12 Flow Modules
// ============================================================================

async function performExtract({
  projectId,
  imagePath,
  dataUrl,
  prompt = "",
  layerCount = 4,
  imageSize = "1K",
  aspectRatio = "auto",
  title,
  useIngredients = true,
  signal = null,
}) {
  let imageBuffer = null;
  let mimeType = "image/png";
  let resolvedSource = null;

  if (imagePath) {
    const abs = path.resolve(expandHome(imagePath));
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error(`找不到源图片：${imagePath}`);
    imageBuffer = fs.readFileSync(abs);
    mimeType = getMimeByPath(abs);
    resolvedSource = abs;
  } else if (dataUrl) {
    const decoded = decodeDataUrl(dataUrl);
    if (!decoded) throw new Error("无效的图片 dataUrl 格式");
    imageBuffer = decoded.buffer;
    mimeType = decoded.mimeType;
  }

  const activeAtStart = loadIndex().activeProjectId;
  let project = null;
  let isNewProject = false;
  if (typeof projectId === "string" && projectId.trim()) {
    project = loadProject(projectId.trim());
    if (!project) throw new Error(`找不到指定工程：${projectId}`);
  }
  const fallbackTitle =
    title ||
    (resolvedSource
      ? `Extract · ${path.basename(resolvedSource, path.extname(resolvedSource))}`
      : prompt
      ? `Extract · ${prompt.trim().slice(0, 22)}`
      : "Image Extract 工程");

  if (!project) {
    isNewProject = true;
    project = createEmptyProject({ title: fallbackTitle, mode: "extract", sourceImagePath: resolvedSource });
  }

  assertStudioStorageReady();
  const pDir = projectDir(project.id);
  ensureDir(pDir);

  if (imageBuffer && !resolvedSource) {
    const ext = mimeType.includes("jpeg") ? ".jpg" : mimeType.includes("webp") ? ".webp" : ".png";
    const srcCopy = path.join(pDir, `source${ext}`);
    fs.writeFileSync(srcCopy, imageBuffer);
    resolvedSource = srcCopy;
  } else if (resolvedSource) {
    // Copy source asset into target project dir so deleting another project never breaks this project!
    resolvedSource = localizeProjectAsset(pDir, resolvedSource, "source") || resolvedSource;
  }

  const result = await runImageExtract(CONFIG_FILE, {
    imageBuffer,
    mimeType,
    prompt,
    layerCount,
    imageSize,
    aspectRatio,
    ingredients: getActiveIngredients(useIngredients),
    signal,
  });

  if (signal?.aborted) throw new Error("图层拆解已取消。");

  const savedLayers = [];
  const stamp = Date.now().toString(36);
  for (let i = 0; i < result.layers.length; i++) {
    const layer = result.layers[i];
    const slug = sanitizeSlug(layer.name, `layer_${i}`);
    const fpath = path.join(pDir, `layer_${String(i).padStart(2, "0")}_${slug}_${stamp}.png`);
    fs.writeFileSync(fpath, layer.buffer);
    savedLayers.push(
      defaultLayerProps(
        {
          name: layer.name,
          path: fpath,
          isBackground: layer.isBackground,
          width: layer.width,
          height: layer.height,
          contentBox: layer.contentBox,
        },
        i
      )
    );
  }

  const base = savedLayers[0];
  const nextCanvasW = base?.width || 1024;
  const nextCanvasH = base?.height || 1024;
  const nextSelId =
    savedLayers.length > 1 ? savedLayers[savedLayers.length - 1].id : savedLayers[0]?.id || null;

  let previewPath = null;
  try {
    previewPath = await renderProjectHeadlessPreview(
      { id: project.id, mode: "extract", canvasWidth: nextCanvasW, canvasHeight: nextCanvasH, canvasBg: project.canvasBg || "#0d0e12", layers: savedLayers },
      "extract_preview"
    );
  } catch {}

  let committed;
  if (isNewProject) {
    project.mode = "extract";
    if (title) project.title = title;
    project.sourceImagePath = resolvedSource;
    project.canvasWidth = nextCanvasW;
    project.canvasHeight = nextCanvasH;
    project.layers = savedLayers;
    project.selectedLayerId = nextSelId;
    project.polishedPath = null;
    project.latestPreviewPath = previewPath;
    project.promptNote = result.textNote || "";
    // Only focus newly created project if user did NOT switch active projects while Extract ran!
    const shouldActivate = loadIndex().activeProjectId === activeAtStart;
    committed = saveProject(project, shouldActivate);
  } else {
    committed = commitProject(
      project.id,
      (latest) => {
        latest.mode = "extract";
        if (title) latest.title = title;
        latest.sourceImagePath = resolvedSource;
        latest.canvasWidth = nextCanvasW;
        latest.canvasHeight = nextCanvasH;
        latest.layers = savedLayers;
        latest.selectedLayerId = nextSelId;
        latest.polishedPath = null;
        if (previewPath) latest.latestPreviewPath = previewPath;
        latest.promptNote = result.textNote || "";
      },
      { setActive: false }
    );
  }
  return { project: committed, usage: result.usage };
}

async function performSvgLayering({
  projectId,
  prompt = "",
  imagePath,
  dataUrl,
  aspectRatio = "16:9",
  imageSize = "2K",
  title,
  useIngredients = true,
  signal = null,
}) {
  let imageBuffer = null;
  let mimeType = "image/png";
  let resolvedSource = null;

  if (imagePath) {
    const abs = path.resolve(expandHome(imagePath));
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error(`找不到源图片：${imagePath}`);
    imageBuffer = fs.readFileSync(abs);
    mimeType = getMimeByPath(abs);
    resolvedSource = abs;
  } else if (dataUrl) {
    const decoded = decodeDataUrl(dataUrl);
    if (!decoded) throw new Error("无效的图片 dataUrl 格式");
    imageBuffer = decoded.buffer;
    mimeType = decoded.mimeType;
  }

  const activeAtStart = loadIndex().activeProjectId;
  let project = null;
  let isNewProject = false;
  if (typeof projectId === "string" && projectId.trim()) {
    project = loadProject(projectId.trim());
    if (!project) throw new Error(`找不到指定工程：${projectId}`);
  }
  const fallbackTitle =
    title ||
    (resolvedSource
      ? `SVG · ${path.basename(resolvedSource, path.extname(resolvedSource))}`
      : prompt
      ? `SVG · ${prompt.trim().slice(0, 24)}`
      : "SVG Editor 工程");

  if (!project) {
    isNewProject = true;
    project = createEmptyProject({ title: fallbackTitle, mode: "svg", sourceImagePath: resolvedSource });
  }

  assertStudioStorageReady();
  const pDir = projectDir(project.id);
  ensureDir(pDir);

  if (imageBuffer && !resolvedSource) {
    const ext = mimeType.includes("jpeg") ? ".jpg" : mimeType.includes("webp") ? ".webp" : ".png";
    const srcCopy = path.join(pDir, `source_svg_input${ext}`);
    fs.writeFileSync(srcCopy, imageBuffer);
    resolvedSource = srcCopy;
  } else if (resolvedSource) {
    resolvedSource = localizeProjectAsset(pDir, resolvedSource, "source_svg") || resolvedSource;
  }

  const result = await runSvgLayering(CONFIG_FILE, {
    prompt,
    imageBuffer,
    mimeType,
    aspectRatio,
    imageSize,
    ingredients: getActiveIngredients(useIngredients),
    signal,
  });

  if (signal?.aborted) throw new Error("SVG 分层生成已取消。");

  const normalizedSvg = prepareProjectSvgForDisk(unwrapDefsUsesServer(result.svgText), pDir);
  const stamp = Date.now().toString(36);
  const svgFilePath = path.join(pDir, `layered_${stamp}.svg`);
  atomicWriteFileBuf(svgFilePath, Buffer.from(normalizedSvg, "utf8"));

  let previewPath = null;
  if (result.previewBuffer) {
    previewPath = path.join(pDir, `preview_${stamp}.png`);
    fs.writeFileSync(previewPath, result.previewBuffer);
  }

  const manifest = inspectSvgDocument(normalizedSvg);
  let committed;
  if (isNewProject) {
    project.mode = "svg";
    if (title) project.title = title;
    if (resolvedSource) project.sourceImagePath = resolvedSource;
    project.canvasWidth = manifest.width || 1376;
    project.canvasHeight = manifest.height || 768;
    project.svgPath = svgFilePath;
    project.svgPreviewPath = previewPath;
    project.latestPreviewPath = previewPath;
    project.svgPrompt = prompt || "";
    project.svgAspectRatio = aspectRatio || "16:9";
    project.polishedPath = null;
    project.promptNote = result.textNote || "";
    const shouldActivate = loadIndex().activeProjectId === activeAtStart;
    committed = saveProject(project, shouldActivate);
  } else {
    committed = commitProject(
      project.id,
      (latest) => {
        latest.mode = "svg";
        if (title) latest.title = title;
        if (resolvedSource) latest.sourceImagePath = resolvedSource;
        latest.canvasWidth = manifest.width || 1376;
        latest.canvasHeight = manifest.height || 768;
        latest.svgPath = svgFilePath;
        latest.svgPreviewPath = previewPath;
        latest.latestPreviewPath = previewPath;
        latest.svgPrompt = prompt || "";
        latest.svgAspectRatio = aspectRatio || "16:9";
        latest.polishedPath = null;
        latest.promptNote = result.textNote || "";
      },
      { setActive: false }
    );
  }
  return { project: committed, manifest, usage: result.usage };
}

async function performLayerEdit({
  projectId,
  layerId,
  layerName,
  layerIndex,
  operation,
  prompt = "",
  targetSize = "2K",
  aspectRatio = "auto",
  direction = "all",
  cropBox = null,
  maskDataUrl,
  replacePath,
  replaceDataUrl,
  renderPreview = false,
  useIngredients = true,
  signal = null,
}) {
  const project = resolveActiveProject(projectId);
  const { layer, error: targetErr } = resolveLayerTarget(project, { layerId, layerName, layerIndex });
  if (!layer) {
    throw new Error(`${targetErr || "找不到指定图层"}。当前工程可用图层：${formatAvailableLayersHint(project)}`);
  }

  const targetLayerId = layer.id;
  const initialLayerVersion = layer.version || 1;
  const initialLayerPath = layer.path;
  const pDir = projectDir(project.id);
  ensureDir(pDir);

  if (operation === "revert") {
    if (!Array.isArray(layer.history) || layer.history.length === 0) {
      throw new Error(`图层「${layer.name}」暂无可撤销的历史版本`);
    }
    let updatedLayer = null;
    const committed = commitProject(
      project.id,
      (latest) => {
        const live = latest.layers.find((l) => l.id === targetLayerId);
        if (!live) throw new Error(`图层「${layer.name}」已被删除，无法撤销。`);
        if (!Array.isArray(live.history) || live.history.length === 0) {
          throw new Error(`图层「${live.name}」暂无可撤销的历史版本`);
        }
        const prevPath = live.history.pop();
        if (prevPath && fs.existsSync(prevPath)) {
          live.path = prevPath;
          const info = inspectPngBuffer(fs.readFileSync(prevPath));
          if (info) {
            live.width = info.width;
            live.height = info.height;
            live.contentBox = live.isBackground
              ? { x: 0, y: 0, w: info.width, h: info.height }
              : info.contentBox;
          }
          live.version = Math.max(1, (live.version || 1) - 1);
        }
        updatedLayer = live;
      },
      { setActive: false }
    );
    if (renderPreview) {
      try {
        const previewPath = await renderProjectHeadlessPreview(committed, "layer_revert_preview");
        commitProject(project.id, (latest) => { latest.latestPreviewPath = previewPath; }, { setActive: false });
      } catch {}
    }
    return { project: loadProject(project.id) || committed, layer: updatedLayer, usage: null };
  }

  if (operation === "crop") {
    if (!cropBox || !Number.isFinite(cropBox.w) || !Number.isFinite(cropBox.h)) {
      throw new Error("请提供裁剪区域 cropBox: { x, y, w, h }（像素坐标）。");
    }
    const nextVersion = initialLayerVersion + 1;
    const outPath = path.join(pDir, `${sanitizeSlug(layer.name)}_crop_v${nextVersion}_${Date.now().toString(36)}.png`);
    await cropImageFile(layer.path, outPath, cropBox);
    const info = inspectPngBuffer(fs.readFileSync(outPath));
    let updatedLayer = null;
    const committed = commitProject(
      project.id,
      (latest) => {
        const live = latest.layers.find((l) => l.id === targetLayerId);
        if (!live) throw new Error(`图层「${layer.name}」在裁剪期间已被删除（裁剪图已保留于 ${outPath}）。`);
        if ((live.version || 1) !== initialLayerVersion || live.path !== initialLayerPath) {
          throw new Error(`图层「${live.name}」在裁剪期间已被修改，已中止覆盖（裁剪图已保留于 ${outPath}）。`);
        }
        live.history = [...(live.history || []), live.path].slice(-8);
        live.path = outPath;
        live.version = nextVersion;
        if (info) {
          live.width = info.width;
          live.height = info.height;
          live.contentBox = live.isBackground ? { x: 0, y: 0, w: info.width, h: info.height } : info.contentBox;
          if (live.isBackground) {
            latest.canvasWidth = info.width;
            latest.canvasHeight = info.height;
          }
        }
        updatedLayer = live;
      },
      { setActive: false }
    );
    if (renderPreview) {
      try {
        const previewPath = await renderProjectHeadlessPreview(committed, "layer_crop_preview");
        commitProject(project.id, (latest) => { latest.latestPreviewPath = previewPath; }, { setActive: false });
      } catch {}
    }
    return { project: loadProject(project.id) || committed, layer: updatedLayer, usage: null };
  }

  if (operation === "replace") {
    let buf = null;
    let ext = ".png";
    if (replacePath) {
      const abs = path.resolve(expandHome(replacePath));
      if (!fs.existsSync(abs)) throw new Error(`替换图片不存在：${replacePath}`);
      buf = fs.readFileSync(abs);
      ext = path.extname(abs).toLowerCase() || ".png";
    } else if (replaceDataUrl) {
      const dec = decodeDataUrl(replaceDataUrl);
      if (!dec) throw new Error("无效的替换图片数据");
      buf = dec.buffer;
      ext = dec.mimeType.includes("jpeg") ? ".jpg" : dec.mimeType.includes("webp") ? ".webp" : ".png";
    } else {
      throw new Error("缺少替换图片路径或数据");
    }

    const nextVersion = initialLayerVersion + 1;
    const nextPath = path.join(
      pDir,
      `${sanitizeSlug(layer.name)}_v${nextVersion}_${Date.now().toString(36)}${ext}`
    );
    fs.writeFileSync(nextPath, buf);
    const info = ext === ".png" ? inspectPngBuffer(buf) : null;
    const dims = info || readImageDimensions(nextPath);
    let updatedLayer = null;
    const committed = commitProject(
      project.id,
      (latest) => {
        const live = latest.layers.find((l) => l.id === targetLayerId);
        if (!live) throw new Error(`图层「${layer.name}」在替换期间已被删除（文件已保留于 ${nextPath}）。`);
        live.history = [...(live.history || []), live.path].slice(-8);
        live.path = nextPath;
        live.version = nextVersion;
        if (dims.width && dims.height) {
          live.width = dims.width;
          live.height = dims.height;
          live.contentBox =
            info && !live.isBackground ? info.contentBox : { x: 0, y: 0, w: dims.width, h: dims.height };
        }
        updatedLayer = live;
      },
      { setActive: false }
    );
    if (renderPreview) {
      try {
        const previewPath = await renderProjectHeadlessPreview(committed, "layer_replace_preview");
        commitProject(project.id, (latest) => { latest.latestPreviewPath = previewPath; }, { setActive: false });
      } catch {}
    }
    return { project: loadProject(project.id) || committed, layer: updatedLayer, usage: null };
  }

  // AI operations: prompt_edit / upscale / cutout / inpaint / outpaint
  const layerBuf = fs.readFileSync(layer.path);
  const layerMime = getMimeByPath(layer.path);
  let maskBuf = null;
  if (maskDataUrl) {
    const dec = decodeDataUrl(maskDataUrl);
    if (dec) maskBuf = dec.buffer;
  } else if (arguments[0]?.maskPath) {
    const absMask = path.resolve(expandHome(arguments[0].maskPath));
    if (!fs.existsSync(absMask)) throw new Error(`找不到蒙版文件：${arguments[0].maskPath}`);
    maskBuf = fs.readFileSync(absMask);
  }

  const result = await runLayerEdit(CONFIG_FILE, {
    operation,
    layerBuffer: layerBuf,
    mimeType: layerMime,
    prompt,
    isBackground: layer.isBackground,
    maskBuffer: maskBuf,
    targetSize: targetSize || "2K",
    aspectRatio,
    direction,
    ingredients: getActiveIngredients(useIngredients),
    signal,
  });

  if (signal?.aborted) throw new Error("图层 AI 编辑已取消。");

  const nextVersion = initialLayerVersion + 1;
  const outPath = path.join(
    pDir,
    `${sanitizeSlug(layer.name)}_${operation}_v${nextVersion}_${Date.now().toString(36)}.png`
  );
  fs.writeFileSync(outPath, result.buffer);

  // Incremental commit on latest disk project: preserves ALL concurrent transforms on background/other layers
  // and NEVER hijacks activeProjectId back to an old project!
  let updatedLayer = null;
  const committed = commitProject(
    project.id,
    (latest) => {
      const live = latest.layers.find((l) => l.id === targetLayerId);
      if (!live) {
        throw new Error(`目标图层「${layer.name}」在 AI 编辑期间已被删除；新生成图片已保留于：${outPath}`);
      }
      if ((live.version || 1) !== initialLayerVersion || live.path !== initialLayerPath) {
        throw new Error(
          `目标图层「${live.name}」在 AI 编辑期间已被其他操作修改，已中止覆盖以免丢稿；新生成图片已保留于：${outPath}`
        );
      }
      live.history = [...(live.history || []), live.path].slice(-8);
      live.path = outPath;
      live.version = nextVersion;
      if (result.width && result.height) {
        live.width = result.width;
        live.height = result.height;
        if (operation === "outpaint" && live.isBackground) {
          latest.canvasWidth = result.width;
          latest.canvasHeight = result.height;
        }
      }
      if (result.contentBox) live.contentBox = result.contentBox;
      latest.selectedLayerId = live.id;
      updatedLayer = live;
    },
    { setActive: false }
  );

  if (renderPreview) {
    try {
      const previewPath = await renderProjectHeadlessPreview(committed, `layer_${operation}_preview`);
      commitProject(project.id, (latest) => { latest.latestPreviewPath = previewPath; }, { setActive: false });
    } catch {}
  }

  return { project: loadProject(project.id) || committed, layer: updatedLayer, usage: result.usage };
}

async function performAddLayer({ projectId, name, imagePath, dataUrl, autoCutout = false, renderPreview = false, signal = null }) {
  const project = resolveOrCreateProject(projectId, "extract", "Collage & Layers 工程");
  const pDir = projectDir(project.id);
  ensureDir(pDir);

  let buf = null;
  let ext = ".png";
  let baseName = name || "";
  if (imagePath) {
    const abs = path.resolve(expandHome(imagePath));
    if (!fs.existsSync(abs)) throw new Error(`文件不存在：${imagePath}`);
    buf = fs.readFileSync(abs);
    ext = path.extname(abs).toLowerCase() || ".png";
    baseName = baseName || path.basename(abs, ext);
  } else if (dataUrl) {
    const dec = decodeDataUrl(dataUrl);
    if (!dec) throw new Error("无效的图片数据");
    buf = dec.buffer;
    ext = dec.mimeType.includes("jpeg") ? ".jpg" : dec.mimeType.includes("webp") ? ".webp" : ".png";
  } else {
    throw new Error("缺少图片路径或数据");
  }

  const idx = (project.layers || []).length;
  if (autoCutout && idx > 0) {
    const cut = await runLayerEdit(CONFIG_FILE, {
      operation: "cutout",
      layerBuffer: buf,
      mimeType: ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : ext === ".webp" ? "image/webp" : "image/png",
      targetSize: "1K",
      signal,
    });
    buf = cut.buffer;
    ext = ".png";
  }

  const outPath = path.join(pDir, `added_${idx}_${Date.now().toString(36)}${ext}`);
  fs.writeFileSync(outPath, buf);
  const info = ext === ".png" ? inspectPngBuffer(buf) : null;
  const dims = info || readImageDimensions(outPath);
  let newLayer = null;
  const committed = commitProject(
    project.id,
    (latest) => {
      const liveIdx = (latest.layers || []).length;
      const w = dims.width || latest.canvasWidth || 1024;
      const h = dims.height || latest.canvasHeight || 1024;
      newLayer = defaultLayerProps(
        {
          name: baseName || `Layer ${liveIdx}`,
          path: outPath,
          isBackground: liveIdx === 0,
          width: w,
          height: h,
          contentBox: info && liveIdx > 0 ? info.contentBox : { x: 0, y: 0, w, h },
        },
        liveIdx
      );
      latest.layers = [...(latest.layers || []), newLayer];
      latest.selectedLayerId = newLayer.id;
      if (liveIdx === 0) {
        latest.canvasWidth = w;
        latest.canvasHeight = h;
      }
    },
    { setActive: false }
  );

  if (renderPreview) {
    try {
      const previewPath = await renderProjectHeadlessPreview(committed, "add_layer_preview");
      commitProject(project.id, (latest) => { latest.latestPreviewPath = previewPath; }, { setActive: false });
    } catch {}
  }

  return { project: loadProject(project.id) || committed, layer: newLayer };
}

async function performPolish({ projectId, compositeDataUrl, prompt = "", imageSize = "2K", signal = null }) {
  const project = resolveActiveProject(projectId);
  const pDir = projectDir(project.id);
  ensureDir(pDir);

  let compositeBuffer = null;
  let mimeType = "image/png";
  let beforePreviewPath = project.latestPreviewPath || null;

  if (compositeDataUrl) {
    const dec = decodeDataUrl(compositeDataUrl);
    if (!dec) throw new Error("无效的合成图数据");
    compositeBuffer = dec.buffer;
    mimeType = dec.mimeType;
  } else {
    beforePreviewPath = await renderProjectHeadlessPreview(project, "before_polish");
    if (!beforePreviewPath || !fs.existsSync(beforePreviewPath)) {
      throw new Error("当前工程没有可 Polish 的图层或 SVG 内容。");
    }
    compositeBuffer = fs.readFileSync(beforePreviewPath);
    mimeType = "image/png";
  }

  const result = await runPolishComposite(CONFIG_FILE, {
    compositeBuffer,
    mimeType,
    prompt,
    imageSize,
    ingredients: getActiveIngredients(true),
    signal,
  });

  const outPath = path.join(pDir, `polished_${Date.now().toString(36)}.png`);
  fs.writeFileSync(outPath, result.buffer);
  const committed = commitProject(
    project.id,
    (latest) => {
      latest.polishedPath = outPath;
      if (beforePreviewPath && !latest.latestPreviewPath) latest.latestPreviewPath = beforePreviewPath;
    },
    { setActive: false }
  );

  return { polishedPath: outPath, beforePreviewPath, project: committed, usage: result.usage };
}

function createExclusiveExportDir(parentDir, baseName) {
  ensureDir(parentDir);
  let candidate = path.join(parentDir, baseName);
  for (let attempt = 0; attempt < 64; attempt++) {
    try {
      fs.mkdirSync(candidate);
      return candidate;
    } catch (mkErr) {
      if (mkErr?.code === "EEXIST") {
        candidate = path.join(parentDir, `${baseName}-${crypto.randomBytes(4).toString("hex")}`);
        continue;
      }
      throw mkErr;
    }
  }
  throw new Error(`无法创建独占导出目录：${baseName}`);
}

function reserveExclusiveExportFile(parentDir, baseName, ext) {
  ensureDir(parentDir);
  let candidate = path.join(parentDir, `${baseName}${ext}`);
  for (let attempt = 0; attempt < 64; attempt++) {
    try {
      const fd = fs.openSync(candidate, "wx");
      let st = null;
      try {
        st = fs.fstatSync(fd);
      } catch (statErr) {
        try {
          fs.closeSync(fd);
        } catch {}
        // Do NOT blindly unlinkSync(candidate) by pathname after fstatSync failed —
        // without a verified (dev, ino), another process could have replaced that path!
        throw new Error(`无法读取独占导出占位文件 inode（${statErr?.message || statErr}），已中止导出以防误覆或误删其他文件。`);
      }
      fs.closeSync(fd);
      if (typeof st?.ino !== "number" || typeof st?.dev !== "number") {
        throw new Error("无法取得独占导出占位文件的有效 inode/dev 标识，已中止导出。");
      }
      return { path: candidate, ino: st.ino, dev: st.dev };
    } catch (openErr) {
      if (openErr?.code === "EEXIST") {
        candidate = path.join(parentDir, `${baseName}-${crypto.randomBytes(4).toString("hex")}${ext}`);
        continue;
      }
      throw openErr;
    }
  }
  throw new Error(`无法创建独占导出文件：${baseName}${ext}`);
}

async function runExclusiveFileExport(parentDir, baseName, ext, writeToTempFn) {
  const reserved = reserveExclusiveExportFile(parentDir, baseName, ext);
  const finalPath = reserved.path;
  const tmpPath = path.join(parentDir, `.export-${crypto.randomBytes(5).toString("hex")}${ext}`);
  const isReservedStillOwned = () => {
    try {
      if (typeof reserved.ino !== "number" || typeof reserved.dev !== "number") return false;
      const cur = fs.lstatSync(finalPath);
      if (cur.isSymbolicLink() || !cur.isFile() || cur.size !== 0) return false;
      return cur.ino === reserved.ino && cur.dev === reserved.dev;
    } catch {
      return false;
    }
  };
  try {
    await writeToTempFn(tmpPath);
    if (!isReservedStillOwned()) {
      throw new Error(`导出中止：目标占位路径 ${path.basename(finalPath)} 在写入期间被外部修改，已保护该文件未覆盖。`);
    }
    fs.renameSync(tmpPath, finalPath);
    return finalPath;
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    try {
      if (isReservedStillOwned()) fs.unlinkSync(finalPath);
    } catch {}
    throw err;
  }
}

async function performExport({ projectId, kind, targetDir, filename, dataUrl, svgText }) {
  const project = resolveActiveProject(projectId);
  const outDir = targetDir?.trim() ? path.resolve(expandHome(targetDir.trim())) : EXPORTS_DIR;
  ensureDir(outDir);

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const baseSlug = sanitizeSlug(filename || project.title, "craft-flow");
  const savedPaths = [];

  if (kind === "composite_png" || kind === "svg_png") {
    const filePath = await runExclusiveFileExport(outDir, `${baseSlug}-${stamp}`, ".png", async (tmpPath) => {
      if (dataUrl) {
        const dec = decodeDataUrl(dataUrl);
        if (!dec) throw new Error("无效的 PNG 数据");
        fs.writeFileSync(tmpPath, dec.buffer);
      } else if (kind === "svg_png") {
        if (!project.svgPath || !fs.existsSync(project.svgPath)) throw new Error("工程中没有可导出的 SVG 文件");
        await rasterizeSvgToPng(project.svgPath, tmpPath, project.canvasWidth, project.canvasHeight);
      } else {
        await compositeExtractProject(project, tmpPath);
      }
    });
    savedPaths.push(filePath);
  } else if (kind === "svg") {
    let svgContent = typeof svgText === "string" && svgText.trim() ? svgText : "";
    if (!svgContent && project.svgPath && fs.existsSync(project.svgPath)) {
      svgContent = fs.readFileSync(project.svgPath, "utf8");
    }
    if (!svgContent) throw new Error("没有可导出的 SVG 内容");
    // Hydrate any dehydrated placeholders BEFORE stripping data-cf-* so direct callers can NEVER export 1x1 transparent placeholders!
    if (svgContent.includes("data-cf-externalized")) {
      svgContent = prepareProjectSvgForDisk(svgContent, projectDir(project.id));
    }
    // Strip ALL editor-internal data-cf-* attributes (including data-cf-asset-path local host paths!) before standalone export
    const cleanExportSvg = stripInternalSvgAttributes(sanitizeSvg(svgContent));
    const filePath = await runExclusiveFileExport(outDir, `${baseSlug}-${stamp}`, ".svg", async (tmpPath) => {
      fs.writeFileSync(tmpPath, cleanExportSvg, "utf8");
    });
    savedPaths.push(filePath);
  } else if (kind === "all_layers") {
    const allLayers = Array.isArray(project.layers) ? project.layers : [];
    const visibleLayers = allLayers.filter((l) => l.visible);
    if (visibleLayers.length === 0) {
      throw new Error("导出已中止：当前工程没有可导出的可见图层。");
    }
    const missingVisible = visibleLayers
      .filter((l) => !l.path || !fs.existsSync(l.path))
      .map((l) => l.name || l.id || l.path || "未命名图层");
    if (missingVisible.length > 0) {
      throw new Error(`导出已中止：可见图层素材缺失（${missingVisible.join("、")}），避免导出残缺图层包。`);
    }
    const bundleDir = createExclusiveExportDir(outDir, `${baseSlug}-layers-${stamp}`);
    try {
      const manifest = {
        project: project.title,
        canvasWidth: project.canvasWidth,
        canvasHeight: project.canvasHeight,
        exportedAt: new Date().toISOString(),
        layers: [],
      };
      for (let i = 0; i < allLayers.length; i++) {
        const l = allLayers[i];
        if (!l.path || !fs.existsSync(l.path)) {
          if (l.visible) throw new Error(`可见图层「${l.name || l.id}」文件缺失。`);
          continue;
        }
        const fname = `${String(i).padStart(2, "0")}-${sanitizeSlug(l.name, `layer_${i}`)}.png`;
        fs.copyFileSync(l.path, path.join(bundleDir, fname));
        manifest.layers.push({
          index: i,
          name: l.name,
          file: fname,
          isBackground: l.isBackground,
          visible: l.visible,
          contentBox: l.contentBox,
          transform: { x: l.x, y: l.y, scale: l.scale, rotation: l.rotation, opacity: l.opacity, feather: l.feather },
        });
      }
      const compPath = path.join(bundleDir, "composite.png");
      if (dataUrl) {
        const dec = decodeDataUrl(dataUrl);
        if (!dec || dec.tooLarge || !dec.buffer) throw new Error("导出合成图数据无效或超出大小限制。");
        fs.writeFileSync(compPath, dec.buffer);
      } else {
        await compositeExtractProject(project, compPath);
      }
      if (project.polishedPath && fs.existsSync(project.polishedPath)) {
        fs.copyFileSync(project.polishedPath, path.join(bundleDir, "polished.png"));
      }
      fs.writeFileSync(path.join(bundleDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
      savedPaths.push(bundleDir);
    } catch (err) {
      // Safe rollback: bundleDir was EXCLUSIVELY created by this call, so a previous same-second export can NEVER be touched!
      try {
        fs.rmSync(bundleDir, { recursive: true, force: true });
      } catch {}
      throw err;
    }
  } else if (kind === "stickers_dir") {
    const bundleDir = createExclusiveExportDir(outDir, `${baseSlug}-stickers-${stamp}`);
    try {
      if (project.stickerSheetPath && fs.existsSync(project.stickerSheetPath)) {
        fs.copyFileSync(project.stickerSheetPath, path.join(bundleDir, "sheet.png"));
      }
      for (const s of project.stickers || []) {
        if (s.path && fs.existsSync(s.path)) {
          fs.copyFileSync(s.path, path.join(bundleDir, path.basename(s.path)));
        }
      }
      savedPaths.push(bundleDir);
    } catch (err) {
      try {
        fs.rmSync(bundleDir, { recursive: true, force: true });
      } catch {}
      throw err;
    }
  } else if (kind === "video_mp4") {
    const srcVid =
      project.timeline?.renderedPath ||
      project.videoClips?.[project.videoClips.length - 1]?.path ||
      project.parallaxVideos?.[project.parallaxVideos.length - 1]?.path;
    if (!srcVid || !fs.existsSync(srcVid)) throw new Error("当前工程还没有已渲染的视频 MP4。");
    const rh = getRuntimeHealth();
    const ffmpegBin = rh?.ffmpegPath || null;
    const ffprobeBin = rh?.ffprobePath || null;
    const srcExt = path.extname(srcVid).toLowerCase();
    const srcCompat = inspectMp4Compatibility(srcVid, {
      ffmpegPath: ffmpegBin,
      ffprobePath: ffprobeBin,
      requireDecode: true,
    });
    const isDirectlyCopyableMp4 = (srcExt === ".mp4" || srcExt === ".m4v") && srcCompat.ok;
    const dest = await runExclusiveFileExport(outDir, `${baseSlug}-${stamp}`, ".mp4", async (tmpPath) => {
      if (isDirectlyCopyableMp4) {
        fs.copyFileSync(srcVid, tmpPath);
        return;
      }
      // Transcode WebM / QuickTime / non-MP4 source into a genuine H.264/AAC MP4 container — NEVER copy
      // incompatible containers (e.g. QuickTime qt  ProRes), truncated ftyp stubs, or audio-only streams as .mp4!
      if (!ffmpegBin) {
        throw new Error(
          `当前视频源文件（${path.basename(srcVid)}）未通过 MP4 容器与视频流校验（${srcCompat.reason || "格式不兼容"}），导出为 .mp4 需要可用 FFmpeg 转码验证，已拒绝输出异常文件。`
        );
      }
      try {
        execFileSync(
          ffmpegBin,
          [
            "-y",
            "-v",
            "error",
            "-nostdin",
            "-i",
            srcVid,
            "-map",
            "0:V:0",
            "-map",
            "0:a?",
            "-vf",
            "pad=ceil(iw/2)*2:ceil(ih/2)*2",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            tmpPath,
          ],
          { timeout: 120_000, stdio: ["ignore", "pipe", "pipe"] }
        );
      } catch (ffErr) {
        const msg = String(ffErr?.stderr || ffErr?.message || ffErr).trim().slice(0, 240);
        throw new Error(`将 ${path.basename(srcVid)} 转码为 MP4 失败（需包含有效可解码视频流）：${msg || "FFmpeg 退出异常"}`);
      }
      const outCompat = inspectMp4Compatibility(tmpPath, {
        ffmpegPath: ffmpegBin,
        ffprobePath: ffprobeBin,
        requireDecode: true,
      });
      if (!outCompat.ok) {
        throw new Error(`转码产物未通过 MP4 容器与实帧解码校验（${outCompat.reason || "无效 MP4"}），已中止导出。`);
      }
    });
    savedPaths.push(dest);
  } else if (kind === "audio") {
    const lastAudio = project.audioTracks?.[project.audioTracks.length - 1];
    if (!lastAudio?.path || !fs.existsSync(lastAudio.path)) throw new Error("当前工程还没有已生成的音频文件。");
    const ext = path.extname(lastAudio.path) || ".wav";
    const dest = await runExclusiveFileExport(outDir, `${baseSlug}-${stamp}`, ext, async (tmpPath) => {
      fs.copyFileSync(lastAudio.path, tmpPath);
    });
    savedPaths.push(dest);
  }

  const now = new Date().toISOString();
  const committed = commitProject(
    project.id,
    (latest) => {
      latest.latestExports = [
        ...(latest.latestExports || []),
        ...savedPaths.map((p) => ({ kind, path: p, createdAt: now })),
      ].slice(-16);
    },
    { setActive: false }
  );
  return { ok: true, paths: savedPaths, project: committed };
}

function buildWorkflowPrimitives() {
  return {
    "nb3.extract": async ({ args, project, signal }) => {
      const res = await performExtract({
        projectId: project.id,
        imagePath: args.imagePath || undefined,
        prompt: args.prompt || "",
        layerCount: Number(args.layerCount) || 3,
        imageSize: args.imageSize || "1K",
        aspectRatio: args.aspectRatio || "auto",
        title: args.title || project.title,
        useIngredients: args.useIngredients !== false,
        signal,
      });
      return {
        project: res.project,
        path: res.project.layers?.[res.project.layers.length - 1]?.path || null,
        previewImagePath: res.project.latestPreviewPath || res.project.layers?.[0]?.path || null,
        outputs: (res.project.layers || []).map((l) => ({ kind: "image", label: `Layer · ${l.name}`, path: l.path })),
      };
    },
    "nb3.svg": async ({ args, project, signal }) => {
      const res = await performSvgLayering({
        projectId: project.id,
        prompt: args.prompt || "",
        imagePath: args.imagePath || undefined,
        aspectRatio: args.aspectRatio || "16:9",
        imageSize: args.imageSize || "2K",
        title: args.title || project.title,
        useIngredients: args.useIngredients !== false,
        signal,
      });
      return {
        project: res.project,
        path: res.project.svgPath,
        previewImagePath: res.project.svgPreviewPath || null,
        outputs: [
          ...(res.project.svgPath ? [{ kind: "svg", label: "可编辑分层 SVG", path: res.project.svgPath }] : []),
          ...(res.project.svgPreviewPath ? [{ kind: "image", label: "SVG 预览图 PNG", path: res.project.svgPreviewPath }] : []),
        ],
      };
    },
    "nb3.stickers": async ({ args, project, signal }) => {
      const pDir = projectDir(project.id);
      ensureDir(pDir);
      let refBuf = null;
      let refMime = "image/png";
      if (args.imagePath) {
        const abs = path.resolve(expandHome(args.imagePath));
        if (fs.existsSync(abs)) {
          refBuf = fs.readFileSync(abs);
          refMime = getMimeByPath(abs);
        }
      }
      const res = await runStickerSheet(CONFIG_FILE, {
        prompt: args.prompt || "cute studio mascot stickers",
        imageBuffer: refBuf,
        mimeType: refMime,
        count: Number(args.count) || 4,
        style: args.style || "diecut-white",
        imageSize: args.imageSize || "1K",
        ingredients: getActiveIngredients(args.useIngredients !== false),
        signal,
      });
      const stamp = Date.now().toString(36);
      const sheetPath = path.join(pDir, `wf_sticker_sheet_${stamp}.png`);
      fs.writeFileSync(sheetPath, res.buffer);
      const sliceDir = path.join(pDir, `wf_stickers_${stamp}`);
      const sliceRes = await sliceStickerSheet(sheetPath, sliceDir, { signal });
      const stickers = Array.isArray(sliceRes?.stickers) ? sliceRes.stickers : [];
      const committed = commitProject(
        project.id,
        (latest) => {
          latest.stickerSheetPath = sheetPath;
          latest.stickers = stickers;
          latest.latestPreviewPath = sheetPath;
        },
        { setActive: false }
      );
      return {
        project: committed,
        path: sheetPath,
        previewImagePath: sheetPath,
        stickers,
        outputs: [
          { kind: "image", label: "贴纸整板 PNG", path: sheetPath },
          ...stickers.map((s) => ({ kind: "image", label: `贴纸 #${s.index}`, path: s.path })),
        ],
      };
    },
    "nb3.formfill": async ({ args, project, signal }) => {
      const pDir = projectDir(project.id);
      ensureDir(pDir);
      const res = await runFormFill(CONFIG_FILE, {
        text: args.text || "FLOW",
        material: args.material || "glossy amber glass",
        backgroundMode: args.backgroundMode || "studio-dark",
        aspectRatio: args.aspectRatio || "16:9",
        imageSize: args.imageSize || "2K",
        extraPrompt: args.extraPrompt || "",
        ingredients: getActiveIngredients(args.useIngredients !== false),
        signal,
      });
      const outPath = path.join(pDir, `wf_formfill_${Date.now().toString(36)}.png`);
      fs.writeFileSync(outPath, res.buffer);
      const committed = commitProject(
        project.id,
        (latest) => {
          latest.formFillPath = outPath;
          latest.latestPreviewPath = outPath;
        },
        { setActive: false }
      );
      return {
        project: committed,
        path: outPath,
        previewImagePath: outPath,
        outputs: [{ kind: "image", label: `Form Fill · ${args.text || "FLOW"}`, path: outPath }],
      };
    },
    "nb3.polish": async ({ args, project, signal }) => {
      const res = await performPolish({
        projectId: project.id,
        prompt: args.prompt || "",
        imageSize: args.imageSize || "2K",
        signal,
      });
      return {
        project: res.project,
        path: res.polishedPath,
        previewImagePath: res.polishedPath,
        outputs: [{ kind: "image", label: "Polish 光影融合图", path: res.polishedPath }],
      };
    },
    "nb3.edit": async ({ args, project, signal }) => {
      const res = await performLayerEdit({
        projectId: project.id,
        layerId: args.layerId,
        layerName: args.layerName,
        layerIndex: args.layerIndex,
        operation: args.operation || "prompt_edit",
        prompt: args.prompt || "",
        targetSize: args.targetSize || "2K",
        aspectRatio: args.aspectRatio || "auto",
        signal,
      });
      return {
        project: res.project,
        path: res.layer?.path || null,
        previewImagePath: res.project.latestPreviewPath || res.layer?.path || null,
        outputs: res.layer?.path ? [{ kind: "image", label: `Edited · ${res.layer.name}`, path: res.layer.path }] : [],
      };
    },
    "compositor.parallax": async ({ args, project, signal }) => {
      const pDir = projectDir(project.id);
      const motion = args.motion || "orbit";
      const outPath = path.join(pDir, `wf_parallax_${motion}_${Date.now().toString(36)}.mp4`);
      const res = await renderParallaxVideo(project, outPath, {
        motion,
        durationSec: Number(args.durationSec) || 4,
        fps: Number(args.fps) === 60 ? 60 : 30,
        intensity: Number.isFinite(args.intensity) ? Number(args.intensity) : 1.0,
        signal,
      });
      const entry = {
        id: `px_${Date.now().toString(36)}`,
        motion,
        durationSec: Number(args.durationSec) || 4,
        fps: Number(args.fps) === 60 ? 60 : 30,
        path: res.outPath,
        createdAt: new Date().toISOString(),
      };
      const committed = commitProject(
        project.id,
        (latest) => {
          latest.parallaxVideos = [...(latest.parallaxVideos || []), entry].slice(-12);
        },
        { setActive: false }
      );
      return {
        project: committed,
        path: res.outPath,
        videoPath: res.outPath,
        outputs: [{ kind: "video", label: `2.5D 视差 MP4 (${motion})`, path: res.outPath }],
      };
    },
    "audio.music": async ({ args, project, signal }) => {
      const prompt = args.prompt || "cinematic warm ambient synth";
      const res = await runLyriaMusic(CONFIG_FILE, {
        prompt, model: args.model, mood: args.mood || "", bpm: args.bpm ? Number(args.bpm) : undefined,
        instrumental: args.instrumental !== false, signal,
      });
      const saved = storeAudioTrack(project, res, {
        kind: "music", prompt, title: `BGM · ${prompt.slice(0, 18)}`, workflow: true,
      });
      return {
        project: saved.project, path: saved.audio.path,
        outputs: [{ kind: "audio", label: res.model === "lyria-4" ? "Lyria 4 BGM" : "Lyria 3.5 BGM", path: saved.audio.path }],
      };
    },
    "audio.tts": async ({ args, project, signal }) => {
      const pDir = projectDir(project.id);
      ensureDir(pDir);
      const res = await runGeminiTts(CONFIG_FILE, {
        text: args.text || args.prompt || "",
        voiceName: args.voiceName || "Kore",
        stylePrompt: args.stylePrompt || "",
        signal,
      });
      const stamp = Date.now().toString(36);
      const outPath = path.join(pDir, `wf_tts_${stamp}${res.ext}`);
      fs.writeFileSync(outPath, res.buffer);
      const entry = {
        id: `aud_${stamp}`,
        kind: "tts",
        title: `TTS(${args.voiceName || "Kore"})`,
        voiceName: args.voiceName || "Kore",
        mimeType: res.mimeType,
        sizeBytes: res.buffer.length,
        path: outPath,
        createdAt: new Date().toISOString(),
      };
      const committed = commitProject(
        project.id,
        (latest) => {
          latest.audioTracks = [...(latest.audioTracks || []), entry].slice(-20);
          if (!latest.timeline) latest.timeline = { clips: [] };
          latest.timeline.voicePath = outPath;
        },
        { setActive: false }
      );
      return {
        project: committed,
        path: outPath,
        outputs: [{ kind: "audio", label: `TTS (${args.voiceName || "Kore"})`, path: outPath }],
      };
    },
    "video.generate": async ({ args, project, signal }) => {
      const pDir = projectDir(project.id);
      ensureDir(pDir);
      const stamp = `${Date.now().toString(36)}_${crypto.randomBytes(6).toString("hex")}`;
      const outPath = path.join(pDir, `wf_vid_${stamp}.mp4`);
      const reqProvider = args.provider || "kinetic";
      const reqOp = args.operation ?? "generate";
      if (!["generate", "extend", "edit"].includes(reqOp)) {
        throw new Error("video.generate operation 必须为 generate、extend 或 edit。");
      }
      if (!["kinetic", "omni", "veo", "auto", "sora"].includes(reqProvider)) {
        throw new Error("video.generate provider 必须为 kinetic、omni、veo 或 auto。");
      }
      if (args.prompt != null && typeof args.prompt !== "string") {
        throw new Error("video.generate prompt 必须为文本。");
      }
      if (reqOp !== "generate" && reqProvider !== "omni") {
        throw new Error(
          `video.generate operation "${reqOp}" requires explicit provider: "omni" (got "${reqProvider}"). Refusing to escalate from local/default provider to paid Omni 1.2 Flash.`
        );
      }
      if ([args.previousInteractionId, args.sourceVideoPath].some(value => value != null && typeof value !== "string")) {
        throw new Error("video.generate previousInteractionId / sourceVideoPath 必须为文本。");
      }
      const prevInteractionId =
        typeof args.previousInteractionId === "string" && args.previousInteractionId.trim()
          ? args.previousInteractionId.trim()
          : null;
      const resolvedSourceVideo =
        typeof args.sourceVideoPath === "string" && args.sourceVideoPath.trim()
          ? path.resolve(expandHome(args.sourceVideoPath))
          : null;
      if (reqOp === "generate" && (prevInteractionId || resolvedSourceVideo)) {
        throw new Error("video.generate 使用已有视频时，请明确指定 operation 为 extend 或 edit。");
      }
      if (args.ingredients != null && !Array.isArray(args.ingredients)) {
        throw new Error("video.generate ingredients 必须为参考图列表。");
      }
      const resolvedIngredients = Array.isArray(args.ingredients)
        ? args.ingredients.map((ing, i) => {
            if (!ing || typeof ing !== "object" || Array.isArray(ing) || typeof ing.path !== "string" || !ing.path.trim()) {
              throw new Error(`ingredients[${i}] must be an object with a non-empty string path.`);
            }
            const image = path.resolve(expandHome(ing.path));
            if (!fs.statSync(image, { throwIfNoEntry: false })?.isFile()) {
              throw new Error(`ingredients[${i}].path 指定的参考图不存在，已停止生成。`);
            }
            return { ...ing, path: image };
          })
        : args.useIngredients === true
          ? getActiveIngredients(true)
          : undefined;
      const resolvedResolution =
        typeof args.resolution === "string" && args.resolution.trim() ? args.resolution.trim() : undefined;
      const reqDurationSec = Number(args.durationSeconds ?? args.durationSec ?? 4);
      if (!Number.isFinite(reqDurationSec) || reqDurationSec <= 0) {
        throw new Error("video.generate durationSeconds / durationSec 必须为正数。");
      }
      const res = await generateStudioVideo(CONFIG_FILE, {
        project,
        provider: reqProvider,
        operation: reqOp,
        prompt: args.prompt || "",
        startImagePath: args.startImagePath ? path.resolve(expandHome(args.startImagePath)) : null,
        endImagePath: args.endImagePath ? path.resolve(expandHome(args.endImagePath)) : null,
        ...(resolvedIngredients !== undefined ? { ingredients: resolvedIngredients } : {}),
        previousInteractionId: prevInteractionId,
        sourceVideoPath: resolvedSourceVideo,
        ...(resolvedResolution !== undefined ? { resolution: resolvedResolution } : {}),
        aspectRatio: args.aspectRatio || "16:9",
        durationSeconds: reqDurationSec,
        motion: args.motion || "orbit",
        outPath,
        workDir: pDir,
        signal,
      });
      const clip = {
        id: `vid_${stamp}`,
        title: `Flow · ${(args.prompt || project.title).slice(0, 20)}`,
        provider: res.provider,
        operation: res.operation || reqOp,
        model: res.model,
        ...(res.interactionId ? { interactionId: res.interactionId } : {}),
        ...(res.previousInteractionId || prevInteractionId
          ? { previousInteractionId: res.previousInteractionId || prevInteractionId }
          : {}),
        ...(res.resolution ? { resolution: res.resolution } : {}),
        path: res.outPath,
        durationSec: res.durationSec || reqDurationSec,
        createdAt: new Date().toISOString(),
      };
      const committed = commitProject(
        project.id,
        (latest) => {
          latest.videoClips = [...(latest.videoClips || []), clip].slice(-20);
        },
        { setActive: false }
      );
      return {
        project: committed,
        path: res.outPath,
        videoPath: res.outPath,
        ...(res.interactionId ? { interactionId: res.interactionId } : {}),
        durationSec: clip.durationSec,
        provider: res.provider,
        operation: clip.operation,
        ...(clip.resolution ? { resolution: clip.resolution } : {}),
        outputs: [{ kind: "video", label: `Video (${res.provider})`, path: res.outPath }],
      };
    },
    "timeline.render": async ({ args, project, signal }) => {
      const pDir = projectDir(project.id);
      ensureDir(pDir);
      let clips = Array.isArray(args.clips) && args.clips.length ? args.clips : [];
      if (!clips.length && args.useProjectStickers && Array.isArray(project.stickers) && project.stickers.length) {
        const motions = ["zoom-in", "pan-right", "zoom-out", "pan-left"];
        clips = project.stickers.slice(0, 6).map((s, idx) => ({
          id: `stk_${idx + 1}`,
          label: `Sticker #${s.index || idx + 1}`,
          path: s.path,
          durationSec: 2.2,
          motion: motions[idx % motions.length],
        }));
      }
      if (!clips.length) clips = project.timeline?.clips || [];
      // Explicit missing BGM/voiceover MUST error instead of silently turning into null!
      let bgmPath = null;
      if (typeof args.bgmPath === "string" && args.bgmPath.trim()) {
        const absBgm = path.resolve(expandHome(args.bgmPath.trim()));
        if (!fs.existsSync(absBgm)) throw new Error(`找不到指定的 BGM 配乐文件：${args.bgmPath}`);
        bgmPath = absBgm;
      }
      let voicePath = null;
      if (typeof args.voicePath === "string" && args.voicePath.trim()) {
        const absVo = path.resolve(expandHome(args.voicePath.trim()));
        if (!fs.existsSync(absVo)) throw new Error(`找不到指定的旁白音频文件：${args.voicePath}`);
        voicePath = absVo;
      }
      const bgmVolume = Number.isFinite(args.bgmVolume) ? Number(args.bgmVolume) : 0.3;
      const voiceVolume = Number.isFinite(args.voiceVolume) ? Number(args.voiceVolume) : 1.0;
      const transitionSec = Number.isFinite(args.transitionSec) ? Number(args.transitionSec) : 0.35;
      const hasExplicitClips = Array.isArray(args.clips) && args.clips.length > 0;
      const derivedFromStickers = !hasExplicitClips && Boolean(args.useProjectStickers) && clips.length > 0;
      // Preserve the no-music behavior of packs with a skipped score step.
      const useBgm = args.bgmPath !== undefined || args.bgmStartSec !== undefined || args.bgmFadeSec !== undefined;
      // Commit timeline configuration BEFORE rendering so concurrent edits made DURING FFmpeg render are NEVER clobbered!
      const beforeRender = commitProject(
        project.id,
        (latest) => {
          if (!latest.timeline) latest.timeline = { clips: [] };
          if (hasExplicitClips || derivedFromStickers) latest.timeline.clips = clips;
          if (useBgm) {
            if (args.bgmPath === undefined) bgmPath = latest.timeline.bgmPath || null;
            const sourceSec = latest.audioTracks?.find(track => track.path === bgmPath)?.durationSec;
            Object.assign(latest.timeline, resolveBgmTiming(latest.timeline, bgmPath, args, sourceSec), { bgmPath });
          }
          if (Number.isFinite(args.bgmVolume)) latest.timeline.bgmVolume = bgmVolume;
          if (args.voicePath !== undefined) latest.timeline.voicePath = voicePath;
          if (Number.isFinite(args.voiceVolume)) latest.timeline.voiceVolume = voiceVolume;
          if (Number.isFinite(args.transitionSec)) latest.timeline.transitionSec = transitionSec;
        },
        { setActive: false }
      );
      const outMp4 = path.join(pDir, `wf_timeline_${Date.now().toString(36)}.mp4`);
      const rendered = await buildSceneTimelineVideo({
        clips,
        bgmPath,
        bgmVolume,
        bgmStartSec: useBgm ? beforeRender.timeline.bgmStartSec : 0,
        bgmFadeSec: useBgm ? beforeRender.timeline.bgmFadeSec : 0,
        voicePath,
        voiceVolume,
        outMp4Path: outMp4,
        width: Number(args.width) || 1280,
        height: Number(args.height) || 720,
        transitionSec,
        signal,
      });
      // Register ONLY renderedPath after async render so concurrent timeline edits survive untouched!
      const committed = commitProject(
        project.id,
        (latest) => {
          if (!latest.timeline) latest.timeline = { clips: [] };
          latest.timeline.renderedPath = rendered.outPath;
          latest.timeline.renderSize = { width: rendered.width, height: rendered.height };
        },
        { setActive: false }
      );
      return {
        project: committed,
        path: rendered.outPath,
        videoPath: rendered.outPath,
        durationSec: rendered.durationSec,
        isFinalTimelineRender: true,
        outputs: [{ kind: "video", label: "Scene Builder 成品 MP4", path: rendered.outPath }],
      };
    },
  };
}

async function buildBootstrapPayload(preferredProjectId) {
  const idx = loadIndex();
  let activeProject = preferredProjectId
    ? loadProject(preferredProjectId)
    : idx.activeProjectId
    ? loadProject(idx.activeProjectId)
    : null;

  const recentProjects = listProjectSummaries();
  if (!activeProject && recentProjects.length > 0) {
    activeProject = loadProject(recentProjects[0].id);
  }

  const quickDirs = discoverQuickDirs(idx);
  const quickImages = quickDirs[0] ? scanImagesInDirectory(quickDirs[0].path, { maxFiles: 18 }) : [];
  const discovered = discoverFlowPacks(DATA_DIR, process.cwd());
  const plaza = await loadPlazaCatalog(DATA_DIR, { cwd: process.cwd() });

  return {
    activeProject,
    recentProjects,
    ingredients: loadIngredients(),
    modules: STUDIO_MODULES,
    workflows: discovered.workflows,
    workflowRoots: discovered.roots,
    plaza,
    ttsVoices: TTS_VOICES,
    apiStatus: getPublicApiStatus(CONFIG_FILE),
    runtimeHealth: getRuntimeHealth(),
    quickDirs,
    quickImages,
    uiBuildId: UI_BUILD_ID,
    dataDir: DATA_DIR,
    exportsDir: EXPORTS_DIR,
  };
}

function summarizeProjectMarkdown(project, svgManifest = null) {
  if (!project) return "No active Craft Flow project.";
  const lines = [
    `## Craft Flow 工程状态 · ${project.title}`,
    `- 工程 ID：\`${project.id}\` | 模式：\`${project.mode}\`（${project.canvasWidth}×${project.canvasHeight}）`,
  ];
  const activeRefs = getActiveIngredients(true);
  if (activeRefs.length > 0) {
    lines.push(`- 已启用参考素材（Ingredients）：${activeRefs.map((r) => `${r.name}[${r.role}]`).join("、")}`);
  }
  if (project.layers?.length) {
    lines.push(`- Extract / Collage 图层（${project.layers.length} 层）：`);
    project.layers.forEach((l, i) => {
      const sel = l.id === project.selectedLayerId ? " **[选中]**" : "";
      lines.push(
        `  - [${i}] \`${l.name}\`${sel}: \`${l.path}\` | (${Math.round(l.x)},${Math.round(l.y)}) ${Math.round(
          l.scale * 100
        )}% ${Math.round(l.rotation)}° v${l.version}`
      );
    });
  }
  if (project.svgPath) {
    lines.push(`- 可编辑 SVG：\`${project.svgPath}\``);
    if (svgManifest?.texts?.length) {
      lines.push(
        `- SVG 文字节点：${svgManifest.texts
          .map((t) => `[${t.textIndex}] "${t.text}" (${t.fill}, ${t.fontSize}px)`)
          .join(" | ")}`
      );
    }
  }
  if (project.stickers?.length) lines.push(`- 已裁切透明贴纸：${project.stickers.length} 张（底表：\`${project.stickerSheetPath}\`）`);
  if (project.formFillPath) lines.push(`- Form Fill 材质塑字：\`${project.formFillPath}\``);
  if (project.brushResultPath) lines.push(`- Image Brush 涂鸦成图：\`${project.brushResultPath}\``);
  if (project.blueprint) {
    lines.push(
      `- Blueprint 空间平面：${project.blueprint.roomName || "Room"}（${project.blueprint.items?.length || 0} 件家具${
        project.blueprint.renderedPath ? `，最新重绘：\`${project.blueprint.renderedPath}\`` : ""
      }）`
    );
  }
  if (project.parallaxVideos?.length) {
    const last = project.parallaxVideos[project.parallaxVideos.length - 1];
    lines.push(`- 2.5D 视差视频（${project.parallaxVideos.length} 条），最新：\`${last.path}\``);
  }
  if (project.videoClips?.length) {
    const last = project.videoClips[project.videoClips.length - 1];
    lines.push(`- 视频镜头（${project.videoClips.length} 条），最新 [${last.provider}]：\`${last.path}\``);
  }
  if (project.audioTracks?.length) {
    lines.push(`- 音轨（${project.audioTracks.length} 条）：${project.audioTracks.map((a) => `[${a.kind}] ${a.title}`).join("、")}`);
  }
  if (project.timeline?.renderedPath) lines.push(`- Scene Builder 成片：\`${project.timeline.renderedPath}\``);
  if (project.workflowRuns?.length) {
    const lastRun = project.workflowRuns[project.workflowRuns.length - 1];
    lines.push(
      `- 扩展工作流最新运行（共 ${project.workflowRuns.length} 次）：[${lastRun.workflowId}] ${lastRun.summary}${
        lastRun.previewImagePath ? ` | 图：\`${lastRun.previewImagePath}\`` : ""
      }${lastRun.videoPath ? ` | 视频：\`${lastRun.videoPath}\`` : ""}`
    );
  }
  if (project.latestPreviewPath) lines.push(`- 最新预览 PNG：\`${project.latestPreviewPath}\``);
  if (project.polishedPath) lines.push(`- 最新 Polish 融合图：\`${project.polishedPath}\``);
  return lines.join("\n");
}

// ============================================================================
// MCP Server Wiring (Complete 12-Module AI-Native Suite)
// ============================================================================

const server = new Server(
  pluginInfo,
  { capabilities: { tools: {}, resources: {} } }
);

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: "Craft Flow Studio",
      description:
        "Complete AI-Native Google Flow creative studio inside Antigravity: all 8 Nano Banana 3 Tools + Ingredients Library + Lyria/TTS Audio + Kinetic & Custom Veo Video + Scene Builder Timeline.",
      mimeType: APP_MIME,
      _meta: {
        ui: {
          prefersBorder: false,
          csp: {
            resourceDomains: ["https://fonts.googleapis.com", "https://fonts.gstatic.com"],
          },
        },
      },
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) {
    throw new Error(`Unknown resource URI: ${request.params.uri}`);
  }
  const htmlPath = getAppHtmlPath();
  if (!fs.existsSync(htmlPath)) throw new Error(`Bundled MCP App HTML not found at ${htmlPath}. Run npm run build.`);
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: APP_MIME,
        text: fs.readFileSync(htmlPath, "utf8"),
        _meta: {
          ui: {
            prefersBorder: false,
            csp: {
              resourceDomains: ["https://fonts.googleapis.com", "https://fonts.gstatic.com"],
            },
          },
        },
      },
    ],
  };
});

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    // ── Model-Visible AI-Native Tools (Full 12-Module Parity!) ──
    {
      name: "open_studio",
      title: "Craft Flow",
      description:
        "Open or LIVE-REFRESH the Craft Flow 12-module studio in Antigravity's side pane or sidebar. Call after any edit tool to sync the user's visible canvas in-place.",
      inputSchema: {
        type: "object",
        properties: {
          mode: { type: "string", enum: ACTIVE_MODULE_IDS },
          workflowId: { type: "string", description: "Optional Flow Pack id to focus when opening mode='flows'." },
          flowsTab: { type: "string", enum: ["installed", "plaza"], description: "Open 'installed' workflows or the 'plaza' marketplace tab." },
          openAudit: { type: "boolean", description: "When true with workflowId, open the source code audit & trust modal immediately." },
          projectId: { type: "string" },
          imagePath: { type: "string" },
          svgPath: { type: "string" },
          title: { type: "string" },
          explodeMode: { type: "boolean" },
          explodeDepth: { type: "number" },
          selectedLayerId: { type: "string" },
          compareMode: { type: "string", enum: ["layers", "polished", "split"] },
        },
      },
      _meta: {
        ui: { resourceUri: APP_URI },
        "com.google.antigravity/ui": {
          entrypoints: [
            { type: "aux_pane", title: "Craft Flow" },
            { type: "global", title: "Craft Flow" },
          ],
        },
      },
    },
    {
      name: "get_studio_state",
      title: "Get Craft Flow State",
      description: "Read the active project state, layers, compact SVG manifest, Ingredients, clips, audio tracks, and exports.",
      inputSchema: { type: "object", properties: { projectId: { type: "string" } } },
    },
    {
      name: "flow_browser_task",
      title: "Craft Flow · Browser task",
      description: "Only for an explicit Craft Flow price or generation request with a taskId. Start with inspect. Use Antigravity's built-in browser and the visible official Flow editor only. Let the user sign in and select a project. Report quote and STOP. Only after the user confirms in Craft Flow, recheck all fields and claim once to get the literal prompt. Never retry submission. Report downloaded with the exact title and new original basename, or blocked on uncertainty. Never handle credentials or use APIs.",
      inputSchema: {
        type: "object", required: ["taskId", "action"], additionalProperties: false,
        properties: {
          taskId: { type: "string", maxLength: 36 },
          action: { type: "string", enum: ["inspect", "quote", "claim", "downloaded", "blocked"] },
          projectUrl: { type: "string", description: "Canonical https://flow.google.com/project/<uuid> without query or fragment" },
          title: { type: "string", maxLength: 160, description: "Project title for quote. Artwork title for downloaded." },
          mode: { type: "string", enum: ["image", "video"] }, count: { type: "integer", enum: [1] },
          credits: { type: "integer", minimum: 0 }, details: { type: "string", maxLength: 200, description: "Exact visible model and generation settings" },
          filename: { type: "string", maxLength: 255, description: "Only the new approved download's filename, without a path" },
        },
      },
      _meta: { ui: { visibility: ["model"] } },
    },
    {
      name: "extract_layers",
      title: "Extract RGBA Layers",
      description: "Decompose a local image (or generate from text) into 2-6 pixel-aligned RGBA layers with clean background inpainting.",
      inputSchema: {
        type: "object",
        properties: {
          imagePath: { type: "string" },
          prompt: { type: "string" },
          layerCount: { type: "number" },
          imageSize: { type: "string", enum: ["1K", "2K"] },
          aspectRatio: { type: "string" },
          title: { type: "string" },
          useIngredients: { type: "boolean" },
        },
      },
    },
    {
      name: "update_layers",
      title: "Transform & Arrange Layers",
      description: "Batch-update layer transforms (x/y/dx/dy/scale/rotation/opacity/feather/filters/flip/visible/locked/zIndex/name/delete) and canvasBg/explodeMode.",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string" },
          expectedRev: { type: "number", description: "Optional optimistic revision guard; required when deleting a layer by layerIndex instead of stable layerId." },
          patches: {
            type: "array",
            items: {
              type: "object",
              properties: {
                layerId: { type: "string" },
                layerName: { type: "string" },
                layerIndex: { type: "number" },
                x: { type: "number" },
                y: { type: "number" },
                dx: { type: "number" },
                dy: { type: "number" },
                scale: { type: "number" },
                rotation: { type: "number" },
                opacity: { type: "number" },
                feather: { type: "number" },
                brightness: { type: "number" },
                contrast: { type: "number" },
                saturation: { type: "number" },
                blur: { type: "number" },
                flipX: { type: "boolean" },
                flipY: { type: "boolean" },
                visible: { type: "boolean" },
                locked: { type: "boolean" },
                zIndex: { type: "number" },
                name: { type: "string" },
                delete: { type: "boolean" },
              },
            },
          },
          selectedLayerId: { type: "string" },
          canvasBg: { type: "string" },
          explodeMode: { type: "boolean" },
          explodeDepth: { type: "number" },
        },
      },
    },
    {
      name: "edit_layer",
      title: "Edit / Upscale (2K·4K·8K) / Inpaint / Outpaint / Crop Single Layer",
      description: "Run prompt_edit, upscale (2K/4K/8K native NB3 UPSCALE), cutout, inpaint (with maskPath/maskDataUrl), outpaint, crop, replace, or revert on a single Extract/Collage layer.",
      inputSchema: {
        type: "object",
        required: ["operation"],
        properties: {
          projectId: { type: "string" },
          layerId: { type: "string" },
          layerName: { type: "string" },
          layerIndex: { type: "number" },
          operation: { type: "string", enum: ["prompt_edit", "upscale", "cutout", "inpaint", "outpaint", "crop", "replace", "revert"] },
          prompt: { type: "string" },
          targetSize: { type: "string", enum: ["1K", "2K", "4K", "8K"] },
          aspectRatio: { type: "string" },
          direction: { type: "string", enum: ["all", "left", "right", "top", "bottom"] },
          cropBox: {
            type: "object",
            properties: { x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" } },
          },
          maskPath: { type: "string", description: "Optional binary PNG mask file path for operation='inpaint'." },
          maskDataUrl: { type: "string", description: "Optional base64 PNG mask data URL for operation='inpaint'." },
          replacePath: { type: "string" },
        },
      },
    },
    {
      name: "add_layer",
      title: "Add Image Layer",
      description: "Add a local image as a new layer in Extract/Collage (set autoCutout=true to automatically isolate onto RGBA).",
      inputSchema: {
        type: "object",
        required: ["imagePath"],
        properties: {
          projectId: { type: "string" },
          imagePath: { type: "string" },
          name: { type: "string" },
          autoCutout: { type: "boolean" },
        },
      },
    },
    {
      name: "generate_layered_svg",
      title: "Generate Editable Layered SVG",
      description: "Generate or convert an image into an editable layered SVG (SVG_LAYERING) with live <text> and semantic <g> layers.",
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string" },
          imagePath: { type: "string" },
          aspectRatio: { type: "string" },
          imageSize: { type: "string", enum: ["1K", "2K"] },
          title: { type: "string" },
          useIngredients: { type: "boolean" },
        },
      },
    },
    {
      name: "inspect_svg",
      title: "Inspect SVG Semantic Tree",
      description: "Return compact, bounded semantic JSON of an SVG (texts, groups, embedded images, shapes — truncated cleanly on huge SVGs) without base64 bloat.",
      inputSchema: { type: "object", properties: { projectId: { type: "string" }, svgPath: { type: "string" } } },
    },
    {
      name: "edit_svg",
      title: "Edit Live SVG Nodes & Embedded Images",
      description: "Patch SVG <text>/style/filters/transforms/add_text/remove_node, or run AI edit_image (prompt_edit/cutout/outpaint) on an embedded SVG <image> layer, and rasterize preview PNG.",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string" },
          svgPath: { type: "string" },
          expectedRev: { type: "number", description: "Optional optimistic revision guard to reject edits against a stale SVG project version." },
          writeBack: { type: "boolean", description: "When true with svgPath, also write the sanitized updated SVG back to svgPath." },
          operations: { type: "array", items: { type: "object" } },
          editEmbeddedImage: {
            type: "object",
            description: "Optional AI edit on an embedded <image> inside the SVG.",
            properties: {
              id: { type: "string" },
              imageIndex: { type: "number" },
              expectedImageSha: { type: "string" },
              operation: { type: "string", enum: ["prompt_edit", "cutout", "outpaint"] },
              prompt: { type: "string" },
            },
          },
        },
      },
    },
    {
      name: "manage_ingredients",
      title: "Manage Ingredients & Characters Library",
      description: "List, add, toggle active, update, or remove up to 14 reference images (Characters / Products / Styles) automatically injected across all Craft Flow tools.",
      inputSchema: {
        type: "object",
        required: ["action"],
        properties: {
          action: { type: "string", enum: ["list", "add", "toggle", "update", "remove", "clear_active"] },
          id: { type: "string" },
          imagePath: { type: "string" },
          dataUrl: { type: "string" },
          name: { type: "string" },
          role: { type: "string", enum: ["character", "product", "style", "prop", "scene"] },
          notes: { type: "string" },
          active: { type: "boolean" },
        },
      },
    },
    {
      name: "render_parallax",
      title: "Render 2.5D Parallax Poster MP4",
      description: "Render a silky 30/60fps 2.5D parallax motion MP4 video from the active project's Extract layers.",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string" },
          motion: { type: "string", enum: ["orbit", "dolly-in", "pan-horizontal", "float-breathe", "dramatic-reveal"] },
          durationSec: { type: "number" },
          fps: { type: "number" },
          intensity: { type: "number" },
        },
      },
    },
    {
      name: "create_collage",
      title: "Create Multi-Image RGBA Collage",
      description: "Build a multi-image collage from local paths: optional background + auto-cutout foreground subjects, with optional 1-click Polish lighting harmonization.",
      inputSchema: {
        type: "object",
        required: ["imagePaths"],
        properties: {
          projectId: { type: "string" },
          imagePaths: { type: "array", items: { type: "string" } },
          autoCutoutForegrounds: { type: "boolean" },
          polishPrompt: { type: "string" },
          runPolish: { type: "boolean" },
          title: { type: "string" },
        },
      },
    },
    {
      name: "create_stickers",
      title: "Sticker Maker (RGBA Sheet + Auto-Slice)",
      description: "Generate native transparent RGBA die-cut stickers (1, 4, 6, or 9) and automatically slice each sticker into an individual trimmed transparent PNG.",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string" },
          prompt: { type: "string" },
          imagePath: { type: "string" },
          count: { type: "number" },
          style: { type: "string", enum: ["diecut-white", "holographic", "handdrawn", "3d-vinyl", "clean-rgba"] },
          imageSize: { type: "string", enum: ["1K", "2K"] },
        },
      },
    },
    {
      name: "create_form_fill",
      title: "Form Fill Sculpted Typography",
      description: "Sculpt exact text out of physical objects/materials (e.g. 'TOMATO' made of ripe tomatoes, frosted amber glass, ceramic) on dark/cream/transparent background.",
      inputSchema: {
        type: "object",
        required: ["text", "material"],
        properties: {
          projectId: { type: "string" },
          text: { type: "string" },
          material: { type: "string" },
          backgroundMode: { type: "string", enum: ["studio-dark", "cream-paper", "transparent"] },
          aspectRatio: { type: "string" },
          imageSize: { type: "string", enum: ["1K", "2K"] },
          extraPrompt: { type: "string" },
        },
      },
    },
    {
      name: "run_image_brush",
      title: "Image Brush Sketch-to-Image",
      description: "Render artwork guided by a colored sketch/doodle image (and optional base photo) using Nano Banana 3.",
      inputSchema: {
        type: "object",
        required: ["sketchPath"],
        properties: {
          projectId: { type: "string" },
          sketchPath: { type: "string" },
          baseImagePath: { type: "string" },
          prompt: { type: "string" },
          strength: { type: "string", enum: ["faithful", "balanced", "creative"] },
          aspectRatio: { type: "string" },
          imageSize: { type: "string", enum: ["1K", "2K"] },
        },
      },
    },
    {
      name: "blueprint_studio",
      title: "Blueprint Editor (2D Floorplan ↔ 3D Room)",
      description: "Analyze a room photo into an editable 2D top-down floorplan JSON (action='analyze'), or re-render the room matching modified furniture positions/rotations (action='render').",
      inputSchema: {
        type: "object",
        required: ["action"],
        properties: {
          projectId: { type: "string" },
          action: { type: "string", enum: ["analyze", "render"] },
          imagePath: { type: "string", description: "Room photo path for action='analyze'." },
          items: { type: "array", items: { type: "object" }, description: "Modified furniture items for action='render'." },
          prompt: { type: "string" },
          imageSize: { type: "string", enum: ["1K", "2K"] },
        },
      },
    },
    {
      name: "generate_audio",
      title: "Audio Studio (Lyria 4, Lyria 3.5 & Gemini TTS)",
      description: "Paid API only. Compose music or synthesize Gemini 3.8 Flash TTS narration. Lyria 4 costs $0.10 per generation or edit via a paid Gemini API key. Lyria 3.5 costs $0.08. Never spends Flow Music credits. Confirm the paid route before submitting.",
      inputSchema: {
        type: "object",
        required: ["kind"],
        properties: {
          projectId: { type: "string" },
          kind: { type: "string", enum: ["music", "tts"] },
          model: { type: "string", enum: LYRIA_MODELS, default: LEGACY_LYRIA_MODEL, description: "Music only. Use lyria-4 for 45s to 5min, instrumental references or edits. Omitted model preserves 3.5." },
          useGeminiKey: { type: "boolean", description: "Explicitly use the configured Gemini API key on the official endpoint for this Lyria 4 request only, even if Vertex is selected. Requires user consent." },
          referenceDataUrl: { type: "string", description: "Lyria 4 only. One base64 MP3/WAV instrumental reference, 3–307s, up to 6 MiB. Sent to the configured API." },
          editTrackId: { type: "string", description: "Lyria 4 only. Give the ID of an editable project track and describe a change in prompt. Saves a new take. Excludes referenceDataUrl." },
          prompt: { type: "string", description: "Music style prompt (kind='music') or spoken script (kind='tts')." },
          mood: { type: "string" },
          bpm: { type: "number" },
          instrumental: { type: "boolean" },
          voiceName: { type: "string", description: "TTS voice: Kore, Puck, Charon, Aoede, Fenrir, Zephyr, Leda, Orus." },
          stylePrompt: { type: "string", description: "Optional delivery style for TTS." },
          title: { type: "string" },
        },
      },
    },
    {
      name: "generate_video",
      title: "Video Studio (Gemini Omni 1.2 Flash / Kinetic / Custom Veo)",
      description: "Generate, extend, or conversationally edit AI video clips with synchronized native audio via Gemini Omni 1.2 Flash ('omni', default — 3-15s, 360p/720p/1080p/4k, start/end frames, up to 6 active Ingredients, multi-turn extend & edit), or use local Kinetic 2.5D motion ('kinetic') or custom Veo gateway ('veo' / 'auto').",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string" },
          provider: { type: "string", enum: ["omni", "kinetic", "veo", "auto"] },
          operation: { type: "string", enum: ["generate", "extend", "edit"], description: "Video workflow: 'generate' (new clip, default), 'extend' (3-10s continuation), or 'edit' (conversational video editing)." },
          prompt: { type: "string" },
          clipId: { type: "string", description: "Optional existing clip ID in project.videoClips to extend or edit (auto-resolves previousInteractionId / sourceVideoPath)." },
          previousInteractionId: { type: "string", description: "Optional Gemini Interactions ID for zero-upload multi-turn video extend or edit." },
          sourceVideoPath: { type: "string", description: "Optional local MP4/WebM path to extend or edit when not using previousInteractionId." },
          startImagePath: { type: "string" },
          endImagePath: { type: "string" },
          useIngredients: { type: "boolean", description: "When true (default), inject up to 6 active Ingredients reference images into Gemini Omni 1.2 Flash." },
          aspectRatio: { type: "string", enum: ["16:9", "9:16", "1:1"] },
          durationSeconds: { type: "number", description: "Clip duration in whole seconds (Omni generate: 3-15s; Omni start+end frame or extend: 3-10s; Kinetic: 2-12s)." },
          motion: { type: "string", enum: ["orbit", "dolly-in", "pan-horizontal", "zoom-out", "float-breathe"] },
          resolution: { type: "string", enum: ["360p", "720p", "1080p", "4k"] },
          title: { type: "string" },
        },
      },
    },
    {
      name: "build_scene_timeline",
      title: "Scene Builder Timeline & MP4 Render",
      description: "Configure trimmable clips (video with native audio or still frames) + BGM + voiceover in the Scene Builder timeline and headlessly render a stitched, crossfaded, audio-mixed MP4 film.",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string" },
          clips: {
            type: "array",
            items: {
              type: "object",
              properties: {
                path: { type: "string" },
                label: { type: "string" },
                durationSec: { type: "number" },
                trimStart: { type: "number", description: "Optional trim in-point in seconds (>=0)." },
                trimEnd: { type: "number", description: "Optional trim out-point in seconds (> trimStart)." },
                muteAudio: { type: "boolean", description: "Optional: mute this clip's native audio track." },
                motion: { type: "string" },
              },
            },
          },
          preserveClipAudio: { type: "boolean", description: "Preserve & crossfade native audio from video clips (default true)." },
          bgmPath: { type: "string" },
          bgmVolume: { type: "number" },
          bgmStartSec: { type: "number", minimum: 0, description: "Start the music at this source position in seconds. Resets on track change. Loops as needed." },
          bgmFadeSec: { type: "number", minimum: 0, description: "Seconds for each BGM fade-in and fade-out, capped at half the scene length. Zero disables fades." },
          voicePath: { type: "string" },
          voiceVolume: { type: "number" },
          transitionSec: { type: "number" },
          width: { type: "number" },
          height: { type: "number" },
          render: { type: "boolean", description: "Set true (default) to render final MP4 immediately." },
        },
      },
    },
    {
      name: "caption_video",
      title: "Transcribe (.srt) & Burn Styled Video Captions",
      description: "Transcribe speech in any video/audio file to timestamped SubRip (.srt) via Gemini 3.8 Flash (action='transcribe'), burn styled CJK+Latin captions into an MP4 (action='burn' with srtText or srtPath), or do both in one step (action='auto', default).",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string" },
          action: { type: "string", enum: ["auto", "transcribe", "burn"] },
          videoPath: { type: "string", description: "Optional local video/audio path; defaults to active project's latest rendered timeline or video clip." },
          language: { type: "string", description: "Optional language hint (e.g. 'zh-CN', 'en')." },
          prompt: { type: "string", description: "Optional terminology or caption style hint for transcription." },
          srtPath: { type: "string", description: "Optional local .srt file path for action='burn'." },
          srtText: { type: "string", description: "Optional inline SubRip (.srt) text for action='burn'." },
          style: { type: "string", enum: ["pill", "outline", "editorial"], description: "Caption visual style: pill (default), outline, or editorial." },
          position: { type: "string", enum: ["bottom", "top", "center"] },
          fontSize: { type: "number", description: "Optional font size in pixels (0 = auto-scaled to video height)." },
        },
      },
    },
    {
      name: "polish_project",
      title: "Polish Composite via Nano Banana 3",
      description: "Headlessly composite current Extract/Collage layers or rasterize SVG and run Nano Banana 3 Polish lighting harmonization.",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string" },
          prompt: { type: "string" },
          imageSize: { type: "string", enum: ["1K", "2K"] },
        },
      },
    },
    {
      name: "export_project",
      title: "Export Project Assets",
      description: "Headlessly export composite_png, all_layers, svg, svg_png, stickers_dir, video_mp4, or audio to any local directory.",
      inputSchema: {
        type: "object",
        required: ["kind"],
        properties: {
          projectId: { type: "string" },
          kind: { type: "string", enum: ["composite_png", "all_layers", "svg", "svg_png", "stickers_dir", "video_mp4", "audio"] },
          targetDir: { type: "string" },
          filename: { type: "string" },
        },
      },
    },
    {
      name: "list_workflows",
      title: "List Open Flow Packs (Custom Workflows)",
      description: "Discover and list all built-in, user (~/.craft-flow/workflows/), and workspace (.craft-flow/workflows/) Craft Flow workflow packs with their input schemas, runtime level, trust state, and pinned state.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "run_flow_pack",
      title: "Run Open Flow Pack Workflow",
      description: "Execute any discovered Craft Flow workflow pack (e.g. 'naked-eye-3d', 'x-article-cover', 'sticker-to-reel', or installed community packs). External Level 2 scripts MUST be reviewed and trusted by the user inside Craft Flow's UI first (agents cannot self-trust).",
      inputSchema: {
        type: "object",
        required: ["workflowId"],
        properties: {
          workflowId: { type: "string", description: "Flow Pack id (from list_workflows), e.g. 'naked-eye-3d'." },
          projectId: { type: "string", description: "Optional target projectId. When omitted, packs with projectScope='new' create a fresh project to avoid overwriting active layers." },
          inputs: { type: "object", description: "Key-value map matching the workflow's inputs schema." },
        },
      },
    },
    {
      name: "create_flow_pack",
      title: "Create / Scaffold New Custom Flow Pack",
      description: "Create a brand-new reusable Craft Flow workflow pack (Level 1 declarative flow.json or Level 2 flow.json + run.py/run.mjs) inside ~/.craft-flow/workflows/ or workspace .craft-flow/workflows/ and hot-register it immediately.",
      inputSchema: {
        type: "object",
        required: ["id", "name"],
        properties: {
          id: { type: "string", description: "Slug id (lowercase letters, digits, dashes), e.g. 'vintage-polaroid'." },
          name: { type: "string" },
          zhName: { type: "string" },
          badge: { type: "string" },
          description: { type: "string" },
          runtime: { type: "string", enum: ["declarative", "script"] },
          scope: { type: "string", enum: ["user", "workspace"] },
          inputs: { type: "array", items: { type: "object" } },
          steps: { type: "array", items: { type: "object" }, description: "Declarative steps for runtime='declarative'." },
          preSteps: { type: "array", items: { type: "object" }, description: "Optional built-in pre-steps before script for runtime='script'." },
          entry: { type: "string", description: "Script filename for runtime='script', e.g. 'run.py' or 'run.mjs'." },
          scriptCode: { type: "string", description: "Source code for the script entry file." },
          nextModule: { type: "string" },
          pin: { type: "boolean" },
        },
      },
    },
    {
      name: "manage_flow_packs",
      title: "Install / Uninstall / Inspect / Pin / Revoke Flow Packs",
      description: "Browse/install Flow Packs from the Plaza (action='browse_plaza' or 'install' via workflowId / HTTPS GitHub sourceUrl / localDir), inspect all pack files & SHA-256 tree digest ('inspect_source'), uninstall ('uninstall'), pin/unpin onto the left rail ('pin'/'unpin'), or revoke external script trust ('untrust'). Approving trust for Level 2 scripts is UI-only.",
      inputSchema: {
        type: "object",
        required: ["action"],
        properties: {
          action: {
            type: "string",
            enum: ["browse_plaza", "install", "uninstall", "inspect_source", "pin", "unpin", "untrust"],
          },
          workflowId: { type: "string" },
          community: { type: "string", enum: ["refresh", "cache"], description: "Explicitly refresh the public community catalog when browsing. Defaults to cache only." },
          communitySha256: { type: "string", pattern: "^[a-f0-9]{64}$", description: "Use the exact digest returned with a community card to inspect or install it." },
          sourceUrl: { type: "string", description: "Optional HTTPS GitHub tree/blob/raw URL for action='install'." },
          localDir: { type: "string", description: "Optional local directory containing flow.json for action='install'." },
          remoteRegistryUrl: { type: "string", description: "Optional HTTPS remote registry.json URL for action='browse_plaza' or 'install'." },
          pin: { type: "boolean", description: "Pin to left rail upon install." },
        },
      },
    },

    // ── App-Only UI Helpers ──
    {
      name: "studio_flow_tasks",
      title: "Flow tasks",
      description: "App-only local task history and pending imports. Does not contact Flow.",
      inputSchema: { type:"object",properties:{},additionalProperties:false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_plugin_update",
      title: "Craft Flow updates",
      description: "App-only release check and user-confirmed installation.",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["auto", "check", "stable", "install"] },
          id: { type: "string", maxLength: 36 },
          archive: { type: "string", maxLength: 5592408 },
        },
        required: ["action"], additionalProperties: false,
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_bootstrap",
      title: "Bootstrap Craft Flow",
      description: "App-only bootstrap payload.",
      inputSchema: { type: "object", properties: { projectId: { type: "string" }, refreshRuntime: { type: "boolean" }, flowSetup: { type: "boolean" } } },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_scan_images",
      title: "Scan Local Images",
      description: "App-only directory scan.",
      inputSchema: { type: "object", properties: { directory: { type: "string" }, maxFiles: { type: "number" } } },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_load_asset",
      title: "Load Local Asset",
      description: "App-only binary/SVG/audio/video asset loader.",
      inputSchema: {
        type: "object",
        required: ["path"],
        properties: {
          path: { type: "string" },
          expectedSha: { type: "string" },
          audioChunk: { type: "integer", minimum: 0, description: "Opt into chunked playback of oversized MP3/WAV. Start at zero." },
        },
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_upload_image",
      title: "Upload Image",
      description: "App-only dropped image persistence.",
      inputSchema: {
        type: "object",
        required: ["dataUrl"],
        properties: { name: { type: "string" }, dataUrl: { type: "string" }, projectId: { type: "string" } },
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_run_extract",
      title: "UI Extract",
      description: "App-only Extract runner.",
      inputSchema: { type: "object", properties: {} },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_run_svg",
      title: "UI SVG",
      description: "App-only SVG runner.",
      inputSchema: { type: "object", properties: {} },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_load_local_svg",
      title: "UI Open Local SVG",
      description: "App-only local SVG opener.",
      inputSchema: { type: "object", required: ["svgPath"], properties: { svgPath: { type: "string" }, title: { type: "string" } } },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_edit_layer",
      title: "UI Edit Layer",
      description: "App-only single layer edit.",
      inputSchema: { type: "object", properties: {} },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_add_layer",
      title: "UI Add Layer",
      description: "App-only add layer.",
      inputSchema: { type: "object", properties: {} },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_polish",
      title: "UI Polish",
      description: "App-only Polish.",
      inputSchema: { type: "object", properties: {} },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_save_project",
      title: "UI Save Project",
      description: "App-only eager project save.",
      inputSchema: { type: "object", required: ["project"], properties: { project: { type: "object" }, svgText: { type: "string" } } },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_export",
      title: "UI Export",
      description: "App-only export.",
      inputSchema: { type: "object", properties: {} },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_open_project",
      title: "UI Switch Project",
      description: "App-only project switch.",
      inputSchema: { type: "object", required: ["projectId"], properties: { projectId: { type: "string" } } },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_delete_project",
      title: "UI Delete Project",
      description: "App-only project delete.",
      inputSchema: { type: "object", required: ["projectId"], properties: { projectId: { type: "string" } } },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_save_config",
      title: "UI Save Config",
      description: "App-only save Gemini API Key / Google OAuth (Vertex AI ADC) / Veo settings.",
      inputSchema: { type: "object", properties: {} },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_flow_music",
      title: "Flow Music",
      description: "App-only. Connect a visible Flow Music conversation, prepare a draft, send only with single-use unpriced confirmation, collect its MP3, or import local audio. No API billing.",
      inputSchema: {
        type: "object", required: ["action"],
        properties: {
          action: { type: "string", enum: ["open", "import", "cancel", "inspect", "draft", "confirmSend", "collect", "forget", "reviewExisting", "collectExisting"] },
          connectionId: { type: "string", maxLength: 36 }, approvalId: { type: "string", maxLength: 36 },
          selectionId: { type:"string", maxLength:36 },
          candidateId: { type:"string", maxLength:36 },
          background: { type:"boolean" }, pendingId: { type: "string", maxLength: 36 }, acceptUnpriced: { type: "boolean" },
          prompt: { type: "string", maxLength: 4000 },
          projectId: { type: "string" }, name: { type: "string" }, transferId: { type: "string" },
          total: { type: "integer" }, offset: { type: "integer" }, chunk: { type: "string" },
        },
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_google_flow",
      title: "Google Flow",
      description: "App-only Google Flow project controls. Require an explicit single-use credit confirmation for each generation.",
      inputSchema: {
        type: "object", required: ["action"], additionalProperties: false,
        properties: {
          action: { type: "string", enum: ["open", "image", "upload", "cancel", "disconnect", "status", "quote", "generate", "latest",
            "browserStart", "browserStatus", "browserConfirm", "browserStop", "browserReceive",
            ...folderActions,
            "macAccounts", "macProjects", "macSwitch", "macAddAccount", "macForgetAccount",
            "macConnect", "macModels", "macBackground", "macTrack", "macImport", "macRecover", "macReview", "macOpenOriginal", "macCollect", "macEndRecovery", "macOpen", "macPermission", "macStart", "macPoll",
            "macCreate", "macShow", "macSelect", "macUseWindow", "macStop", "macResume", "macContinue", "macForget", "macSetBackend"] },
          backend: { type: "string", enum: ["chrome", "edge", "ego-lite"] },
          accountId: { type:"string", maxLength:36 },
          mediaTitle: { type: "string", maxLength: 160 },
          mediaIndex: { type: "integer", minimum: 0, maximum: 1800 },
          trackInPanel: { type: "boolean" }, expires: { type:"integer" }, model: { type:"string", maxLength:64 },
          taskId: { type: "string", maxLength: 36 }, projectUrl: { type: "string", maxLength: 100 },
          mode: { type: "string", enum: ["image", "video"] }, prompt: { type: "string", maxLength: 5000 },
          linkId: { type: "string", maxLength: 64 }, quoteId: { type: "string" }, credits: { type: "integer", minimum: 0 },
          downloadOriginal: { type: "boolean" }, videoTitle: { type: "string", maxLength: 160 },
          projectId: { type: "string" }, dataUrl: { type: "string" },
          transferId: { type: "string" }, offset: { type: "integer" },
          total: { type: "integer" }, chunk: { type: "string" },
        },
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_google_account",
      title: "Craft Flow · Google Account",
      description: "App-only Google sign-in, account status and local sign-out. Separate from generation credentials.",
      inputSchema: {
        type: "object", required: ["action"], additionalProperties: false,
        properties: { action: { type: "string", enum: ["login", "status", "logout", "cancel"] } },
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_vertex_login",
      title: "UI Google OAuth (Vertex AI ADC) Login",
      description: "App-only interactive browser OAuth login via official gcloud auth application-default login.",
      inputSchema: { type: "object", properties: {} },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_run_brush",
      title: "UI Run Image Brush",
      description: "App-only brush runner accepting sketchDataUrl directly from canvas.",
      inputSchema: { type: "object", properties: {} },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_edit_svg_image",
      title: "UI Edit Embedded SVG Image",
      description: "App-only AI edit on embedded SVG <image>.",
      inputSchema: { type: "object", properties: {} },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_refresh_workflows",
      title: "UI Refresh Flow Packs",
      description: "App-only Flow Pack discovery reload.",
      inputSchema: { type: "object", properties: {
        community: { type: "string", enum: ["refresh", "cache"] },
        recoveryFor: { type: "string", description: "Only list interrupted AI runs for this built-in workflow." },
      } },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_run_flow_pack",
      title: "UI Run Flow Pack",
      description: "App-only Flow Pack execution.",
      inputSchema: { type: "object", properties: {} },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_manage_flow_packs",
      title: "UI Manage Flow Packs",
      description: "App-only Flow Pack pin/trust manager.",
      inputSchema: { type: "object", properties: {} },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_create_flow_pack",
      title: "UI Scaffold Flow Pack",
      description: "App-only Flow Pack scaffolder.",
      inputSchema: { type: "object", properties: {} },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_create_project",
      title: "UI Create Project",
      description: "App-only fresh project creator returning server-assigned projectId.",
      inputSchema: { type: "object", properties: { mode: { type: "string" }, title: { type: "string" } } },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "studio_check_rev",
      title: "UI Check Project Revision",
      description: "App-only lightweight project revision poller for Chat <-> Side-Pane sync.",
      inputSchema: { type: "object", properties: { projectId: { type: "string" }, knownRev: { type: "number" }, musicPendingId: { type: "string", maxLength:36 } } },
      _meta: { ui: { visibility: ["app"] } },
    },
  ],
}));

// ============================================================================
// Tool Call Router
// ============================================================================

function normalizeBlueprintItems(items) {
  if (!Array.isArray(items)) return [];
  return items.map((it, idx) => ({
    id: String(it?.id || `item_${idx + 1}`),
    name: String(it?.name || `Item ${idx + 1}`).slice(0, 48),
    category: String(it?.category || "decor").slice(0, 24),
    xPct: Math.max(0, Math.min(96, Number(it?.xPct) || 40)),
    yPct: Math.max(0, Math.min(96, Number(it?.yPct) || 40)),
    wPct: Math.max(4, Math.min(80, Number(it?.wPct) || 18)),
    hPct: Math.max(4, Math.min(80, Number(it?.hPct) || 16)),
    rotation: Number.isFinite(Number(it?.rotation)) ? Number(it.rotation) : 0,
    color: /^#[0-9a-fA-F]{6}$/.test(String(it?.color || "")) ? String(it.color) : "#E85432",
  }));
}

function makeProgressNotifier(request, extra) {
  const token = request?.params?._meta?.progressToken;
  if (token === undefined || token === null || typeof extra?.sendNotification !== "function") {
    return () => {};
  }
  return ({ progress = 0, total = 100, message = "" } = {}) => {
    try {
      Promise.resolve(
        extra.sendNotification({
          method: "notifications/progress",
          params: {
            progressToken: token,
            progress,
            total,
            ...(message ? { message } : {}),
          },
        })
      ).catch(() => {});
    } catch {}
  };
}

const ALWAYS_READ_ONLY_TOOLS = new Set([
  "get_studio_state",
  "inspect_svg",
  "list_workflows",
  "studio_bootstrap",
  "studio_load_asset",
  "studio_refresh_workflows",
  "studio_check_rev",
  "studio_vertex_login",
]);

function requiresWritableHardlinkStorage(name, args) {
  if (name === "studio_flow_music") return ["import", "confirmSend", "collect", "collectExisting"].includes(args.action);
  if (name === "studio_google_flow") return ["image", "upload", "generate", "latest", "macImport", "macCollect", "browserConfirm", "browserReceive"].includes(args.action);
  if (name === "flow_browser_task") return false;
  if (name === "studio_google_account") return args.action === "login";
  if (ALWAYS_READ_ONLY_TOOLS.has(name)) return false;
  if (name === "open_studio") {
    return Boolean(
      (typeof args?.svgPath === "string" && args.svgPath.trim()) ||
        (typeof args?.imagePath === "string" && args.imagePath.trim())
    );
  }
  if (name === "manage_ingredients") {
    const act = String(args?.action || "list").toLowerCase();
    return act !== "list";
  }
  if (name === "manage_flow_packs" || name === "studio_manage_flow_packs") {
    const act = String(args?.action || "list").toLowerCase();
    return !["list", "inspect_source", "browse_plaza", "recipe_preview"].includes(act);
  }
  return true;
}

server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
  const { name, arguments: args = {} } = request.params;
  if (shuttingDown) throw new Error("Craft Flow 正在关闭，无法接收新任务。");
  const signal = extra?.signal
    ? (typeof AbortSignal.any === "function"
        ? AbortSignal.any([extra.signal, shutdownAbortController.signal])
        : extra.signal)
    : shutdownAbortController.signal;
  const onProgress = makeProgressNotifier(request, extra);

  if (name === "studio_flow_tasks") {
    if(Object.keys(args).length)throw new Error("No task parameters expected.");
    return {structuredContent:tasks.list(),content:[{type:"text",text:"Local Flow tasks"}]};
  }
  // Updates must drain on shutdown but never count themselves as a busy studio.
  const isUpdate = name === "studio_plugin_update";
  if (!isUpdate) activeCalls++;
  let finishCall;
  const callDone = new Promise((resolve) => {
    finishCall = resolve;
  });
  activeCallPromises.add(callDone);
  try {
    if (isUpdate) {
      const status = await updatePlugin(args, signal);
      return { structuredContent: status, content: [{ type: "text", text: "Craft Flow update · " + status.state }] };
    }
    // Centralized fail-closed storage preflight (including resolved target project dir!) BEFORE any billable AI call or file write!
    if (requiresWritableHardlinkStorage(name, args)) {
      const targetProjId =
        (typeof args?.projectId === "string" && args.projectId.trim()) ||
        (typeof args?.project?.id === "string" && args.project.id.trim()) ||
        null;
      assertStudioStorageReady(targetProjId);
    }
    // 1. open_studio
    if (name === "open_studio") {
      const hasExplicitProjectId =
        Object.prototype.hasOwnProperty.call(args, "projectId") &&
        args.projectId !== undefined &&
        args.projectId !== null;
      let preferredId = hasExplicitProjectId ? String(args.projectId).trim() : null;
      if (hasExplicitProjectId) {
        if (!preferredId || !loadProject(preferredId)) {
          const avail = loadIndex().projectIds.slice(0, 6).join(", ") || "（暂无）";
          return {
            isError: true,
            content: [{ type: "text", text: `找不到指定工程「${args.projectId}」（已中止，未改动或创建任何工程）。可用工程 ID：${avail}` }],
          };
        }
      }
      if (typeof args.svgPath === "string" && args.svgPath.trim()) {
        const abs = path.resolve(expandHome(args.svgPath));
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          const origBytes = fs.readFileSync(abs);
          const origSha = crypto.createHash("sha256").update(origBytes).digest("hex");
          const normalizedRaw = sanitizeSvg(unwrapDefsUsesServer(origBytes.toString("utf8")));
          const m = inspectSvgDocument(normalizedRaw);
          const proj = createEmptyProject({
            title: args.title || `SVG · ${path.basename(abs, ".svg")}`,
            mode: "svg",
            sourceImagePath: null,
            width: m.width || 1280,
            height: m.height || 720,
          });
          const pDir = projectDir(proj.id);
          const prepared = prepareProjectSvgForDisk(normalizedRaw, pDir);
          const copied = path.join(pDir, "editable.svg");
          atomicWriteFileBuf(copied, Buffer.from(prepared, "utf8"));
          proj.svgPath = copied;
          // If reopening another project's managed SVG inside PROJECTS_DIR, localize as an independent copy
          // so writeBack on the new project can NEVER silently mutate the original project's file behind its rev!
          const fromOtherManagedProject = isInsideOtherProjectDir(abs, pDir);
          proj.sourceImagePath = fromOtherManagedProject ? copied : abs;
          proj.externalSvgSyncedSha = fromOtherManagedProject ? null : origSha;
          proj.internalSvgSyncedSha = crypto.createHash("sha256").update(prepared, "utf8").digest("hex");
          saveProject(proj, true);
          preferredId = proj.id;
        }
      } else if (typeof args.imagePath === "string" && args.imagePath.trim()) {
        const abs = path.resolve(expandHome(args.imagePath));
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          const isSvgInput = path.extname(abs).toLowerCase() === ".svg";
          if (isSvgInput && args.mode === "svg") {
            const origBytes = fs.readFileSync(abs);
            const origSha = crypto.createHash("sha256").update(origBytes).digest("hex");
            const normalizedRaw = sanitizeSvg(unwrapDefsUsesServer(origBytes.toString("utf8")));
            const m = inspectSvgDocument(normalizedRaw);
            const proj = createEmptyProject({
              title: args.title || `SVG · ${path.basename(abs, ".svg")}`,
              mode: "svg",
              sourceImagePath: null,
              width: m.width || 1280,
              height: m.height || 720,
            });
            const pDir = projectDir(proj.id);
            const prepared = prepareProjectSvgForDisk(normalizedRaw, pDir);
            const copied = path.join(pDir, "editable.svg");
            atomicWriteFileBuf(copied, Buffer.from(prepared, "utf8"));
            proj.svgPath = copied;
            const fromOtherManagedProject = isInsideOtherProjectDir(abs, pDir);
            proj.sourceImagePath = fromOtherManagedProject ? copied : abs;
            proj.externalSvgSyncedSha = fromOtherManagedProject ? null : origSha;
            proj.internalSvgSyncedSha = crypto.createHash("sha256").update(prepared, "utf8").digest("hex");
            saveProject(proj, true);
            preferredId = proj.id;
          } else {
            const dims = readImageDimensions(abs);
            const proj = createEmptyProject({
              title: args.title || `Stage · ${path.basename(abs, path.extname(abs))}`,
              mode: ACTIVE_MODULE_IDS.includes(args.mode) ? args.mode : "extract",
              sourceImagePath: abs,
              width: dims.width || 1024,
              height: dims.height || 1024,
            });
            proj.sourceImagePath = localizeProjectAsset(projectDir(proj.id), abs, "source") || abs;
            saveProject(proj, true);
            preferredId = proj.id;
          }
        }
      }

      const payload = await buildBootstrapPayload(preferredId);
      if (payload.activeProject) {
        const hasMode = ACTIVE_MODULE_IDS.includes(args.mode);
        const hasExplode = typeof args.explodeMode === "boolean";
        const hasDepth = Number.isFinite(args.explodeDepth);
        const hasSel = typeof args.selectedLayerId === "string" && Boolean(args.selectedLayerId);
        if (hasMode || hasExplode || hasDepth || hasSel) {
          payload.activeProject = commitProject(
            payload.activeProject.id,
            (latest) => {
              if (hasMode) latest.mode = args.mode;
              if (hasExplode) latest.explodeMode = args.explodeMode;
              if (hasDepth) latest.explodeDepth = Math.max(0, Math.min(120, Number(args.explodeDepth)));
              if (hasSel) latest.selectedLayerId = args.selectedLayerId;
            },
            { setActive: true }
          );
        } else if (loadIndex().activeProjectId !== payload.activeProject.id) {
          // Sync activeProjectId index only when switching targets, without bumping content rev!
          setActiveProjectId(payload.activeProject.id);
        }
      }
      if (ACTIVE_MODULE_IDS.includes(args.mode)) payload.requestedMode = args.mode;
      if (args.flowsTab === "plaza" || args.flowsTab === "installed") {
        payload.requestedFlowsTab = args.flowsTab;
        if (!payload.requestedMode) payload.requestedMode = "flows";
      }
      if (typeof args.workflowId === "string" && args.workflowId.trim()) {
        payload.requestedWorkflowId = args.workflowId.trim();
        if (!payload.requestedMode) payload.requestedMode = "flows";
      }
      if (args.openAudit === true && payload.requestedWorkflowId) {
        payload.requestedOpenAudit = true;
      }
      if (["layers", "polished", "split"].includes(args.compareMode)) payload.requestedCompareMode = args.compareMode;
      payload.forceRefresh = true;

      return {
        content: [
          {
            type: "text",
            text: payload.activeProject
              ? `Craft Flow synced (${payload.requestedMode || payload.activeProject.mode}) — ${payload.activeProject.title}.`
              : "Opened Craft Flow studio workbench.",
          },
        ],
        structuredContent: payload,
      };
    }

    // 2. get_studio_state (slim model-friendly payload!)
    if (name === "get_studio_state") {
      const idx = loadIndex();
      const targetId = args.projectId || idx.activeProjectId;
      const project = targetId ? loadProject(targetId) : null;
      if (args.projectId && !project) {
        return {
          isError: true,
          content: [{ type: "text", text: `找不到指定工程：${args.projectId}` }],
        };
      }
      let svgManifest = null;
      if (project?.svgPath && fs.existsSync(project.svgPath)) {
        try {
          svgManifest = inspectSvgDocument(fs.readFileSync(project.svgPath, "utf8"));
        } catch {}
      }
      const discovered = discoverFlowPacks(DATA_DIR, process.cwd());
      return {
        content: [{ type: "text", text: summarizeProjectMarkdown(project, svgManifest) }],
        structuredContent: {
          activeProject: project,
          svgManifest,
          activeIngredients: getActiveIngredients(true).map((i) => ({ id: i.id, name: i.name, role: i.role, path: i.path })),
          workflowIds: discovered.workflows.map((w) => ({ id: w.id, zhName: w.zhName, runtime: w.runtime, source: w.source, trusted: w.trusted, valid: w.valid })),
          recentProjects: listProjectSummaries().slice(0, 12),
          apiStatus: getPublicApiStatus(CONFIG_FILE),
          runtimeHealth: getRuntimeHealth(),
        },
      };
    }

    // 3. extract_layers / studio_run_extract
    if (name === "extract_layers" || name === "studio_run_extract") {
      onProgress({ progress: 15, total: 100, message: "正在用 Nano Banana 3 拆解透明 RGBA 图层…" });
      const { project, usage } = await performExtract({ ...args, signal });
      onProgress({ progress: 100, total: 100, message: "图层拆解完成" });
      const layerPaths = (project.layers || []).map((l) => l.path);
      return {
        content: [{ type: "text", text: `${summarizeProjectMarkdown(project)}${name === "extract_layers" ? loupeHint(layerPaths) : ""}` }],
        structuredContent: {
          project,
          recentProjects: listProjectSummaries(),
          previewPath: project.latestPreviewPath,
          usage,
        },
      };
    }

    // 4. update_layers (transactional strict target validation + incremental commitProject — NEVER overwrites concurrent edits or hijacks active project!)
    if (name === "update_layers") {
      const initialProj = resolveActiveProject(args.projectId);
      const expectedRev = Number.isInteger(args.expectedRev) ? args.expectedRev : null;
      if (expectedRev !== null && initialProj.rev !== expectedRev) {
        return {
          isError: true,
          content: [{ type: "text", text: `工程版本冲突（预期 rev ${expectedRev}，当前 rev ${initialProj.rev}），已中止更新。` }],
          structuredContent: { ok: false, conflict: true, serverRev: initialProj.rev },
        };
      }
      const patches = Array.isArray(args.patches) ? args.patches : [];
      const resolvedBatch = [];
      const unresolved = [];
      for (let i = 0; i < patches.length; i++) {
        const patch = patches[i];
        if (!patch || typeof patch !== "object") continue;
        const { layer, error } = resolveLayerTarget(initialProj, patch, {
          forDelete: patch.delete === true,
          hasExpectedRev: expectedRev !== null,
        });
        if (!layer) {
          unresolved.push(`patches[${i}]: ${error}`);
        } else {
          resolvedBatch.push({ patch, targetId: layer.id });
        }
      }
      if (unresolved.length > 0) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `图层定位失败，已中止本次批量更新（未修改或删除任何图层）：\n${unresolved.map((u) => `- ${u}`).join("\n")}\n当前可用图层：${formatAvailableLayersHint(initialProj)}`,
            },
          ],
        };
      }

      const applyPatchMutations = (targetProj) => {
        const applied = [];
        if (typeof args.canvasBg === "string" && args.canvasBg.trim()) {
          targetProj.canvasBg = sanitizeCanvasBg(args.canvasBg, targetProj.canvasBg || "#0d0e12");
          applied.push(`canvasBg=${targetProj.canvasBg}`);
        }
        if (typeof args.explodeMode === "boolean") {
          targetProj.explodeMode = args.explodeMode;
          applied.push(`explodeMode=${targetProj.explodeMode}`);
        }
        if (Number.isFinite(args.explodeDepth)) {
          targetProj.explodeDepth = Math.max(0, Math.min(120, Number(args.explodeDepth)));
          applied.push(`explodeDepth=${targetProj.explodeDepth}`);
        }
        for (const { patch, targetId } of resolvedBatch) {
          const target = (targetProj.layers || []).find((l) => l.id === targetId);
          if (!target) {
            throw new Error(`目标图层 ${targetId} 在并发操作中已被移除，已中止更新以免写入不一致状态。`);
          }
          if (patch.delete === true) {
            if (targetProj.layers.length <= 1) {
              throw new Error("无法删除最后一层（工程至少需保留 1 个图层）。");
            }
            targetProj.layers = targetProj.layers.filter((l) => l.id !== target.id);
            if (targetProj.selectedLayerId === target.id) {
              targetProj.selectedLayerId = targetProj.layers[targetProj.layers.length - 1]?.id || null;
            }
            applied.push(`delete(${target.name})`);
            continue;
          }
          if (Number.isFinite(patch.x)) target.x = Number(patch.x);
          if (Number.isFinite(patch.y)) target.y = Number(patch.y);
          if (Number.isFinite(patch.dx)) target.x = (target.x || 0) + Number(patch.dx);
          if (Number.isFinite(patch.dy)) target.y = (target.y || 0) + Number(patch.dy);
          if (Number.isFinite(patch.scale)) target.scale = Math.max(0.1, Math.min(4, Number(patch.scale)));
          if (Number.isFinite(patch.rotation)) target.rotation = Number(patch.rotation);
          if (Number.isFinite(patch.opacity)) target.opacity = Math.max(0, Math.min(1, Number(patch.opacity)));
          if (Number.isFinite(patch.feather)) target.feather = Math.max(0, Math.min(40, Number(patch.feather)));
          if (Number.isFinite(patch.brightness)) target.brightness = Math.max(0.2, Math.min(2, Number(patch.brightness)));
          if (Number.isFinite(patch.contrast)) target.contrast = Math.max(0.2, Math.min(2, Number(patch.contrast)));
          if (Number.isFinite(patch.saturation)) target.saturation = Math.max(0, Math.min(2, Number(patch.saturation)));
          if (Number.isFinite(patch.blur)) target.blur = Math.max(0, Math.min(20, Number(patch.blur)));
          if (typeof patch.flipX === "boolean") target.flipX = patch.flipX;
          if (typeof patch.flipY === "boolean") target.flipY = patch.flipY;
          if (typeof patch.visible === "boolean") target.visible = patch.visible;
          if (typeof patch.locked === "boolean") target.locked = patch.locked;
          if (typeof patch.name === "string" && patch.name.trim()) target.name = patch.name.trim();
          if (Number.isInteger(patch.zIndex)) {
            const curIdx = targetProj.layers.findIndex((l) => l.id === target.id);
            const nextIdx = Math.max(0, Math.min(targetProj.layers.length - 1, patch.zIndex));
            if (curIdx >= 0 && curIdx !== nextIdx) {
              const [item] = targetProj.layers.splice(curIdx, 1);
              targetProj.layers.splice(nextIdx, 0, item);
            }
          }
          targetProj.selectedLayerId = target.id;
          applied.push(`updated(${target.name})`);
        }
        if (typeof args.selectedLayerId === "string" && args.selectedLayerId) {
          if (!targetProj.layers.some((l) => l.id === args.selectedLayerId)) {
            throw new Error(`selectedLayerId="${args.selectedLayerId}" 不存在。可用图层：${formatAvailableLayersHint(targetProj)}`);
          }
          targetProj.selectedLayerId = args.selectedLayerId;
        }
        return applied;
      };

      // Validate mutations on an isolated preview clone BEFORE awaiting headless preview!
      const previewClone = JSON.parse(JSON.stringify(initialProj));
      try {
        applyPatchMutations(previewClone);
      } catch (err) {
        return { isError: true, content: [{ type: "text", text: err?.message || String(err) }] };
      }

      let previewPath = null;
      try {
        previewPath = await renderProjectHeadlessPreview(previewClone, "updated_layers_preview");
      } catch {}

      // Reload LATEST disk state and replay ONLY the requested patch deltas so concurrent edits to other layers survive
      // and activeProjectId is NEVER hijacked!
      let applied = [];
      const committed = commitProject(
        initialProj.id,
        (latest) => {
          applied = applyPatchMutations(latest);
          if (previewPath) latest.latestPreviewPath = previewPath;
        },
        { setActive: false, expectedRev }
      );
      return {
        content: [{ type: "text", text: `已更新图层 (${applied.join(", ")})。\n${summarizeProjectMarkdown(committed)}` }],
        structuredContent: { project: committed, applied, previewPath },
      };
    }

    // 5. edit_layer / studio_edit_layer
    if (name === "edit_layer" || name === "studio_edit_layer") {
      onProgress({ progress: 20, total: 100, message: `正在执行图层 ${args.operation}…` });
      const { project, layer, usage } = await performLayerEdit({
        ...args,
        renderPreview: name === "edit_layer",
        signal,
      });
      onProgress({ progress: 100, total: 100, message: "图层编辑完成" });
      return {
        content: [{ type: "text", text: `图层「${layer.name}」执行 ${args.operation} 完成 (v${layer.version})。\n${summarizeProjectMarkdown(project)}` }],
        structuredContent: { project, layer, previewPath: project.latestPreviewPath, usage },
      };
    }

    // 6. add_layer / studio_add_layer
    if (name === "add_layer" || name === "studio_add_layer") {
      const { project, layer } = await performAddLayer({
        ...args,
        renderPreview: name === "add_layer",
      });
      return {
        content: [{ type: "text", text: `已添加图层「${layer.name}」。\n${summarizeProjectMarkdown(project)}` }],
        structuredContent: { project, layer, previewPath: project.latestPreviewPath },
      };
    }

    // 7. generate_layered_svg / studio_run_svg
    if (name === "generate_layered_svg" || name === "studio_run_svg") {
      onProgress({ progress: 20, total: 100, message: "正在用 Nano Banana 3 生成可编辑分层 SVG…" });
      const { project, manifest, usage } = await performSvgLayering({ ...args, signal });
      onProgress({ progress: 100, total: 100, message: "分层 SVG 生成完成" });
      return {
        content: [{ type: "text", text: summarizeProjectMarkdown(project, manifest) }],
        structuredContent: {
          project,
          recentProjects: listProjectSummaries(),
          svgManifest: manifest,
          previewPath: project.latestPreviewPath,
          usage,
        },
      };
    }

    // 8. inspect_svg
    if (name === "inspect_svg") {
      let targetSvgPath = null;
      let projectId = null;
      if (typeof args.svgPath === "string" && args.svgPath.trim()) {
        targetSvgPath = path.resolve(expandHome(args.svgPath));
      } else {
        const project = resolveActiveProject(args.projectId);
        projectId = project.id;
        targetSvgPath = project.svgPath;
      }
      if (!targetSvgPath || !fs.existsSync(targetSvgPath)) throw new Error("未找到可检视的 SVG 文件。");
      const manifest = inspectSvgDocument(fs.readFileSync(targetSvgPath, "utf8"));
      return {
        content: [
          {
            type: "text",
            text: `SVG (${manifest.width}×${manifest.height})：${manifest.groups.length} 图层组、${manifest.texts.length} 文字、${manifest.images.length} 内嵌图片：\n${manifest.texts
              .map((t) => `- [${t.textIndex}] "${t.text}" (fill=${t.fill}, size=${t.fontSize})`)
              .join("\n")}`,
          },
        ],
        structuredContent: { projectId, svgPath: targetSvgPath, manifest },
      };
    }

    // 9. edit_svg / studio_edit_svg_image
    if (name === "edit_svg" || name === "studio_edit_svg_image") {
      let project = null;
      let originalSvgPath = null;
      let origBytes = null;
      let baseOriginalSvgSha = null;
      const hasExplicitProjectId = typeof args.projectId === "string" && args.projectId.trim().length > 0;
      const hasExplicitSvgPath = typeof args.svgPath === "string" && args.svgPath.trim().length > 0;

      if (hasExplicitProjectId) {
        const safePid = assertValidProjectId(args.projectId);
        project = loadProject(safePid, { strict: true });
        if (!project) {
          throw new Error(`找不到指定工程「${safePid}」。`);
        }
        if (hasExplicitSvgPath) {
          const abs = path.resolve(expandHome(args.svgPath));
          if (!fs.existsSync(abs)) throw new Error(`SVG 文件不存在：${args.svgPath}`);
          if (!pathsEqual(project.svgPath, abs) && !pathsEqual(project.sourceImagePath, abs)) {
            throw new Error(
              `参数冲突：指定工程「${project.id}」未关联外部 SVG「${path.basename(abs)}」，已中止操作以免跨工程误写其他项目。`
            );
          }
          originalSvgPath = abs;
          origBytes = fs.readFileSync(abs);
          baseOriginalSvgSha = crypto.createHash("sha256").update(origBytes).digest("hex");
        }
      } else if (hasExplicitSvgPath) {
        const abs = path.resolve(expandHome(args.svgPath));
        if (!fs.existsSync(abs)) throw new Error(`SVG 文件不存在：${args.svgPath}`);
        originalSvgPath = abs;
        origBytes = fs.readFileSync(abs);
        baseOriginalSvgSha = crypto.createHash("sha256").update(origBytes).digest("hex");
        const allIds = listAllProjectIds();
        // Strict metadata lookup across ALL projects so an EIO on one project.json fails closed
        // instead of silently bypassing ambiguity and modifying another project!
        for (const id of allIds) {
          const cand = loadProject(id, { strict: true });
          if (cand && cand.svgPath && fs.existsSync(cand.svgPath) && pathsEqual(cand.svgPath, abs)) {
            project = cand;
            break;
          }
        }
        if (!project) {
          const matchingSources = [];
          for (const id of allIds) {
            const cand = loadProject(id, { strict: true });
            if (cand && cand.svgPath && fs.existsSync(cand.svgPath) && pathsEqual(cand.sourceImagePath, abs)) {
              matchingSources.push(cand);
            }
          }
          if (matchingSources.length === 1) {
            project = matchingSources[0];
          } else if (matchingSources.length > 1) {
            throw new Error(
              `存在 ${matchingSources.length} 个工程同时关联外部 SVG「${path.basename(abs)}」（${matchingSources.map((p) => p.id).join(", ")}），请显式传入 projectId 以避免误改其他工程。`
            );
          }
        }
        if (!project) {
          if (args.writeBack === true && isInsideOtherProjectDir(abs, path.join(PROJECTS_DIR, "__new__"))) {
            throw new Error(
              `安全拦截：禁止通过 writeBack 改写未注册的受管工程目录内 SVG（${path.basename(abs)}），请先修复对应工程或关闭 writeBack 以局部副本编辑。`
            );
          }
          const raw = sanitizeSvg(unwrapDefsUsesServer(origBytes.toString("utf8")));
          const m = inspectSvgDocument(raw);
          project = createEmptyProject({
            title: `SVG · ${path.basename(abs, ".svg")}`,
            mode: "svg",
            sourceImagePath: abs,
            width: m.width,
            height: m.height,
          });
          const pDir = projectDir(project.id);
          const prepared = prepareProjectSvgForDisk(raw, pDir);
          const dest = path.join(pDir, "editable.svg");
          atomicWriteFileBuf(dest, Buffer.from(prepared, "utf8"));
          project.svgPath = dest;
          const fromOtherManaged = isInsideOtherProjectDir(abs, pDir);
          project.sourceImagePath = fromOtherManaged ? dest : abs;
          project.externalSvgSyncedSha = fromOtherManaged ? null : baseOriginalSvgSha;
          project.internalSvgSyncedSha = crypto.createHash("sha256").update(prepared, "utf8").digest("hex");
          // Persist newly registered SVG project before commitProject so it is NEVER rejected as deleted!
          saveProject(project, false);
        }
      } else {
        project = resolveActiveProject(args.projectId);
      }
      if (!project.svgPath || !fs.existsSync(project.svgPath)) throw new Error("当前工程没有可编辑的 SVG 文件。");

      const expectedRev = Number.isInteger(args.expectedRev) ? args.expectedRev : null;
      if (expectedRev !== null && project.rev !== expectedRev) {
        throw new Error(
          `SVG 版本冲突：预期工程版本 rev ${expectedRev}，磁盘最新为 rev ${project.rev}，已中止操作以防覆盖或错改重排后的图层，请刷新后重试。`
        );
      }

      const expectedSvgPath = project.svgPath;
      const rawSvgBytes = fs.readFileSync(expectedSvgPath);
      const baseSvgSha = crypto.createHash("sha256").update(rawSvgBytes).digest("hex");
      const hasSeparateExternal = Boolean(originalSvgPath) && !pathsEqual(originalSvgPath, expectedSvgPath);
      const shouldWriteBackSeparate = args.writeBack === true && hasSeparateExternal;
      if (shouldWriteBackSeparate && isInsideOtherProjectDir(originalSvgPath, projectDir(project.id))) {
        throw new Error(
          `安全拦截：禁止通过 writeBack 从当前工程直接改写其他受管工程目录内的 SVG（${path.basename(originalSvgPath)}），请直接编辑所属工程以避免跨工程丢稿。`
        );
      }

      // Three-way divergence detection between external original SVG and project editable.svg:
      // - Missing baseline SHA with differing content MUST fail-closed (never assume internal is unmodified!)
      // - If ONLY external changed while internal is unmodified, cleanly rebase onto latest external file
      // - If BOTH changed independently, abort with explicit SVG divergence conflict!
      let currentXml = sanitizeSvg(rawSvgBytes.toString("utf8"));
      let rebasedFromExternalSha = null;
      if (hasSeparateExternal && origBytes) {
        const extCleanXml = sanitizeSvg(unwrapDefsUsesServer(origBytes.toString("utf8")));
        const hasSyncBaseline = Boolean(project.externalSvgSyncedSha && project.internalSvgSyncedSha);
        if (!hasSyncBaseline) {
          if (stripInternalSvgAttributes(extCleanXml) !== stripInternalSvgAttributes(currentXml)) {
            throw new Error(
              `SVG 分歧冲突：工程缺少外部原件同步基线且外部原件（${path.basename(originalSvgPath)}）与工程内副本内容不一致，已中止编辑以免覆盖已保存的本地修改。`
            );
          }
        } else {
          const extChanged = baseOriginalSvgSha !== project.externalSvgSyncedSha;
          const intChanged = baseSvgSha !== project.internalSvgSyncedSha;
          if (extChanged && intChanged) {
            throw new Error(
              `SVG 分歧冲突：外部原件（${path.basename(originalSvgPath)}）与工程内副本自上次同步后均发生了独立修改，已中止编辑以免丢失任意一方内容。`
            );
          }
          if (extChanged && !intChanged) {
            currentXml = extCleanXml;
            rebasedFromExternalSha = baseOriginalSvgSha;
          }
        }
      }
      const applied = [];

      if (Array.isArray(args.operations) && args.operations.length > 0) {
        const res = patchSvgDocument(currentXml, args.operations);
        currentXml = sanitizeSvg(res.svgXml);
        applied.push(...res.applied);
      }

      const imgEdit = args.editEmbeddedImage || (name === "studio_edit_svg_image" ? args : null);
      if (imgEdit && imgEdit.operation) {
        if (!imgEdit.id && hasUnresolvedLiveDefsUse(unwrapDefsUsesServer(currentXml))) {
          throw new Error(
            "SVG 中存在无法完全展开的嵌套/循环 <use> 模板引用，为防止按位置序号错改内嵌图片已中止精修，请为目标 <image> 指定唯一 id 后重试。"
          );
        }
        const extractedImg = extractSvgEmbeddedImage(currentXml, {
          id: imgEdit.id,
          imageIndex: imgEdit.imageIndex ?? 0,
        });
        if (!extractedImg) {
          throw new Error(
            imgEdit.id
              ? `SVG 中未找到指定 id="${imgEdit.id}" 的可编辑内嵌 <image> 图层（可能已被重排或删除）。`
              : "SVG 中未找到可编辑的内嵌 <image> 图层。"
          );
        }
        const expectedImgSha =
          typeof imgEdit.expectedImageSha === "string" ? imgEdit.expectedImageSha.trim().toLowerCase() : "";
        if (expectedImgSha) {
          const actualImgSha = crypto.createHash("sha256").update(extractedImg.buffer).digest("hex");
          if (actualImgSha !== expectedImgSha) {
            throw new Error(
              `安全拦截：目标内嵌图片内容摘要与界面所选图层不一致（预期 ${expectedImgSha.slice(0, 12)}…，实际 ${actualImgSha.slice(0, 12)}…），已中止 AI 精修以防错改图片。`
            );
          }
        }
        const aiRes = await runLayerEdit(CONFIG_FILE, {
          operation: imgEdit.operation,
          layerBuffer: extractedImg.buffer,
          mimeType: extractedImg.mimeType,
          prompt: imgEdit.prompt || "",
          isBackground: imgEdit.operation !== "cutout",
          targetSize: "2K",
          aspectRatio: imgEdit.aspectRatio || "auto",
          ingredients: getActiveIngredients(true),
          signal,
        });
        const replaced = replaceSvgEmbeddedImage(currentXml, {
          id: extractedImg.id,
          imageIndex: extractedImg.index,
          mimeType: aiRes.mimeType,
          buffer: aiRes.buffer,
        });
        currentXml = sanitizeSvg(replaced.svgXml);
        applied.push(`svg_image_${imgEdit.operation}(#${extractedImg.index})`);
      }

      currentXml = prepareProjectSvgForDisk(currentXml, projectDir(project.id));

      const manifest = inspectSvgDocument(currentXml);
      // Render preview BEFORE mutating disk SVG using an isolated temp SVG so concurrent edits during preview never lose work!
      let previewPath = null;
      if (name === "edit_svg") {
        const pDir = projectDir(project.id);
        ensureDir(pDir);
        const tmpSvgPreview = path.join(pDir, `.preview_edit_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}.svg`);
        try {
          fs.writeFileSync(tmpSvgPreview, currentXml, "utf8");
          previewPath = await renderProjectHeadlessPreview(
            { ...project, mode: "svg", svgPath: tmpSvgPreview, canvasWidth: manifest.width || project.canvasWidth, canvasHeight: manifest.height || project.canvasHeight },
            "edited_svg_preview"
          );
        } catch {
        } finally {
          try {
            if (fs.existsSync(tmpSvgPreview)) fs.unlinkSync(tmpSvgPreview);
          } catch {}
        }
      }

      // Atomic cross-process locked post-await validation & ENOSPC-safe zero-space dual-file rollback!
      const nextXmlBuf = Buffer.from(currentXml, "utf8");
      const nextXmlSha = crypto.createHash("sha256").update(nextXmlBuf).digest("hex");
      const nextOrigBuf = shouldWriteBackSeparate ? Buffer.from(stripInternalSvgAttributes(currentXml), "utf8") : null;
      const nextOrigSha = nextOrigBuf ? crypto.createHash("sha256").update(nextOrigBuf).digest("hex") : null;

      ensureDir(PROJECTS_DIR);
      ensureDir(DATA_DIR);
      const releaseEditLock = await acquireLockAsync(PROJECTS_DIR, `proj-${project.id}`);
      let releaseExtLock = null;
      const assertEditLockOwned = () => {
        if (!releaseEditLock.isStillHeld()) {
          const err = new Error(`工程「${project.id}」并发事务锁已失效，已中止写回。`);
          err.code = "PACK_LOCKED";
          throw err;
        }
        if (releaseExtLock && !releaseExtLock.isStillHeld()) {
          const err = new Error(`外部 SVG 原件共享写回锁已失效，已中止写回以防覆盖并发修改。`);
          err.code = "PACK_LOCKED";
          throw err;
        }
      };
      let svgTx = null;
      let origTx = null;
      let committed;
      try {
        // Acquire canonical cross-project shared lock for external SVG in strict DAG order:
        // proj-<id> -> extsvg-<sha24> -> projects-index (deadlock-free across all projects sharing one external SVG!)
        if (shouldWriteBackSeparate && originalSvgPath) {
          let canonExt = path.resolve(originalSvgPath);
          try {
            canonExt = fs.realpathSync(canonExt);
          } catch {}
          const extSlug = `extsvg-${crypto.createHash("sha256").update(canonExt).digest("hex").slice(0, 24)}`;
          releaseExtLock = await acquireLockAsync(DATA_DIR, extSlug);
        }
        committed = commitProject(
          project.id,
          (latest) => {
            if (latest.svgPath !== expectedSvgPath) {
              throw new Error(
                `SVG 并发冲突：工程 SVG 路径已从 ${path.basename(expectedSvgPath)} 变更为 ${path.basename(latest.svgPath || "无")}，已保留最新保存版本，请刷新后重试。`
              );
            }
            if (!fs.existsSync(expectedSvgPath)) {
              throw new Error("SVG 并发冲突：目标 SVG 文件已不存在，已中止写回。");
            }
            const liveSha = crypto.createHash("sha256").update(fs.readFileSync(expectedSvgPath)).digest("hex");
            if (liveSha !== baseSvgSha) {
              throw new Error("SVG 并发冲突：SVG 文件在编辑或预览期间已被其他操作更新，已保留磁盘最新版本，请刷新后重试。");
            }
            if (shouldWriteBackSeparate) {
              if (!fs.existsSync(originalSvgPath)) {
                throw new Error(`SVG 并发冲突：外部原件 ${path.basename(originalSvgPath)} 已不存在，已中止 writeBack。`);
              }
              const liveOrigSha = crypto.createHash("sha256").update(fs.readFileSync(originalSvgPath)).digest("hex");
              if (liveOrigSha !== baseOriginalSvgSha) {
                throw new Error(
                  `SVG 并发冲突：外部 SVG 原件（${path.basename(originalSvgPath)}）在编辑或预览期间已被更新，已保留磁盘最新版本，请刷新后重试。`
                );
              }
            }
            svgTx = beginZeroSpaceFileTx(expectedSvgPath, nextXmlBuf, { preCommitCheck: assertEditLockOwned });
            if (shouldWriteBackSeparate && nextOrigBuf) {
              origTx = beginZeroSpaceFileTx(originalSvgPath, nextOrigBuf, { preCommitCheck: assertEditLockOwned });
              applied.push(`writeBack(${path.basename(originalSvgPath)})`);
              latest.externalSvgSyncedSha = nextOrigSha;
              latest.internalSvgSyncedSha = nextXmlSha;
            } else {
              if (rebasedFromExternalSha) {
                // External update was cleanly incorporated into editable.svg without writeBack; advance external baseline so subsequent internal edits don't false-conflict!
                latest.externalSvgSyncedSha = rebasedFromExternalSha;
              }
              if (args.writeBack === true && originalSvgPath && pathsEqual(originalSvgPath, expectedSvgPath)) {
                applied.push(`writeBack(${path.basename(originalSvgPath)})`);
              }
            }
            latest.mode = "svg";
            latest.canvasWidth = manifest.width || latest.canvasWidth;
            latest.canvasHeight = manifest.height || latest.canvasHeight;
            if (previewPath) {
              latest.latestPreviewPath = previewPath;
              latest.svgPreviewPath = previewPath;
            }
          },
          { setActive: false, expectedRev, projectLock: releaseEditLock }
        );
        if (origTx) origTx.commit();
        if (svgTx) svgTx.commit();
      } catch (commitErr) {
        const rbErrors = [];
        if (origTx) {
          try {
            origTx.rollback();
          } catch (rbErr) {
            rbErrors.push(`external:${rbErr?.message || rbErr}`);
          }
        }
        if (svgTx) {
          try {
            svgTx.rollback();
          } catch (rbErr) {
            rbErrors.push(`internal:${rbErr?.message || rbErr}`);
          }
        }
        if (rbErrors.length > 0 && commitErr && typeof commitErr === "object") {
          commitErr.message = `${commitErr.message}（严重：回滚失败 ${rbErrors.join("; ")}）`;
        }
        throw commitErr;
      } finally {
        if (releaseExtLock) releaseExtLock();
        releaseEditLock();
      }

      const structured =
        name === "studio_edit_svg_image"
          ? { project: committed, applied, svgManifest: manifest, previewPath, svgText: dehydrateLargeSvgAssets(currentXml, 7_500_000) }
          : { projectId: committed.id, svgPath: committed.svgPath, applied, svgManifest: manifest, previewPath };

      return {
        content: [{ type: "text", text: `SVG 编辑完成 (${applied.join(", ")})。\n${summarizeProjectMarkdown(committed, manifest)}` }],
        structuredContent: structured,
      };
    }

    // 10. manage_ingredients
    if (name === "manage_ingredients") {
      const action = args.action || "list";
      const validActions = new Set(["list", "add", "toggle", "update", "remove", "clear_active"]);
      if (!validActions.has(action)) {
        return {
          isError: true,
          content: [{ type: "text", text: `未知的 manage_ingredients action：「${action}」。支持：list / add / toggle / update / remove / clear_active。` }],
        };
      }

      let list;
      if (action === "list") {
        list = loadIngredients();
      } else if (action === "add") {
        let absPath = "";
        let createdFromDataUrl = false;
        try {
          if (args.imagePath) {
            absPath = path.resolve(expandHome(args.imagePath));
            if (!fs.statSync(absPath, { throwIfNoEntry: false })?.isFile() || !isSupportedImage(absPath)) {
              throw new Error(`参考图不存在或格式不支持：${args.imagePath}`);
            }
          } else if (args.dataUrl) {
            const dec = decodeDataUrl(args.dataUrl);
            const format = dec?.buffer && detectVerifiedImageSignature(dec.buffer, dec.mimeType);
            if (!format) throw new Error("无效或过大的图片 dataUrl");
            const ingDir = path.join(DATA_DIR, "ingredients");
            ensureDir(ingDir);
            // A failing writer may only roll back a file it created itself.
            absPath = path.join(ingDir, `${sanitizeSlug(args.name || "ref")}_${crypto.randomUUID()}${format.ext}`);
            const fd = fs.openSync(absPath, "wx", 0o600);
            createdFromDataUrl = true;
            try {
              fs.writeFileSync(fd, dec.buffer);
            } finally {
              fs.closeSync(fd);
            }
          } else {
            throw new Error("请提供 imagePath 或 dataUrl。");
          }
          const dims = readImageDimensions(absPath);
          if (createdFromDataUrl && (!dims.width || !dims.height)) throw new Error("无法读取参考图尺寸。");
          const item = {
            id: `ing_${Date.now().toString(36)}_${crypto.randomBytes(8).toString("hex")}`,
            name: args.name?.trim() || path.basename(absPath, path.extname(absPath)),
            role: args.role || "character",
            notes: args.notes || "",
            path: absPath,
            width: dims.width,
            height: dims.height,
            active: args.active !== false,
            createdAt: new Date().toISOString(),
          };
          list = mutateIngredients((current) => [item, ...current].slice(0, 60));
        } catch (err) {
          if (createdFromDataUrl && absPath) {
            try {
              fs.unlinkSync(absPath);
            } catch {}
          }
          throw err;
        }
      } else if (action === "toggle" || action === "update") {
        list = mutateIngredients((current) => {
          const target = current.find((i) => args.id ? i.id === args.id : args.name && i.name === args.name);
          if (!target) throw new Error("找不到指定参考素材。");
          if (action === "toggle") {
            target.active = typeof args.active === "boolean" ? args.active : !target.active;
          } else if (typeof args.active === "boolean") {
            target.active = args.active;
          }
          if (args.role) target.role = args.role;
          if (typeof args.notes === "string") target.notes = args.notes;
          if (action === "update" && typeof args.name === "string" && args.name.trim()) target.name = args.name.trim();
          return current;
        });
      } else if (action === "remove") {
        list = mutateIngredients((current) => current.filter((i) => i.id !== args.id));
      } else if (action === "clear_active") {
        list = mutateIngredients((current) => {
          current.forEach((i) => {
            i.active = false;
          });
          return current;
        });
      }

      const activeCount = list.filter((i) => i.active).length;
      return {
        content: [
          {
            type: "text",
            text: `参考素材库（共 ${list.length} 项，已启用 ${activeCount}/14）：\n${
              list.map((i) => `- [${i.active ? "ON" : "off"}] ${i.name} (${i.role}) \`${i.path}\``).join("\n") || "（空）"
            }`,
          },
        ],
        structuredContent: { ingredients: list, activeCount },
      };
    }

    // 11. render_parallax (2.5D Parallax Poster MP4)
    if (name === "render_parallax") {
      const project = resolveActiveProject(args.projectId);
      const visible = (project.layers || []).filter((l) => l.visible && l.path && fs.existsSync(l.path));
      if (visible.length < 2) {
        throw new Error("2.5D 视差海报需要至少 2 个可见图层，请先在 Extract 拆解图层。");
      }
      const pDir = projectDir(project.id);
      const motion = args.motion || "orbit";
      const durationSec = Math.max(2, Math.min(12, Number(args.durationSec) || 4));
      const fps = Number(args.fps) === 60 ? 60 : 30;
      const intensity = Number.isFinite(args.intensity) ? Number(args.intensity) : 1.0;
      const outPath = path.join(pDir, `parallax_${motion}_${Date.now().toString(36)}.mp4`);

      const res = await renderParallaxVideo(project, outPath, { motion, durationSec, fps, intensity, signal });
      const entry = {
        id: `px_${Date.now().toString(36)}`,
        motion,
        durationSec,
        fps,
        intensity,
        width: res.width,
        height: res.height,
        path: res.outPath,
        createdAt: new Date().toISOString(),
      };
      const committed = commitProject(
        project.id,
        (latest) => {
          latest.parallaxVideos = [...(latest.parallaxVideos || []), entry].slice(-12);
          latest.mode = "parallax";
        },
        { setActive: false }
      );

      return {
        content: [{ type: "text", text: `2.5D 视差动态 MP4 已渲染完成（${res.width}×${res.height} @ ${fps}fps，${durationSec}s，轨迹=${motion}）：\`${res.outPath}\`` }],
        structuredContent: { parallax: entry, project: committed },
      };
    }

    // 12. create_collage
    if (name === "create_collage") {
      const paths = Array.isArray(args.imagePaths) ? args.imagePaths : [];
      if (paths.length === 0) throw new Error("请提供至少 1 张本地图片路径。");

      let project = args.projectId ? loadProject(args.projectId) : null;
      if (!project) {
        project = createEmptyProject({ title: args.title || "Collage 拼贴工程", mode: "collage" });
        saveProject(project, false);
      } else {
        project.mode = "collage";
      }

      for (let i = 0; i < paths.length; i++) {
        if (signal?.aborted) throw new Error("Collage 拼贴生成已取消。");
        const autoCutout = args.autoCutoutForegrounds !== false && i > 0;
        const added = await performAddLayer({
          projectId: project.id,
          imagePath: paths[i],
          autoCutout,
          renderPreview: false,
          signal,
        });
        project = added.project;
        // Stagger foreground collage subjects slightly so they don't hide each other
        if (i > 0) {
          const addedId = added.layer?.id;
          project = commitProject(
            project.id,
            (latest) => {
              const target = latest.layers.find((l) => l.id === addedId);
              if (target) {
                target.scale = 0.72;
                target.x = Math.round(((i % 2 === 0 ? 1 : -1) * latest.canvasWidth) * 0.14);
              }
            },
            { setActive: false }
          );
        }
      }

      if (signal?.aborted) throw new Error("Collage 拼贴生成已取消。");
      const collagePreview = await renderProjectHeadlessPreview(project, "collage_preview");
      project = commitProject(project.id, (latest) => { latest.latestPreviewPath = collagePreview; latest.mode = "collage"; }, { setActive: false });

      let polishedPath = null;
      if (args.runPolish) {
        const pol = await performPolish({ projectId: project.id, prompt: args.polishPrompt || "", signal });
        polishedPath = pol.polishedPath;
        project = pol.project;
      }

      return {
        content: [
          {
            type: "text",
            text: `Collage 拼贴工程已建立（共 ${project.layers.length} 层）。\n${summarizeProjectMarkdown(project)}`,
          },
        ],
        structuredContent: { project, previewPath: project.latestPreviewPath, polishedPath },
      };
    }

    // 13. create_stickers (Sticker Maker + Auto-Slice)
    if (name === "create_stickers") {
      const project = resolveOrCreateProject(args.projectId, "stickers", "Sticker Maker 贴纸工坊");
      const pDir = projectDir(project.id);
      ensureDir(pDir);

      let imageBuffer = null;
      let mimeType = "image/png";
      if (args.imagePath) {
        const abs = path.resolve(expandHome(args.imagePath));
        if (!fs.existsSync(abs)) throw new Error(`参考图不存在：${args.imagePath}`);
        imageBuffer = fs.readFileSync(abs);
        mimeType = getMimeByPath(abs);
      } else if (args.dataUrl) {
        const dec = decodeDataUrl(args.dataUrl);
        if (dec) {
          imageBuffer = dec.buffer;
          mimeType = dec.mimeType;
        }
      }

      const res = await runStickerSheet(CONFIG_FILE, {
        prompt: args.prompt || "",
        imageBuffer,
        mimeType,
        count: args.count || 4,
        style: args.style || "diecut-white",
        imageSize: args.imageSize || "2K",
        ingredients: getActiveIngredients(true),
        signal,
      });

      const stamp = Date.now().toString(36);
      const sheetPath = path.join(pDir, `sticker_sheet_${stamp}.png`);
      fs.writeFileSync(sheetPath, res.buffer);

      const sliceDir = path.join(pDir, `stickers_${stamp}`);
      let sliced = { stickers: [] };
      let sliceError = null;
      try {
        sliced = await sliceStickerSheet(sheetPath, sliceDir, { signal });
      } catch (err) {
        if (signal?.aborted || err?.name === "AbortError") throw new Error("贴纸生成已取消。");
        sliceError = err?.message || String(err);
      }
      if (signal?.aborted) throw new Error("贴纸生成已取消。");

      const nextStickers = Array.isArray(sliced?.stickers) ? sliced.stickers : [];
      const committed = commitProject(
        project.id,
        (latest) => {
          latest.mode = "stickers";
          latest.stickerSheetPath = sheetPath;
          latest.stickers = nextStickers;
          latest.latestPreviewPath = sheetPath;
        },
        { setActive: false }
      );

      const stickerPaths = committed.stickers.map((s) => s.path);
      const msg = sliceError
        ? `贴纸整图已保存（\`${sheetPath}\`），但自动裁切失败：${sliceError}`
        : `透明贴纸生成并自动裁切完成！底表：\`${sheetPath}\`，共切出 ${committed.stickers.length} 张独立透明 RGBA PNG：\n${committed.stickers
            .map((s) => `- #${s.index} (${s.width}×${s.height}): \`${s.path}\``)
            .join("\n")}${loupeHint(stickerPaths)}`;

      return {
        content: [{ type: "text", text: msg }],
        structuredContent: { project: committed, sheetPath, stickers: committed.stickers, sliceError },
      };
    }

    // 14. create_form_fill (Sculpted Typography)
    if (name === "create_form_fill") {
      const project = resolveOrCreateProject(args.projectId, "formfill", `Form Fill · ${args.text || "TYPE"}`);
      const pDir = projectDir(project.id);
      ensureDir(pDir);

      const res = await runFormFill(CONFIG_FILE, {
        text: args.text,
        material: args.material,
        backgroundMode: args.backgroundMode || "studio-dark",
        aspectRatio: args.aspectRatio || "16:9",
        imageSize: args.imageSize || "2K",
        extraPrompt: args.extraPrompt || "",
        ingredients: getActiveIngredients(true),
        signal,
      });

      const outPath = path.join(pDir, `formfill_${sanitizeSlug(args.text)}_${Date.now().toString(36)}.png`);
      fs.writeFileSync(outPath, res.buffer);
      const committed = commitProject(
        project.id,
        (latest) => {
          latest.mode = "formfill";
          latest.formFillPath = outPath;
          latest.formFillText = args.text;
          latest.formFillMaterial = args.material;
          latest.latestPreviewPath = outPath;
        },
        { setActive: false }
      );

      return {
        content: [{ type: "text", text: `Form Fill 材质塑字「${args.text}」已生成（${res.width}×${res.height}）：\`${outPath}\`` }],
        structuredContent: { project: committed, outPath },
      };
    }

    // 15. run_image_brush / studio_run_brush
    if (name === "run_image_brush" || name === "studio_run_brush") {
      const project = resolveOrCreateProject(args.projectId, "brush", "Image Brush 涂鸦工坊");
      const pDir = projectDir(project.id);
      ensureDir(pDir);

      let sketchBuffer = null;
      if (args.sketchDataUrl) {
        sketchBuffer = decodeDataUrl(args.sketchDataUrl)?.buffer || null;
      } else if (args.sketchPath) {
        const abs = path.resolve(expandHome(args.sketchPath));
        if (!fs.existsSync(abs)) throw new Error(`找不到草图文件：${args.sketchPath}`);
        sketchBuffer = fs.readFileSync(abs);
      }

      let baseBuffer = null;
      let baseMime = "image/png";
      const basePath = args.baseImagePath || project.brushBasePath;
      if (basePath && fs.existsSync(path.resolve(expandHome(basePath)))) {
        const abs = path.resolve(expandHome(basePath));
        baseBuffer = fs.readFileSync(abs);
        baseMime = getMimeByPath(abs);
        project.brushBasePath = abs;
      }

      const res = await runImageBrush(CONFIG_FILE, {
        baseBuffer,
        baseMime,
        sketchBuffer,
        prompt: args.prompt || "",
        strength: args.strength || "balanced",
        aspectRatio: args.aspectRatio || "16:9",
        imageSize: args.imageSize || "2K",
        ingredients: getActiveIngredients(true),
        signal,
      });

      const outPath = path.join(pDir, `brush_${Date.now().toString(36)}.png`);
      fs.writeFileSync(outPath, res.buffer);
      const savedBase = project.brushBasePath || null;
      const committed = commitProject(
        project.id,
        (latest) => {
          latest.mode = "brush";
          if (savedBase) latest.brushBasePath = savedBase;
          latest.brushResultPath = outPath;
          latest.latestPreviewPath = outPath;
        },
        { setActive: false }
      );

      return {
        content: [{ type: "text", text: `Image Brush 生成完成（${res.width}×${res.height}）：\`${outPath}\`` }],
        structuredContent: { project: committed, outPath },
      };
    }

    // 16. blueprint_studio (2D Floorplan <-> 3D Room)
    if (name === "blueprint_studio") {
      let project = resolveOrCreateProject(args.projectId, "blueprint", "Blueprint 空间设计");
      const pDir = projectDir(project.id);
      ensureDir(pDir);

      if (args.action === "analyze") {
        let srcPath = args.imagePath ? path.resolve(expandHome(args.imagePath)) : project.sourceImagePath;
        if (args.dataUrl) {
          const dec = decodeDataUrl(args.dataUrl);
          if (dec) {
            srcPath = path.join(pDir, `blueprint_src_${Date.now().toString(36)}.png`);
            fs.writeFileSync(srcPath, dec.buffer);
          }
        }
        if (!srcPath || !fs.existsSync(srcPath)) throw new Error("请提供一张室内空间照片进行 2D 平面图提取。");
        srcPath = localizeProjectAsset(pDir, srcPath, "blueprint_src") || srcPath;

        const plan = await runBlueprintAnalyze(CONFIG_FILE, {
          imageBuffer: fs.readFileSync(srcPath),
          mimeType: getMimeByPath(srcPath),
          signal,
        });
        if (signal?.aborted) throw new Error("Blueprint 空间解析已取消。");
        const diagramPath = path.join(pDir, `blueprint_plan_${Date.now().toString(36)}.png`);
        await renderBlueprintDiagramPng(plan, diagramPath, { signal });
        if (signal?.aborted) throw new Error("Blueprint 空间解析已取消。");

        const cleanItems = normalizeBlueprintItems(plan.items || []);
        const nextBlueprint = {
          blueprintId: `bp_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`,
          sourcePath: srcPath,
          roomName: String(plan.roomName || "Interior Space").slice(0, 64),
          widthMeters: Number(plan.widthMeters) || 5.0,
          depthMeters: Number(plan.depthMeters) || 4.2,
          cameraWall: plan.cameraWall || "bottom",
          items: cleanItems,
          originalItems: JSON.parse(JSON.stringify(cleanItems)),
          diagramPath,
          renderedPath: null,
        };
        const committed = commitProject(
          project.id,
          (latest) => {
            latest.mode = "blueprint";
            latest.sourceImagePath = srcPath;
            latest.blueprint = nextBlueprint;
          },
          { setActive: false }
        );

        return {
          content: [
            {
              type: "text",
              text: `已从房间照片提取 2D 平面图（${committed.blueprint.roomName}，识别出 ${committed.blueprint.items.length} 件可拖拽家具）：\n${committed.blueprint.items
                .map((it) => `- [${it.id}] ${it.name} (${it.category}) @ (${Math.round(it.xPct)}%, ${Math.round(it.yPct)}%) ${Math.round(it.wPct)}×${Math.round(it.hPct)}% rot=${it.rotation}°`)
                .join("\n")}`,
            },
          ],
          structuredContent: { project: committed, blueprint: committed.blueprint },
        };
      }

      // action === "render"
      if (!project.blueprint?.sourcePath || !fs.existsSync(project.blueprint.sourcePath)) {
        throw new Error("请先对一张房间照片执行 Blueprint 平面图解析（action='analyze'）。");
      }
      const baseBlueprintId = project.blueprint.blueprintId || null;
      const baseBpSourcePath = project.blueprint.sourcePath;
      if (Array.isArray(args.items)) {
        const nextItems = normalizeBlueprintItems(args.items);
        project = commitProject(
          project.id,
          (latest) => {
            if (!latest.blueprint) {
              throw new Error("Blueprint 并发冲突：当前工程的 Blueprint 方案已被清除。");
            }
            if (
              !pathsEqual(latest.blueprint.sourcePath, baseBpSourcePath) ||
              (baseBlueprintId ? latest.blueprint.blueprintId !== baseBlueprintId : Boolean(latest.blueprint.blueprintId))
            ) {
              throw new Error("Blueprint 并发冲突：当前工程已切换为新的房间解析方案或更换了房间原图，请刷新后重试。");
            }
            latest.blueprint.items = nextItems;
          },
          { setActive: false }
        );
      }

      // Compute human-readable diff between originalItems and updated items
      const origMap = new Map((project.blueprint.originalItems || []).map((i) => [i.id, i]));
      const curMap = new Map((project.blueprint.items || []).map((i) => [i.id, i]));
      const diffs = [];
      for (const [id, cur] of curMap) {
        const old = origMap.get(id);
        if (!old) {
          diffs.push(`Added "${cur.name}" at (${Math.round(cur.xPct)}%, ${Math.round(cur.yPct)}%)`);
        } else if (
          Math.abs(cur.xPct - old.xPct) > 2 ||
          Math.abs(cur.yPct - old.yPct) > 2 ||
          Math.abs((cur.rotation || 0) - (old.rotation || 0)) > 5
        ) {
          diffs.push(
            `Moved "${cur.name}" from (${Math.round(old.xPct)}%, ${Math.round(old.yPct)}%) to (${Math.round(
              cur.xPct
            )}%, ${Math.round(cur.yPct)}%) rotation=${Math.round(cur.rotation || 0)}°`
          );
        }
      }
      for (const [id, old] of origMap) {
        if (!curMap.has(id)) diffs.push(`Removed "${old.name}"`);
      }

      const diagramPath = path.join(pDir, `blueprint_plan_${Date.now().toString(36)}.png`);
      await renderBlueprintDiagramPng(project.blueprint, diagramPath, { signal });

      const rendered = await runBlueprintRender(CONFIG_FILE, {
        originalBuffer: fs.readFileSync(project.blueprint.sourcePath),
        originalMime: getMimeByPath(project.blueprint.sourcePath),
        floorplanPngBuffer: fs.readFileSync(diagramPath),
        planDiffSummary: diffs.join("; "),
        prompt: args.prompt || "",
        imageSize: args.imageSize || "2K",
        ingredients: getActiveIngredients(true),
        signal,
      });

      const outPath = path.join(pDir, `blueprint_render_${Date.now().toString(36)}.png`);
      fs.writeFileSync(outPath, rendered.buffer);
      // Verify Blueprint was neither cleared nor re-analyzed concurrently before registering render preview!
      let committed;
      try {
        committed = commitProject(
          project.id,
          (latest) => {
            if (!latest.blueprint) {
              throw new Error("Blueprint 并发冲突：当前工程的 Blueprint 方案在渲染期间已被清除，已放弃过期渲染结果。");
            }
            const samePlan =
              pathsEqual(latest.blueprint.sourcePath, baseBpSourcePath) &&
              (baseBlueprintId ? latest.blueprint.blueprintId === baseBlueprintId : !latest.blueprint.blueprintId);
            if (!samePlan) {
              throw new Error("Blueprint 并发冲突：当前工程在渲染期间已重新解析了新房间或更换了原图，已放弃旧房间的过期渲染结果。");
            }
            latest.blueprint.diagramPath = diagramPath;
            latest.blueprint.renderedPath = outPath;
            latest.latestPreviewPath = outPath;
          },
          { setActive: false }
        );
      } catch (commitErr) {
        try {
          if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
          if (fs.existsSync(diagramPath)) fs.unlinkSync(diagramPath);
        } catch {}
        throw commitErr;
      }

      return {
        content: [
          {
            type: "text",
            text: `Blueprint 空间重绘完成（变更：${diffs.join("; ") || "整体润色"}）：\`${outPath}\``,
          },
        ],
        structuredContent: { project: committed, outPath, diffs },
      };
    }

    if (name === "studio_flow_music") {
      if (["inspect", "draft", "confirmSend", "collect", "forget", "reviewExisting", "collectExisting"].includes(args.action)) {
        if (args.action==="collect" || args.action==="forget") {
          if (args.pendingId) await musicMonitor.take(args.projectId,args.pendingId);
        }
        const state = await studioMusic(args, signal);
        if (args.action==="confirmSend" && args.background===true && state.pendingId) {
          const expires=Date.now()+30*60_000;
          const started = trackMusic(musicMonitor,async target=>{
            assertStudioStorageReady(target.projectId);
            return studioMusic(target);
          },{projectId:args.projectId,pendingId:state.pendingId},expires);
          if (started) activeMusicTarget = { projectId: args.projectId, id: state.pendingId };
        }
        if (state.pendingId) state.backgroundUntil=musicMonitor.until(args.projectId,state.pendingId);
        return { content: [{ type: "text", text: state.audio ? "已收取配乐。" : "OK" }], structuredContent: state };
      }
      const result = args.action === "open"
        ? (linuxFlow
          ? await openFlowMusic(url => linuxFlow.openMusic(url, signal))
          : browserBackendStore && (await resolveMacMusicBackend(signal)) === "ego-lite"
            ? await openFlowMusic(url => egoMusicDriver.openMusic(url, signal), { browser: "ego-lite" })
            : await openFlowMusic())
        : await importFlowMusic(args, signal, (buffer, fileName) => {
        const format = inspectMusic(buffer);
        const project = resolveOrCreateProject(args.projectId, "audio", "Audio 音轨工坊");
        const title = path.basename(String(fileName || "Flow Music")).replace(/\.(wav|mp3)$/i, "").trim().slice(0, 96);
        return storeAudioTrack(project, { buffer, ...format }, {
          kind: "music", title: title || "Flow Music", imported: true,
        });
      });
      return { content: [{ type: "text", text: result.audio ? "配乐已导入。" : "OK" }], structuredContent: result };
    }

    // 17. Paid music and speech generation. No fallback to another model.
    if (name === "generate_audio") {
      if (!["music", "tts"].includes(args.kind)) throw new Error("请选择音乐或旁白。");
      if (typeof args.prompt !== "string" || !args.prompt.trim()) throw new Error("请输入配乐描述、修改要求或旁白文稿。");
      const music = args.kind === "music";
      if (!music && (args.editTrackId != null || args.referenceDataUrl != null || args.model === "lyria-4" || args.useGeminiKey === true))
        throw new Error("Lyria 仅用于配乐。");
      const project = resolveOrCreateProject(args.projectId, "audio", "Audio 音轨工坊");
      const dir = projectDir(project.id);
      ensureDir(dir);
      const editTrack = args.editTrackId != null ? project.audioTracks?.find(t => t.id === args.editTrackId) : null;
      if (args.editTrackId != null && !editTrack) throw new Error("未找到当前工程的原配乐，本次未提交。");
      const voiceName = args.voiceName || "Kore";
      const result = music ? await runLyriaMusic(CONFIG_FILE, {
        prompt: args.prompt, model: args.model, mood: args.mood, bpm: args.bpm,
        instrumental: args.instrumental !== false, referenceDataUrl: args.referenceDataUrl,
        editTrack, projectDir: dir, useGeminiKey: args.useGeminiKey === true, signal,
      }) : await runGeminiTts(CONFIG_FILE, {
        text: args.prompt, voiceName, stylePrompt: args.stylePrompt || "", signal,
      });
      const prefix = editTrack ? "Edit" : music ? "BGM" : `TTS(${voiceName})`;
      const saved = storeAudioTrack(project, result, {
        kind: args.kind, prompt: args.prompt, voiceName, editTrackId: editTrack?.id,
        title: (typeof args.title === "string" && args.title.trim()) || `${prefix} · ${args.prompt.slice(0, 18)}`,
      });
      return {
        content: [{ type: "text", text: `音频已生成 [${result.model || args.kind}] (${(result.buffer.length / 1024).toFixed(0)} KB) · ${saved.audio.path}` }],
        structuredContent: saved,
      };
    }

    // 18. generate_video (Gemini Omni 1.2 Flash / Kinetic / Custom Veo)
    if (name === "generate_video") {
      const project = resolveOrCreateProject(args.projectId, "video", "Video 视频工坊");
      const pDir = projectDir(project.id);
      ensureDir(pDir);
      const stamp = Date.now().toString(36);
      const reqOp = args.operation === "extend" || args.operation === "edit" ? args.operation : "generate";
      const reqProvider = args.provider || "omni";
      const outPath = path.join(pDir, `video_${reqProvider}_${reqOp}_${stamp}.mp4`);

      let prevInteractionId =
        typeof args.previousInteractionId === "string" && args.previousInteractionId.trim()
          ? args.previousInteractionId.trim()
          : null;
      let resolvedSourceVideo =
        typeof args.sourceVideoPath === "string" && args.sourceVideoPath.trim()
          ? path.resolve(expandHome(args.sourceVideoPath))
          : null;

      if (typeof args.clipId === "string" && args.clipId.trim()) {
        const refClip = (project.videoClips || []).find((c) => c.id === args.clipId.trim());
        if (!refClip) {
          throw new Error(`找不到指定视频镜头 ID「${args.clipId}」，请检查工程内的 videoClips。`);
        }
        if (!prevInteractionId && refClip.interactionId) prevInteractionId = refClip.interactionId;
        if (!resolvedSourceVideo && refClip.path) resolvedSourceVideo = refClip.path;
      }

      const res = await generateStudioVideo(CONFIG_FILE, {
        project,
        provider: reqProvider,
        operation: reqOp,
        prompt: args.prompt || "",
        startImagePath: args.startImagePath ? path.resolve(expandHome(args.startImagePath)) : null,
        endImagePath: args.endImagePath ? path.resolve(expandHome(args.endImagePath)) : null,
        ingredients: getActiveIngredients(args.useIngredients !== false),
        previousInteractionId: prevInteractionId,
        sourceVideoPath: resolvedSourceVideo,
        aspectRatio: args.aspectRatio || "16:9",
        durationSeconds: args.durationSeconds || (reqProvider === "kinetic" ? 4 : 5),
        motion: args.motion || "orbit",
        resolution: args.resolution || "720p",
        outPath,
        workDir: pDir,
        signal,
        onProgress,
      });

      const opTag = res.operation === "extend" ? "续写" : res.operation === "edit" ? "精修" : "";
      const clip = {
        id: `vid_${stamp}`,
        title:
          args.title?.trim() ||
          `${res.provider}${opTag ? `·${opTag}` : ""} · ${(args.prompt || project.title).slice(0, 22)}`,
        provider: res.provider,
        operation: res.operation || reqOp,
        model: res.model,
        interactionId: res.interactionId || null,
        previousInteractionId: res.previousInteractionId || prevInteractionId || null,
        prompt: args.prompt || "",
        path: res.outPath,
        keyframePath: res.keyframePath || args.startImagePath || null,
        durationSec: res.durationSec || 5,
        resolution: res.resolution || args.resolution || "720p",
        aspectRatio: res.aspectRatio || args.aspectRatio || "16:9",
        hasNativeAudio: Boolean(res.hasNativeAudio),
        fallbackFrom: res.fallbackFrom || null,
        fallbackReason: res.fallbackReason || null,
        createdAt: new Date().toISOString(),
      };
      const committed = commitProject(
        project.id,
        (latest) => {
          latest.videoClips = [...(latest.videoClips || []), clip].slice(-20);
          if (!latest.timeline) latest.timeline = { clips: [] };
          latest.timeline.clips = [
            ...(latest.timeline.clips || []),
            { id: clip.id, label: clip.title, path: clip.path, durationSec: clip.durationSec, motion: "zoom-in" },
          ];
        },
        { setActive: false }
      );

      const fallbackNote = res.fallbackReason
        ? `\n> ⚠️ 原引擎暂不可用，已自动切换为 ${res.provider}：${res.fallbackReason}`
        : "";
      const interactionNote = clip.interactionId ? `\n- Interaction ID（可直接用于 extend / edit）：\`${clip.interactionId}\`` : "";

      return {
        content: [
          {
            type: "text",
            text: `视频镜头已生成 [${res.provider} · ${res.model}] (${clip.durationSec}s · ${clip.resolution}${
              clip.hasNativeAudio ? " · 原生立体声音效" : ""
            })：\`${clip.path}\`${interactionNote}${fallbackNote}`,
          },
        ],
        structuredContent: { clip, project: committed, fallbackReason: res.fallbackReason || null },
      };
    }

    // 19. build_scene_timeline (Scene Builder)
    if (name === "build_scene_timeline") {
      const project = resolveOrCreateProject(args.projectId, "timeline", "Scene Builder 分镜成片");
      const pDir = projectDir(project.id);
      ensureDir(pDir);

      // Commit explicitly supplied timeline settings BEFORE async FFmpeg render, strictly localizing cross-project asset refs so deleting Project A cannot break Project B!
      const normalizeTimelineRef = (rawPath, prefix) => {
        if (!rawPath) return null;
        const abs = path.resolve(expandHome(rawPath));
        if (isInsideOtherProjectDir(abs, pDir)) {
          return localizeProjectAsset(pDir, abs, prefix, { strict: true });
        }
        return abs;
      };
      const localizedClips = Array.isArray(args.clips)
        ? args.clips.map((c, idx) =>
            c && typeof c === "object" && typeof c.path === "string" && c.path.trim()
              ? { ...c, path: normalizeTimelineRef(c.path, `clip_${idx}`) }
              : c
          )
        : null;
      const preCommitted = commitProject(
        project.id,
        (latest) => {
          if (!latest.timeline) latest.timeline = { clips: [] };
          if (localizedClips) latest.timeline.clips = localizedClips;
          const bgmPath = args.bgmPath === undefined ? latest.timeline.bgmPath : normalizeTimelineRef(args.bgmPath, "bgm");
          const sourceSec = latest.audioTracks?.find(track => track.path === bgmPath)?.durationSec;
          Object.assign(latest.timeline, resolveBgmTiming(latest.timeline, bgmPath, args, sourceSec), { bgmPath });
          if (Number.isFinite(args.bgmVolume)) latest.timeline.bgmVolume = Number(args.bgmVolume);
          if (args.voicePath !== undefined) latest.timeline.voicePath = args.voicePath ? normalizeTimelineRef(args.voicePath, "voice") : null;
          if (Number.isFinite(args.voiceVolume)) latest.timeline.voiceVolume = Number(args.voiceVolume);
          if (Number.isFinite(args.transitionSec)) latest.timeline.transitionSec = Number(args.transitionSec);
          if (typeof args.preserveClipAudio === "boolean") latest.timeline.preserveClipAudio = args.preserveClipAudio;
          latest.mode = "timeline";
        },
        { setActive: false }
      );

      let rendered = null;
      let committed = preCommitted;
      if (args.render !== false) {
        const outMp4 = path.join(pDir, `scene_final_${Date.now().toString(36)}.mp4`);
        rendered = await buildSceneTimelineVideo({
          clips: preCommitted.timeline.clips,
          bgmPath: preCommitted.timeline.bgmPath,
          bgmVolume: preCommitted.timeline.bgmVolume,
          bgmStartSec: preCommitted.timeline.bgmStartSec,
          bgmFadeSec: preCommitted.timeline.bgmFadeSec,
          voicePath: preCommitted.timeline.voicePath,
          voiceVolume: preCommitted.timeline.voiceVolume,
          preserveClipAudio: preCommitted.timeline.preserveClipAudio !== false,
          outMp4Path: outMp4,
          width: Number(args.width) || 1280,
          height: Number(args.height) || 720,
          transitionSec: preCommitted.timeline.transitionSec ?? 0.4,
          signal,
        });
        committed = commitProject(
          project.id,
          (latest) => {
            if (!latest.timeline) latest.timeline = { clips: [] };
            latest.timeline.renderedPath = rendered.outPath;
            latest.timeline.renderSize = { width: rendered.width, height: rendered.height };
          },
          { setActive: false }
        );
      }

      return {
        content: [
          {
            type: "text",
            text: rendered
              ? `Scene Builder 成片渲染完成（${rendered.clipCount} 个镜头，约 ${rendered.durationSec}s，${rendered.width}×${rendered.height}${
                  rendered.preservedClipAudio ? "，已保留镜头原生音轨" : ""
                }）：\`${rendered.outPath}\``
              : `Scene Builder 时间线已更新（${committed.timeline.clips.length} 个镜头）。`,
          },
        ],
        structuredContent: { project: committed, rendered },
      };
    }

    // 19b. caption_video (Gemini 3.5 Transcribe -> .srt + Portable Pillow/FFmpeg Styled Caption Burn-In)
    if (name === "caption_video") {
      const action = args.action === "transcribe" || args.action === "burn" ? args.action : "auto";
      const project = resolveOrCreateProject(args.projectId, "timeline", "Scene Builder 字幕工程");
      const pDir = projectDir(project.id);
      ensureDir(pDir);

      const fallbackVideo =
        project.timeline?.renderedPath ||
        project.videoClips?.[project.videoClips.length - 1]?.path ||
        project.parallaxVideos?.[project.parallaxVideos.length - 1]?.path ||
        null;
      const targetVideo =
        typeof args.videoPath === "string" && args.videoPath.trim()
          ? path.resolve(expandHome(args.videoPath))
          : fallbackVideo;

      if (!targetVideo || !fs.existsSync(targetVideo)) {
        throw new Error("未找到可处理的视频/音频文件，请先生成或渲染视频，或显式传入 videoPath。");
      }

      const stamp = Date.now().toString(36);
      let srtText = "";
      let srtPath = null;
      let transcribeRes = null;

      if (action === "transcribe" || action === "auto") {
        onProgress({ progress: 20, total: 100, message: "正在用 Gemini 3.8 Flash 识别语音并生成 .srt 时间轴…" });
        transcribeRes = await runMediaTranscribe(CONFIG_FILE, {
          mediaPath: targetVideo,
          language: args.language || "",
          prompt: args.prompt || "",
          signal,
        });
        srtText = transcribeRes.srtText;
        srtPath = path.join(pDir, `captions_${stamp}.srt`);
        atomicWriteFileBuf(srtPath, Buffer.from(srtText, "utf8"));
      } else {
        if (typeof args.srtText === "string" && args.srtText.trim()) {
          srtText = args.srtText.trim() + "\n";
          srtPath = path.join(pDir, `captions_${stamp}.srt`);
          atomicWriteFileBuf(srtPath, Buffer.from(srtText, "utf8"));
        } else if (typeof args.srtPath === "string" && args.srtPath.trim()) {
          const absSrt = path.resolve(expandHome(args.srtPath));
          if (!fs.existsSync(absSrt)) throw new Error(`找不到字幕文件：${args.srtPath}`);
          srtText = fs.readFileSync(absSrt, "utf8");
          srtPath = absSrt;
        } else if (project.timeline?.srtText && String(project.timeline.srtText).trim()) {
          srtText = String(project.timeline.srtText);
          srtPath = project.timeline.srtPath || path.join(pDir, `captions_${stamp}.srt`);
          if (!fs.existsSync(srtPath)) atomicWriteFileBuf(srtPath, Buffer.from(srtText, "utf8"));
        } else {
          throw new Error("烧录字幕（burn）需要提供 srtText、srtPath，或先执行 transcribe 生成字幕。");
        }
      }

      let burned = null;
      if (action === "burn" || (action === "auto" && srtText.trim())) {
        onProgress({ progress: 65, total: 100, message: "正在渲染中英文字幕卡片并烧录至 MP4…" });
        const outCaptioned = path.join(pDir, `scene_captioned_${stamp}.mp4`);
        burned = await burnSubtitlesIntoVideo({
          videoPath: targetVideo,
          srtText,
          outMp4Path: outCaptioned,
          style: args.style || "pill",
          position: args.position || "bottom",
          fontSize: Number(args.fontSize) || 0,
          signal,
        });
      }

      const committed = commitProject(
        project.id,
        (latest) => {
          if (!latest.timeline) latest.timeline = { clips: [] };
          if (srtPath) latest.timeline.srtPath = srtPath;
          latest.timeline.srtText = srtText;
          if (burned?.outPath) {
            latest.timeline.captionedPath = burned.outPath;
            latest.timeline.renderedPath = burned.outPath;
          }
          latest.mode = "timeline";
        },
        { setActive: false }
      );

      onProgress({ progress: 100, total: 100, message: "字幕处理完成" });
      const segCount = transcribeRes ? transcribeRes.segments.length : burned?.cueCount || 0;
      const summary = burned
        ? `字幕烧录完成（${burned.cueCount} 条字幕 · ${burned.style}/${burned.position} · ${burned.width}×${burned.height}）：\n- 带字幕 MP4：\`${burned.outPath}\`\n- SRT 文件：\`${srtPath}\``
        : segCount > 0
        ? `语音转写完成（${transcribeRes.model} · 共 ${segCount} 条字幕 · 语言 ${transcribeRes.language}）：\`${srtPath}\``
        : `已完成检测（${transcribeRes?.model || "gemini-3.8-flash"}）：该视频未检测到明确人声对白（已生成空 SRT：\`${srtPath}\`，可直接手工编辑字幕后烧录）。`;

      return {
        content: [{ type: "text", text: summary }],
        structuredContent: {
          action,
          srtPath,
          srtText,
          segments: transcribeRes?.segments || [],
          language: transcribeRes?.language || null,
          burned,
          project: committed,
        },
      };
    }

    // 20. polish_project / studio_polish
    if (name === "polish_project" || name === "studio_polish") {
      onProgress({ progress: 25, total: 100, message: "正在用 Nano Banana 3 进行光影融合 Polish…" });
      const { polishedPath, beforePreviewPath, project, usage } = await performPolish({ ...args, signal });
      onProgress({ progress: 100, total: 100, message: "Polish 完成" });
      return {
        content: [
          {
            type: "text",
            text: `Polish 光影融合完成：\`${polishedPath}\`${
              name === "polish_project" ? loupeHint([beforePreviewPath, polishedPath]) : ""
            }`,
          },
        ],
        structuredContent: { polishedPath, beforePreviewPath, project, usage },
      };
    }

    // 21. export_project / studio_export
    if (name === "export_project" || name === "studio_export") {
      const res = await performExport(args);
      return {
        content: [{ type: "text", text: `已导出 (${args.kind})：${res.paths.join(", ")}` }],
        structuredContent: res,
      };
    }

    // 22. list_workflows / studio_refresh_workflows
    if (name === "list_workflows" || name === "studio_refresh_workflows") {
      if (name === "studio_refresh_workflows" && args.recoveryFor !== undefined) {
        return {
          content: [{ type: "text", text: "Saved interrupted workflows." }],
          structuredContent: { interrupted: recentInterruptedRuns(args.recoveryFor) },
        };
      }
      const discovered = discoverFlowPacks(DATA_DIR, process.cwd());
      const plaza = await loadPlazaCatalog(DATA_DIR, { cwd: process.cwd(), signal,
        community: name === "studio_refresh_workflows" && args.community === "refresh" ? "refresh" : "cache" });
      const lines = [
        `Craft Flow 开放工作流（已安装 ${discovered.workflows.length} 个 / 广场收录 ${plaza.packs.length} 个）：`,
        ...discovered.workflows.map(
          (w) =>
            `- \`${w.id}\` (${w.zhName} / ${w.runtime === "script" ? "L2 脚本" : "L1 声明式"} / ${w.source} / scope=${w.projectScope}${
              w.pinned ? " · 已钉选" : ""
            }${!w.trusted ? " · 待用户在 UI 审阅授信" : ""}${!w.valid ? ` · 无效: ${w.error}` : ""}) — ${w.description}`
        ),
        `\n扩展目录：个人 \`${discovered.roots.user}\`${discovered.roots.workspace ? ` | 工作区 \`${discovered.roots.workspace}\`` : ""}`,
      ];
      const structured =
        name === "studio_refresh_workflows"
          ? { workflows: discovered.workflows, workflowRoots: discovered.roots, conflicts: discovered.conflicts, plaza }
          : {
              workflows: discovered.workflows.map((w) => ({
                id: w.id,
                name: w.name,
                zhName: w.zhName,
                runtime: w.runtime,
                projectScope: w.projectScope,
                source: w.source,
                trusted: w.trusted,
                valid: w.valid,
                error: w.error,
                inputs: w.inputs,
              })),
              plazaCount: plaza.packs.length,
              conflicts: discovered.conflicts,
            };
      return {
        content: [{ type: "text", text: lines.join("\n") }],
        structuredContent: structured,
      };
    }

    // 23. run_flow_pack / studio_run_flow_pack
    if (name === "run_flow_pack" || name === "studio_run_flow_pack") {
      const discovered = discoverFlowPacks(DATA_DIR, process.cwd());
      const pack = discovered.workflows.find((w) => w.id === args.workflowId);
      if (!pack) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `找不到工作流「${args.workflowId}」。可用 Flow Pack：${discovered.workflows.map((w) => w.id).join(", ")}`,
            },
          ],
        };
      }

      // A local pair never enters the paid single-image pre-step or mutates an existing project.
      const popout = (pack.source === "builtin" ? pack.id : pack.builtinPreset) === "naked-eye-3d";
      const pair = popout && (args.inputs?.backgroundPath || args.inputs?.foregroundPath);
      let localLayers;
      if (pair) {
        if (args.inputs.imagePath || args.projectId) {
          throw new Error("本地两张图会新建工程，请勿同时指定单图拆层 imagePath 或已有 projectId。");
        }
        localLayers = [args.inputs.backgroundPath, args.inputs.foregroundPath].map((file, i) => {
          if (typeof file !== "string" || !file.trim()) throw new Error("请同时选择背景和透明前景 PNG。");
          const imagePath = path.resolve(expandHome(file.trim()));
          if (!fs.statSync(imagePath).isFile() || !/\.(jpe?g|png|webp)$/i.test(imagePath) || !readImageDimensions(imagePath).width) {
            throw new Error("请选择本地 PNG、JPEG 或 WebP 图片。");
          }
          if (i && !/\.png$/i.test(imagePath)) throw new Error("前景图请使用透明 PNG。");
          return imagePath;
        });
      }

      // Preflight trust gate, required inputs, AND verified L2 snapshot BEFORE creating any new project on disk!
      let prepared;
      try {
        prepared = preflightFlowPack({ pack, rawInputs: args.inputs || {}, dataDir: DATA_DIR, prepareSnapshot: true });
      } catch (err) {
        if (err?.code === "NEEDS_USER_TRUST") {
          return {
            isError: true,
            content: [{ type: "text", text: err.message }],
            structuredContent: {
              needsUserTrust: true,
              workflowId: err.workflowId,
              packName: err.packName,
              packSha256: err.packSha256,
              fileCount: err.fileCount,
            },
          };
        }
        throw err;
      }

      // Respect projectScope ("new" by default so running a Flow Pack NEVER wipes user's carefully edited layers!)
      const hasExplicitProjectId = typeof args.projectId === "string" && args.projectId.trim().length > 0;
      const isNaked3dWithFreshImage = popout && Boolean(args.inputs?.imagePath || localLayers);
      const useActiveScope =
        hasExplicitProjectId || (pack.projectScope === "active" && !isNaked3dWithFreshImage);

      const recordPartialCancelHistory = (targetId, partialData, phaseText) => {
        try {
          const recoverable = prepared.planHash && name === "studio_run_flow_pack";
          commitProject(
            targetId,
            (latest) => {
              if (recoverable && partialData.previewImagePath) latest.latestPreviewPath = partialData.previewImagePath;
              latest.workflowRuns = [
                ...(latest.workflowRuns || []),
                {
                  runId: partialData.runId,
                  workflowId: pack.id,
                  workflowName: pack.zhName,
                  status: "cancelled_partial",
                  ...(recoverable ? {
                    planHash: prepared.planHash,
                    imageHashes: prepared.imageHashes,
                    reusableCount: prepared.imageHashes.length,
                  } : {}),
                  summary: recoverable
                    ? `已取消，已保留 ${prepared.imageHashes.length} 张通过检查的原图。请先核对用量，不会自动重试。`
                    : `工作流「${pack.zhName}」${phaseText}（前置步骤已完成 ${
                    (partialData.executedSteps || []).filter((s) => !s.skipped).length
                  } 步，可能已更新工程素材）。`,
                  previewImagePath: partialData.previewImagePath || null,
                  videoPath: partialData.videoPath || null,
                  outputs: partialData.outputs || [],
                  nextModule: partialData.nextModule || "flows",
                  createdAt: new Date().toISOString(),
                },
              ].slice(-24);
            },
            { setActive: false }
          );
          return { recorded: true, error: null };
        } catch (histErr) {
          return { recorded: false, error: histErr?.message || String(histErr) };
        }
      };

      let project;
      try {
        const source = await prepareFlagship({
          pack, prepared, projectId: args.projectId, configFile: CONFIG_FILE,
          signal, studio: name === "studio_run_flow_pack",
          readHistory: id => ({ dir: projectDir(id), runs: loadProject(id)?.workflowRuns }),
        });
        if (hasPlannedMusicModel(pack, prepared, LYRIA_MODEL)) {
          try {
            resolveLyriaConfig(CONFIG_FILE, LYRIA_MODEL);
          } catch (error) {
            throw new Error(`${error.message} 工作流尚未启动。可在设置中选择 Gemini API Key，或关闭配乐后在音轨工坊单独生成。`);
          }
        }
        if (useActiveScope) {
          project = resolveOrCreateProject(hasExplicitProjectId ? args.projectId : null, "flows", `Flow · ${pack.zhName}`);
          // Write pre-run project backup snapshot before mutating an existing project (bounded to newest 10)
          try {
            const backupPath = path.join(projectDir(project.id), `project.pre-${Date.now().toString(36)}.json`);
            fs.writeFileSync(backupPath, JSON.stringify(project, null, 2) + "\n", "utf8");
            pruneProjectPreBackups(project.id, 10);
          } catch {}
        } else {
          project = createEmptyProject({ title: `Flow · ${pack.zhName}`, mode: "flows" });
          saveProject(project, false);
          for (const imagePath of localLayers || []) {
            ({ project } = await performAddLayer({ projectId: project.id, imagePath, autoCutout: false, signal }));
          }
        }

        var runResult = await executeFlowPack({
          pack,
          rawInputs: args.inputs || {},
          dataDir: DATA_DIR,
          project,
          ingredients: getActiveIngredients(true),
          primitives: { ...buildWorkflowPrimitives(), ...(source ? { "flagship.source": source } : {}) },
          prepared,
          allowProjectDir: useActiveScope,
          signal,
          onProgress,
        });
      } catch (err) {
        if (err?.code === "NEEDS_USER_TRUST") {
          return {
            isError: true,
            content: [{ type: "text", text: err.message }],
            structuredContent: {
              needsUserTrust: true,
              workflowId: err.workflowId,
              packName: err.packName,
              packSha256: err.packSha256,
              fileCount: err.fileCount,
            },
          };
        }
        // The provider or a broken response stream can report "aborted" too.
        // For the built-in AI plans, only the actual signal denotes cancellation.
        const wasCancelled = signal?.aborted || (!prepared.planHash && /取消|abort/i.test(err?.message || ""));
        if (err?.partialRun && wasCancelled) {
          const histRes = recordPartialCancelHistory(
            (err.partialRun.project || project).id,
            err.partialRun,
            "在执行过程中被取消"
          );
          if (histRes.recorded) {
            throw new Error("工作流执行已取消（已完成的前置步骤与运行记录已保留在工程历史中）。");
          }
          throw new Error(
            `工作流执行已取消，但写入取消历史记录失败（${histRes.error}）；前置步骤可能已更新工程素材，请手动检查。`
          );
        }
        if (prepared.planHash && project && err?.partialRun && name === "studio_run_flow_pack") {
          const partial = err.partialRun;
          const count = prepared.imageHashes.length;
          const record = {
            runId: partial.runId, workflowId: pack.id, workflowName: pack.zhName,
            status: "failed_partial", planHash: prepared.planHash, imageHashes: prepared.imageHashes,
            reusableCount: count, outputs: partial.outputs, previewImagePath: partial.previewImagePath,
            summary: `本次未完成，已保留 ${count} 张通过检查的原图。请先核对用量，不会自动重试。`,
            createdAt: new Date().toISOString(),
          };
          const saved = commitProject(project.id, latest => {
            latest.workflowRuns = [...(latest.workflowRuns || []), record].slice(-24);
            if (record.previewImagePath) latest.latestPreviewPath = record.previewImagePath;
          }, { setActive: true });
          return {
            isError: true, content: [{ type: "text", text: err.message }],
            structuredContent: { run: record, project: saved, recentProjects: listProjectSummaries() },
          };
        }
        throw err;
      } finally {
        cleanupPreparedFlowPack(prepared);
      }

      const targetProjectId = (runResult.project || project).id;
      if (signal?.aborted) {
        // Record partial cancellation in workflowRuns so the user has full visibility into steps that already mutated the project!
        const histRes = recordPartialCancelHistory(targetProjectId, runResult, "在收尾阶段被取消");
        if (histRes.recorded) {
          throw new Error("工作流执行已取消（部分已完成步骤记录已保留在工程历史中）。");
        }
        throw new Error(
          `工作流执行已取消，但写入取消历史记录失败（${histRes.error}）；前置步骤可能已更新工程素材，请手动检查。`
        );
      }

      const lastVideoStep = [...(runResult.executedSteps || [])]
        .reverse()
        .find((s) => !s.skipped && s.videoPath);
      const runRecord = {
        runId: runResult.runId,
        workflowId: pack.id,
        workflowName: pack.zhName,
        status: "completed",
        packSha256: pack.packSha256,
        recipeInputs: portableSettings(pack, prepared.inputs),
        summary: runResult.summary,
        previewImagePath: runResult.previewImagePath,
        videoPath: runResult.videoPath,
        outputs: runResult.outputs,
        nextModule: runResult.nextModule,
        createdAt: new Date().toISOString(),
      };
      // Interactive side-pane runs explicitly switch the UI to the newly created project, so sync activeProjectId ONLY for studio_run_flow_pack (never background agent run_flow_pack)!
      const shouldSetActiveForUi = name === "studio_run_flow_pack" && !useActiveScope;
      const updatedProj = commitProject(
        targetProjectId,
        (latest) => {
          latest.workflowRuns = [...(latest.workflowRuns || []), runRecord].slice(-24);
          if (runResult.previewImagePath) latest.latestPreviewPath = runResult.previewImagePath;

          // Record raw generated clips in videoClips/timeline, but NEVER re-append a final timeline.render MP4 back into timeline.clips!
          if (runResult.videoPath && fs.existsSync(runResult.videoPath)) {
            // The ad already contains its mastered soundtrack. Keep the editable
            // source in audioTracks without attaching the same music twice.
            if (prepared.planHash && pack.id === "commerce-director" && latest.timeline?.bgmPath &&
                runResult.executedSteps.some(s => s.id === "score" && s.path === latest.timeline.bgmPath)) {
              latest.timeline.bgmPath = null;
            }
            const isReel = (pack.source === "builtin" ? pack.id : pack.builtinPreset) === "flow-storyboard-reel";
            if (isReel) {
              latest.timeline ||= { clips: [] };
              latest.timeline.renderedPath = runResult.videoPath;
            }
            const isRenderedFinal = Boolean(
              (lastVideoStep && lastVideoStep.action === "timeline.render" && lastVideoStep.videoPath === runResult.videoPath) ||
                latest.timeline?.renderedPath === runResult.videoPath
            );
            const alreadyClip = (latest.videoClips || []).some((c) => c.path === runResult.videoPath);
            if (!alreadyClip) {
              const clip = {
                id: `vid_${Date.now().toString(36)}`,
                title: `${pack.zhName} · ${latest.title}`,
                provider: `flow:${pack.id}`,
                model: pack.runtime,
                prompt: runResult.summary,
                path: runResult.videoPath,
                keyframePath: runResult.previewImagePath || null,
                durationSec: Number(runResult.durationSec) || Number(args.inputs?.durationSec) || 4,
                isFinalRender: isRenderedFinal,
                createdAt: new Date().toISOString(),
              };
              latest.videoClips = [...(latest.videoClips || []), clip].slice(-20);
              if (!isRenderedFinal) {
                if (!latest.timeline) latest.timeline = { clips: [] };
                const alreadyInTl = (latest.timeline.clips || []).some((c) => c.path === clip.path);
                if (!alreadyInTl) {
                  latest.timeline.clips = [
                    ...(latest.timeline.clips || []),
                    { id: clip.id, label: clip.title, path: clip.path, durationSec: clip.durationSec, motion: "zoom-in" },
                  ];
                }
              }
            }
          }
        },
        { setActive: shouldSetActiveForUi }
      );

      const outImages = (runResult.outputs || []).filter((o) => o.kind === "image").map((o) => o.path);
      const outLines = [
        runResult.summary,
        `- 工程 ID：\`${updatedProj.id}\``,
        ...(runResult.outputs || []).map((o) => `- [${o.kind}] ${o.label}: \`${o.path}\``),
        ...(name === "run_flow_pack" && outImages.length >= 2 ? [loupeHint(outImages).trim()] : []),
      ];

      if (name === "studio_run_flow_pack") {
        const refreshed = discoverFlowPacks(DATA_DIR, process.cwd());
        return {
          content: [{ type: "text", text: outLines.join("\n") }],
          structuredContent: {
            run: runRecord,
            project: updatedProj,
            workflows: refreshed.workflows,
            recentProjects: listProjectSummaries(),
          },
        };
      }

      return {
        content: [{ type: "text", text: outLines.join("\n") }],
        structuredContent: {
          run: runRecord,
          projectId: updatedProj.id,
          nextModule: runResult.nextModule,
        },
      };
    }

    // 24. create_flow_pack / studio_create_flow_pack ("对话即造工具")
    if (name === "create_flow_pack" || name === "studio_create_flow_pack") {
      const created = scaffoldFlowPack({
        id: args.id,
        name: args.name,
        zhName: args.zhName,
        badge: args.badge,
        description: args.description,
        runtime: args.runtime || "declarative",
        projectScope: args.projectScope || "new",
        scope: args.scope || "user",
        cwd: process.cwd(),
        inputs: args.inputs,
        steps: args.steps,
        preSteps: args.preSteps,
        entry: args.entry || "run.py",
        scriptCode: args.scriptCode,
        nextModule: args.nextModule,
        dataDir: DATA_DIR,
        pin: args.pin !== false,
        overwrite: args.overwrite === true,
      });
      const trustNote = created.requiresUserTrust
        ? `\n- ⚠️ 安全说明：新创建的 Level 2 脚本默认**未授信**（SHA-256: \`${created.packSha256.slice(0, 16)}…\`），请调用 \`open_studio({ mode: "flows", workflowId: "${created.id}", openAudit: true })\` 让用户在侧栏审阅源码并点击「确认信任」后再运行。`
        : `\n现已出现在 Craft Flow 左侧 Flows 面板并可直接调用 \`run_flow_pack\` 运行。`;

      if (name === "studio_create_flow_pack") {
        const discovered = discoverFlowPacks(DATA_DIR, process.cwd());
        const plaza = await loadPlazaCatalog(DATA_DIR, { cwd: process.cwd() });
        return {
          content: [
            {
              type: "text",
              text: `已创建并热加载新工作流 Flow Pack「${created.manifest.zhName}」(\`${created.id}\`)：\n- 目录：\`${created.dir}\`\n- 清单：\`${created.manifestPath}\`${trustNote}`,
            },
          ],
          structuredContent: {
            created,
            workflows: discovered.workflows,
            workflowRoots: discovered.roots,
            plaza,
          },
        };
      }

      return {
        content: [
          {
            type: "text",
            text: `已创建并热加载新工作流 Flow Pack「${created.manifest.zhName}」(\`${created.id}\`)：\n- 目录：\`${created.dir}\`\n- 清单：\`${created.manifestPath}\`${trustNote}`,
          },
        ],
        structuredContent: {
          created: {
            id: created.id,
            dir: created.dir,
            manifestPath: created.manifestPath,
            runtime: created.manifest.runtime,
            packSha256: created.packSha256,
            requiresUserTrust: created.requiresUserTrust,
          },
        },
      };
    }

    // 25. manage_flow_packs / studio_manage_flow_packs (UI-only Trust Gate!)
    if (name === "manage_flow_packs" || name === "studio_manage_flow_packs") {
      const action = args.action;
      const isAppCall = name === "studio_manage_flow_packs";

      if (action === "recipe_preview" || action === "recipe_save") {
        if (!isAppCall) throw new Error("请在 Craft Flow 侧栏预览和保存分享内容。");
        const packs = discoverFlowPacks(DATA_DIR).workflows;
        if (action === "recipe_preview") {
          let project;
          if (args.from === "project" || args.from === "run") {
            const projectId = args.projectId ?? loadIndex({ strict: true }).activeProjectId;
            project = loadProject(projectId, { strict: true });
            if (!project || project.id !== projectId) throw new Error("请先打开要提取的工程。");
          }
          const recipe = previewRecipe(args, { project, packs });
          return { content: [{ type: "text", text: recipe.name }], structuredContent: { recipe } };
        }
        const created = saveRecipe(args, { packs, dataDir: DATA_DIR });
        const discovered = discoverFlowPacks(DATA_DIR);
        return { content: [{ type: "text", text: "已另存为新工作流，尚未运行。" }],
          structuredContent: { created, workflows: discovered.workflows, workflowRoots: discovered.roots,
            plaza: await loadPlazaCatalog(DATA_DIR) } };
      }

      if (args.communitySha256 !== undefined && (typeof args.communitySha256 !== "string" ||
          !/^[a-f0-9]{64}$/.test(args.communitySha256))) throw new Error("请重新同步社区目录，核对工作流摘要。");

      if (action === "trust" && !isAppCall) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `安全拦截：Agent 不得通过模型工具代为授信 Level 2 脚本。请调用 open_studio({ mode: "flows", workflowId: "${args.workflowId || ""}", openAudit: true }) 打开源码审计弹窗，由用户亲自审阅全部文件后点击「确认信任」。`,
            },
          ],
        };
      }

      if (action === "browse_plaza") {
        const plaza = await loadPlazaCatalog(DATA_DIR, {
          remoteUrl: args.remoteRegistryUrl || "",
          community: args.community === "refresh" ? "refresh" : "cache", signal,
          cwd: process.cwd(),
        });
        const lines = [
          `## ${plaza.registryName}（共 ${plaza.packs.length} 套工作流）`,
          ...plaza.packs.map(
            (p) =>
              `- \`${p.id}\` **${p.zhName}** [${p.runtime === "script" ? "L2 脚本" : "L1 声明式"} · ${
                p.installed ? `已安装 (${p.installedSource || "local"})` : "可一键安装"
              }] — ${p.description}`
          ),
        ];
        return {
          content: [{ type: "text", text: lines.join("\n") }],
          structuredContent: isAppCall
            ? { plaza }
            : {
                registryName: plaza.registryName,
                remoteError: plaza.remoteError,
                communityStatus: plaza.communityStatus,
                packs: plaza.packs.map((p) => ({
                  id: p.id,
                  zhName: p.zhName,
                  category: p.category,
                  runtime: p.runtime,
                  origin: p.origin,
                  ...(p.origin === "community" ? { sha256: p.sha256, version: p.version, author: p.author,
                    localConflict: p.localConflict, updateAvailable: p.updateAvailable } : {}),
                  installed: p.installed,
                  installedSource: p.installedSource,
                })),
              },
        };
      }

      if (action === "inspect_source") {
        if (!args.workflowId) return { isError: true, content: [{ type: "text", text: "缺少 workflowId。" }] };
        const source = args.communitySha256
          ? await inspectCommunityFlowPack(DATA_DIR, args.workflowId, { communitySha256: args.communitySha256, signal })
          : inspectFlowPackSource(DATA_DIR, args.workflowId, process.cwd(), { fullText: args.fullText === true });
        return {
          content: [
            {
              type: "text",
              text: `已读取「${source.name}」源码（来源=${source.source}，v${source.version}，共 ${source.fileCount} 个文件，整包 SHA-256=\`${source.packSha256}\`${
                source.hasTruncatedFiles ? "，含超长截断文件需完整加载后再授信" : ""
              }）。`,
            },
          ],
          structuredContent: { source },
        };
      }

      if (action === "install") {
        let installed;
        try {
          installed = await installFlowPack(DATA_DIR, {
            workflowId: args.workflowId || "",
            sourceUrl: args.sourceUrl || "",
            localDir: args.localDir || "",
            remoteRegistryUrl: args.remoteRegistryUrl || "",
            communitySha256: args.communitySha256, signal,
            expectedId: typeof args.expectedId === "string" ? args.expectedId.trim() : "",
            overwrite: args.overwrite === true,
            expectedPrevSha: typeof args.expectedPrevSha === "string" ? args.expectedPrevSha.trim() : "",
            requirePrevSha: isAppCall,
            pin: Boolean(args.pin),
            cwd: process.cwd(),
          });
        } catch (err) {
          if (err?.code === "PACK_EXISTS") {
            return {
              isError: true,
              content: [{ type: "text", text: err.message }],
              structuredContent: {
                packExists: true,
                workflowId: err.workflowId,
                existingSha: err.existingSha || "",
              },
            };
          }
          throw err;
        }
        const trustHint = installed.requiresUserTrust
          ? "（包含外部 L2 脚本，首次运行前需在侧栏源码审计弹窗中点击「确认信任」）"
          : "，现在即可直接运行！";
        if (!isAppCall) {
          return {
            content: [{ type: "text", text: `已安装工作流「${installed.name}」(\`${installed.id}\`) 至 \`${installed.dir}\`${trustHint}` }],
            structuredContent: { installed },
          };
        }
        const discovered = discoverFlowPacks(DATA_DIR, process.cwd());
        const plaza = await loadPlazaCatalog(DATA_DIR, { cwd: process.cwd() });
        return {
          content: [{ type: "text", text: `已安装工作流「${installed.name}」(\`${installed.id}\`) 至 \`${installed.dir}\`${trustHint}` }],
          structuredContent: {
            installed,
            workflows: discovered.workflows,
            workflowRoots: discovered.roots,
            plaza,
          },
        };
      }

      if (action === "uninstall") {
        if (!args.workflowId) return { isError: true, content: [{ type: "text", text: "缺少 workflowId。" }] };
        const removed = uninstallFlowPack(DATA_DIR, args.workflowId);
        if (!isAppCall) {
          return {
            content: [{ type: "text", text: `已卸载工作流 \`${removed.id}\`。` }],
            structuredContent: { removed },
          };
        }
        const discovered = discoverFlowPacks(DATA_DIR, process.cwd());
        const plaza = await loadPlazaCatalog(DATA_DIR, { cwd: process.cwd() });
        return {
          content: [{ type: "text", text: `已卸载工作流 \`${removed.id}\`。` }],
          structuredContent: {
            removed,
            workflows: discovered.workflows,
            workflowRoots: discovered.roots,
            plaza,
          },
        };
      }

      const validManageActions = new Set(["pin", "unpin", "trust", "untrust"]);
      if (!validManageActions.has(action)) {
        return { isError: true, content: [{ type: "text", text: `不支持的操作：${action}` }] };
      }

      const discoveredBefore = discoverFlowPacks(DATA_DIR, process.cwd());
      const pack = discoveredBefore.workflows.find((w) => w.id === args.workflowId);
      if (!pack) {
        return { isError: true, content: [{ type: "text", text: `找不到工作流：${args.workflowId}` }] };
      }
      let trustDigest = null;
      if (action === "trust") {
        // App-only human approval: MUST match exact whole-directory tree digest reviewed in the audit modal!
        const expectedSha = typeof args.expectedSha === "string" ? args.expectedSha.trim() : "";
        if (!expectedSha) {
          return {
            isError: true,
            content: [{ type: "text", text: "安全拦截：授信必须携带在源码审计弹窗中核对过的 expectedSha 整包摘要。" }],
          };
        }
        const liveTree = computePackTreeDigest(pack.dir);
        if (liveTree.digest !== expectedSha) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `安全拦截：工作流文件已发生变动（审阅摘要 ${expectedSha.slice(0, 12)}… ≠ 磁盘最新 ${liveTree.digest.slice(0, 12)}…），已拒绝授信，请重新打开源码审计查看最新内容。`,
              },
            ],
          };
        }
        const binaryFiles = liveTree.files.filter((f) => f.isBinary);
        if (binaryFiles.length > 0) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `安全拦截：工作流包含无法按文本源码完整审阅的二进制文件（${binaryFiles.map((f) => f.relPath).join(", ")}），出于安全策略禁止通过普通授信放行。`,
              },
            ],
          };
        }
        const hasOversizedText = liveTree.files.some((f) => !f.isBinary && f.sizeBytes > MAX_AUDIT_PREVIEW_BYTES);
        if (hasOversizedText && args.reviewedFullText !== true) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `安全拦截：工作流包含超过 ${Math.round(MAX_AUDIT_PREVIEW_BYTES / 1000)} KB 的大文本文件，请先在源码审计弹窗点击「加载全部完整源码」完整审阅后再确认授信。`,
              },
            ],
          };
        }
        trustDigest = liveTree.digest;
      }
      // Atomic cross-process serialized state mutation: reloads latest workflows-state.json inside lock & applies ONLY this action!
      mutateWorkflowState(DATA_DIR, (wfState) => {
        if (action === "pin") {
          if (!wfState.pinnedIds.includes(pack.id)) wfState.pinnedIds.push(pack.id);
        } else if (action === "unpin") {
          wfState.pinnedIds = wfState.pinnedIds.filter((id) => id !== pack.id);
        } else if (action === "trust" && trustDigest) {
          recordTrustedScript(wfState, pack.id, trustDigest);
        } else if (action === "untrust") {
          delete wfState.trustedScripts[pack.id];
        }
      });

      if (!isAppCall) {
        return {
          content: [{ type: "text", text: `已更新工作流「${pack.zhName}」状态：${action}` }],
          structuredContent: { ok: true, workflowId: pack.id, action },
        };
      }
      const discovered = discoverFlowPacks(DATA_DIR, process.cwd());
      const plaza = await loadPlazaCatalog(DATA_DIR, { cwd: process.cwd() });
      return {
        content: [{ type: "text", text: `已更新工作流「${pack.zhName}」状态：${action}` }],
        structuredContent: {
          workflows: discovered.workflows,
          workflowRoots: discovered.roots,
          plaza,
        },
      };
    }

    // ── App-Only Helpers ──

    if (name === "studio_create_project") {
      const mode = ACTIVE_MODULE_IDS.includes(args.mode) ? args.mode : "extract";
      const fresh = createEmptyProject({
        title: typeof args.title === "string" && args.title.trim() ? args.title.trim() : "Craft Flow 新工程",
        mode,
      });
      saveProject(fresh, true);
      return {
        content: [{ type: "text", text: `Created project ${fresh.id}` }],
        structuredContent: { project: fresh, recentProjects: listProjectSummaries() },
      };
    }

    if (name === "studio_check_rev") {
      const idx = loadIndex();
      const requestedId = typeof args.projectId === "string" && args.projectId.trim() ? args.projectId.trim() : null;
      const targetId = requestedId || idx.activeProjectId;
      const proj = targetId ? loadProject(targetId) : null;
      const knownRev = Number.isInteger(args.knownRev) ? args.knownRev : 0;
      const activeChanged = Boolean(idx.activeProjectId && requestedId && idx.activeProjectId !== requestedId && !args.pinProject);
      if (requestedId && !proj) {
        const fallbackActive = idx.activeProjectId ? loadProject(idx.activeProjectId) : null;
        return {
          content: [{ type: "text", text: `Project ${requestedId} was deleted.` }],
          structuredContent: {
            changed: true,
            deleted: true,
            deletedProjectId: requestedId,
            rev: fallbackActive?.rev || 0,
            activeProject: fallbackActive,
            recentProjects: listProjectSummaries(),
          },
        };
      }
      if (!proj) {
        return { content: [{ type: "text", text: "No project." }], structuredContent: { changed: false, rev: 0 } };
      }
      if (proj.rev > knownRev || activeChanged) {
        const latestProj = activeChanged ? loadProject(idx.activeProjectId) || proj : proj;
        const discovered = discoverFlowPacks(DATA_DIR, process.cwd());
        return {
          content: [{ type: "text", text: `Synced rev ${latestProj.rev}` }],
          structuredContent: {
            changed: true,
            rev: latestProj.rev,
            activeProject: latestProj,
            recentProjects: listProjectSummaries(),
            ingredients: loadIngredients(),
            workflows: discovered.workflows,
          },
        };
      }
      const musicChoice = args.musicPendingId && requestMusic.peekChoice(proj.id, args.musicPendingId);
      return {
        content: [{ type: "text", text: "Up to date." }],
        structuredContent: { changed: false, rev: proj.rev, ...(musicChoice ? {musicChoice} : {}) },
      };
    }

    if (name === "studio_bootstrap") {
      if (args.refreshRuntime === true) refreshRuntimeHealth();
      const payload = await buildBootstrapPayload(args.projectId || null);
      if(args.flowSetup===true || args.refreshRuntime===true)payload.flowSetup=await checkSetup(signal);
      return { content: [{ type: "text", text: "Craft Flow hydrated." }], structuredContent: payload };
    }

    if (name === "studio_scan_images") {
      const rawDir = typeof args.directory === "string" ? args.directory.trim() : "";
      const abs = path.resolve(expandHome(rawDir || process.cwd()));
      if (!fs.existsSync(abs)) return { isError: true, content: [{ type: "text", text: `路径不存在：${rawDir}` }] };
      let items = [];
      let resolvedDir = abs;
      if (fs.statSync(abs).isDirectory()) {
        items = scanImagesInDirectory(abs, { maxFiles: Math.min(80, Number(args.maxFiles) || 36) });
      } else if (isSupportedImage(abs)) {
        const st = fs.statSync(abs);
        resolvedDir = path.dirname(abs);
        items = [
          {
            path: abs,
            name: path.basename(abs),
            dir: resolvedDir,
            ext: path.extname(abs).toLowerCase(),
            mime: getMimeByPath(abs),
            sizeBytes: st.size,
            mtimeMs: st.mtimeMs,
            ...readImageDimensions(abs),
          },
        ];
      }
      const idx = mutateIndex((liveIdx) => {
        liveIdx.recentDirs = [resolvedDir, ...liveIdx.recentDirs.filter((d) => d !== resolvedDir)].slice(0, 8);
      });
      return {
        content: [{ type: "text", text: `Scanned ${items.length} images.` }],
        structuredContent: { directory: resolvedDir, items, quickDirs: discoverQuickDirs(idx) },
      };
    }

    if (name === "studio_load_asset") {
      const abs = path.resolve(expandHome(args.path));
      if (!abs || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        return { isError: true, content: [{ type: "text", text: `文件不存在：${args.path}` }] };
      }
      if (!isAllowedAssetPath(abs)) {
        return {
          isError: true,
          content: [{ type: "text", text: `安全拦截：拒绝读取工程与授权素材目录之外的文件（${path.basename(abs)}）。` }],
        };
      }
      const st = fs.statSync(abs);
      const ext = path.extname(abs).toLowerCase();
      const sizeLimit = ext === ".svg" ? MAX_SVG_DISK_BYTES : MAX_STDIO_RAW_ASSET_BYTES;
      if (args.audioChunk !== undefined && (st.size > sizeLimit || args.audioChunk !== 0)) {
        const part = readAudioPreviewChunk(abs, args.audioChunk, args.expectedSha);
        return {
          content: [{ type: "text", text: `Loaded audio chunk ${part.audioChunk}` }],
          structuredContent: part,
        };
      }
      if (st.size > sizeLimit) {
        const actualMb = st.size / 1024 / 1024;
        const limitMb = sizeLimit / 1024 / 1024;
        let actualLabel = `${actualMb.toFixed(1)} MB`;
        let limitLabel = `${limitMb.toFixed(1)} MB`;
        if (actualLabel === limitLabel) {
          actualLabel = `${actualMb.toFixed(2)} MB`;
          limitLabel = `${limitMb.toFixed(2)} MB`;
        }
        if (actualLabel === limitLabel) {
          actualLabel = `${st.size.toLocaleString("en-US")} B`;
          limitLabel = `${sizeLimit.toLocaleString("en-US")} B`;
        }
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `文件体积（${actualLabel}）超过 MCP Stdio 安全单帧限制（${limitLabel}），已拒绝内联载入以保护连接不断开：${path.basename(abs)}`,
            },
          ],
        };
      }
      const mime =
        ext === ".mp4" || ext === ".m4v"
          ? "video/mp4"
          : ext === ".mov"
          ? "video/quicktime"
          : ext === ".webm"
          ? "video/webm"
          : ext === ".mp3" || ext === ".mpeg"
          ? "audio/mpeg"
          : ext === ".wav"
          ? "audio/wav"
          : getMimeByPath(abs);
      const buf = fs.readFileSync(abs);
      const dims = readImageDimensions(abs);
      if (mime === "image/svg+xml") {
        let svgForWire = sanitizeSvg(buf.toString("utf8"));
        // Ensure project-owned SVGs > 7.5 MB OR carrying ANY legacy data-cf-asset-path without data-cf-asset-sha
        // (including mixed partially-tagged documents) pass through prepareProjectSvgForDisk so EVERY externalized
        // placeholder carries a cryptographic SHA-256 digest!
        const needsAssetShaBinding = hasUntaggedExternalizedSvgAssets(svgForWire);
        if (Buffer.byteLength(svgForWire, "utf8") > 7_500_000 || needsAssetShaBinding) {
          const realAbs = fs.realpathSync(abs);
          const realProjects = fs.existsSync(PROJECTS_DIR) ? fs.realpathSync(PROJECTS_DIR) : path.resolve(PROJECTS_DIR);
          if (realAbs.startsWith(realProjects + path.sep)) {
            const relFromProjects = realAbs.slice(realProjects.length + 1);
            const projFolderName = relFromProjects.split(path.sep)[0];
            if (projFolderName) {
              const ownerProjDir = path.join(PROJECTS_DIR, projFolderName);
              svgForWire = prepareProjectSvgForDisk(svgForWire, ownerProjDir);
            }
          }
        }
        const safeSvg = dehydrateLargeSvgAssets(svgForWire, 7_500_000);
        if (Buffer.byteLength(safeSvg, "utf8") > 8_500_000) {
          return {
            isError: true,
            content: [{ type: "text", text: `SVG 脱水后仍超过 MCP Stdio 安全单帧限制（>8.5 MB），无法直接加载：${path.basename(abs)}` }],
          };
        }
        return {
          content: [{ type: "text", text: `Loaded SVG ${path.basename(abs)}` }],
          structuredContent: { path: abs, name: path.basename(abs), mime, sizeBytes: st.size, width: dims.width, height: dims.height, svgText: safeSvg },
        };
      }
      const assetSha = crypto.createHash("sha256").update(buf).digest("hex");
      const cleanExpectedSha = typeof args.expectedSha === "string" ? args.expectedSha.trim().toLowerCase() : "";
      if (cleanExpectedSha && assetSha !== cleanExpectedSha) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `安全拦截：外置资源（${path.basename(abs)}）的 SHA-256 摘要与预期不符，已拒绝载入漂移缓存。`,
            },
          ],
        };
      }
      return {
        content: [{ type: "text", text: `Loaded asset ${path.basename(abs)}` }],
        structuredContent: {
          path: abs,
          name: path.basename(abs),
          mime,
          sizeBytes: st.size,
          width: dims.width,
          height: dims.height,
          sha256: assetSha,
          dataUrl: `data:${mime};base64,${buf.toString("base64")}`,
        },
      };
    }

    if (name === "studio_upload_image") {
      const decoded = decodeDataUrl(args.dataUrl, MAX_INLINE_UPLOAD_BYTES);
      if (!decoded) return { isError: true, content: [{ type: "text", text: "无效的图片数据" }] };
      if (decoded.tooLarge || decoded.buffer.length > MAX_INLINE_UPLOAD_BYTES) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "上传图片超过侧栏内联直传 6 MB 上限（受 MCP Stdio 10 MB 单帧缓冲限制）。大图请直接填写本地文件路径或通过目录扫描零拷贝载入。",
            },
          ],
        };
      }
      const verifiedSig = detectVerifiedImageSignature(decoded.buffer, decoded.mimeType);
      if (!verifiedSig) {
        return {
          isError: true,
          content: [{ type: "text", text: "上传内容不是有效的 PNG / JPEG / WebP / GIF / SVG 图片（文件魔数校验未通过）。" }],
        };
      }
      if (args.projectId) {
        const safePid = assertValidProjectId(args.projectId);
        if (!loadProject(safePid)) {
          return { isError: true, content: [{ type: "text", text: `找不到上传目标工程：${safePid}` }] };
        }
      }
      const ext = verifiedSig.ext;
      const targetFolder = args.projectId ? projectDir(args.projectId) : path.join(DATA_DIR, "uploads");
      ensureDir(targetFolder);
      if (ext === ".svg") {
        const cleanedSvg = sanitizeSvg(decoded.buffer.toString("utf8"));
        const svgSha = crypto.createHash("sha256").update(cleanedSvg, "utf8").digest("hex");
        const svgOutPath = path.join(
          targetFolder,
          `${sanitizeSlug(args.name || "upload", "upload")}_${svgSha.slice(0, 16)}_${Date.now().toString(36)}${ext}`
        );
        const svgInfo = inspectSvgDocument(cleanedSvg);
        fs.writeFileSync(svgOutPath, cleanedSvg, "utf8");
        return {
          content: [{ type: "text", text: `Uploaded ${path.basename(svgOutPath)}` }],
          structuredContent: {
            path: svgOutPath,
            name: path.basename(svgOutPath),
            mime: verifiedSig.mimeType,
            width: svgInfo.width || null,
            height: svgInfo.height || null,
            sizeBytes: Buffer.byteLength(cleanedSvg, "utf8"),
            sha256: svgSha,
          },
        };
      }
      const uploadSha = crypto.createHash("sha256").update(decoded.buffer).digest("hex");
      const outPath = path.join(
        targetFolder,
        `${sanitizeSlug(args.name || "upload", "upload")}_${uploadSha.slice(0, 16)}_${Date.now().toString(36)}${ext}`
      );
      fs.writeFileSync(outPath, decoded.buffer);
      const dims = readImageDimensions(outPath);
      if (!dims.width || !dims.height) {
        try {
          fs.unlinkSync(outPath);
        } catch {}
        return {
          isError: true,
          content: [{ type: "text", text: "上传图片头损坏或无法解析尺寸，已拒绝写入。" }],
        };
      }
      return {
        content: [{ type: "text", text: `Uploaded ${path.basename(outPath)}` }],
        structuredContent: {
          path: outPath,
          name: path.basename(outPath),
          mime: verifiedSig.mimeType,
          width: dims.width,
          height: dims.height,
          sizeBytes: decoded.buffer.length,
          sha256: uploadSha,
        },
      };
    }

    if (name === "studio_load_local_svg") {
      const abs = path.resolve(expandHome(args.svgPath));
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return { isError: true, content: [{ type: "text", text: `SVG 不存在：${args.svgPath}` }] };
      const origBytes = fs.readFileSync(abs);
      const origSha = crypto.createHash("sha256").update(origBytes).digest("hex");
      const normalizedRaw = sanitizeSvg(unwrapDefsUsesServer(origBytes.toString("utf8")));
      const m = inspectSvgDocument(normalizedRaw);
      const project = createEmptyProject({
        title: args.title || `SVG · ${path.basename(abs, ".svg")}`,
        mode: "svg",
        sourceImagePath: null,
        width: m.width || 1280,
        height: m.height || 720,
      });
      const pDir = projectDir(project.id);
      const prepared = prepareProjectSvgForDisk(normalizedRaw, pDir);
      const copied = path.join(pDir, "editable.svg");
      atomicWriteFileBuf(copied, Buffer.from(prepared, "utf8"));
      project.svgPath = copied;
      project.sourceImagePath = copied;
      project.externalSvgSyncedSha = origSha;
      project.internalSvgSyncedSha = crypto.createHash("sha256").update(prepared, "utf8").digest("hex");
      saveProject(project, true);
      return { content: [{ type: "text", text: `Opened SVG ${path.basename(abs)}` }], structuredContent: { project, recentProjects: listProjectSummaries() } };
    }

    if (name === "studio_save_project") {
      const incoming = args.project;
      if (!incoming || typeof incoming.id !== "string") return { isError: true, content: [{ type: "text", text: "无效工程对象" }] };
      const safeId = assertValidProjectId(incoming.id);
      ensureDir(PROJECTS_DIR);
      const releaseProjLock = await acquireLockAsync(PROJECTS_DIR, `proj-${safeId}`);
      const assertProjLockOwned = () => {
        if (!releaseProjLock.isStillHeld()) {
          const err = new Error(`工程「${safeId}」并发事务锁已失效，已中止提交以防覆盖并发保存。`);
          err.code = "PACK_LOCKED";
          throw err;
        }
      };
      try {
        const existing = loadProject(safeId, { strict: true });
        // NEVER resurrect a deleted or non-existent project! Creating new projects MUST go through studio_new_project.
        if (!existing) {
          return {
            isError: true,
            content: [{ type: "text", text: `工程「${safeId}」不存在或已被删除，已拒绝写回（不会复活已删工程）。` }],
            structuredContent: { ok: false, deleted: true, projectId: safeId },
          };
        }
        // Strict optimistic revision lock INSIDE cross-process project lock:
        // two concurrent saves from the same rev can NEVER both succeed!
        if (args.force !== true) {
          if (!Number.isInteger(incoming.rev) || incoming.rev !== existing.rev) {
            return {
              content: [
                {
                  type: "text",
                  text: `保存冲突：服务端工程版本 (rev ${existing.rev}) 与客户端快照 (rev ${incoming.rev ?? "缺失"}) 不一致，已保留服务端最新内容。`,
                },
              ],
              structuredContent: { ok: false, conflict: true, serverProject: existing, serverRev: existing.rev },
            };
          }
        }
        const pDir = projectDir(safeId);
        ensureDir(pDir);
        // Sanitize ALL client-supplied path fields & unconditionally strip client svgPath!
        const sanitizedProject = sanitizeIncomingProjectFromClient(incoming, existing);
        // Anchor rev to existing.rev so even force:true increments cleanly by +1 instead of accepting arbitrary jumps
        sanitizedProject.rev = existing.rev;

        const safeSvgTarget = path.join(pDir, "editable.svg");
        let svgTx = null;
        if (typeof args.svgText === "string" && args.svgText.trim()) {
          const finalSvgText = prepareProjectSvgForDisk(args.svgText, pDir);
          svgTx = beginZeroSpaceFileTx(safeSvgTarget, Buffer.from(finalSvgText, "utf8"), {
            preCommitCheck: assertProjLockOwned,
          });
          sanitizedProject.svgPath = safeSvgTarget;
        }
        // Atomic commit with zero-allocation rollback of editable.svg if project.json or index.json save fails (even under sustained ENOSPC!)
        let saved;
        try {
          saved = saveProject(sanitizedProject, false, { projectLock: releaseProjLock });
          if (svgTx) svgTx.commit();
        } catch (saveErr) {
          if (svgTx) {
            try {
              svgTx.rollback();
            } catch (rbErr) {
              saveErr.message = `${saveErr.message}（严重：回滚 editable.svg 亦失败：${rbErr?.message || rbErr}）`;
            }
          }
          throw saveErr;
        }
        return {
          content: [{ type: "text", text: "Project saved." }],
          structuredContent: { ok: true, rev: saved.rev, savedAt: saved.updatedAt, svgPath: saved.svgPath },
        };
      } finally {
        releaseProjLock();
      }
    }

    if (name === "studio_open_project") {
      const project = loadProject(args.projectId);
      if (!project) return { isError: true, content: [{ type: "text", text: "找不到工程" }] };
      // Pure switch updates active index WITHOUT incrementing project content rev!
      setActiveProjectId(project.id);
      return { content: [{ type: "text", text: `Switched to ${project.title}` }], structuredContent: { project, recentProjects: listProjectSummaries() } };
    }

    if (name === "studio_delete_project") {
      const safeId = assertValidProjectId(args.projectId);
      ensureDir(PROJECTS_DIR);
      const releaseDelLock = await acquireLockAsync(PROJECTS_DIR, `proj-${safeId}`);
      try {
        const idx = loadIndex({ strict: true });
        const targetDir = projectDir(safeId);
        const isRegistered = (idx.projectIds || []).includes(safeId);
        const hasProjectJson = fs.existsSync(path.join(targetDir, "project.json"));
        if (!isRegistered && !hasProjectJson) {
          return { isError: true, content: [{ type: "text", text: `找不到可删除的已登记工程：${safeId}` }] };
        }
        let stagedTrashDir = null;
        let realTarget = null;
        // Double-check lstat (NO symlinks!) + realpath direct-child boundary before staging aside!
        if (fs.existsSync(targetDir)) {
          const lst = fs.lstatSync(targetDir);
          if (lst.isSymbolicLink() || !lst.isDirectory()) {
            return { isError: true, content: [{ type: "text", text: "安全拦截：拒绝删除符号链接或非目录工程目标。" }] };
          }
          const realProjects = fs.realpathSync(PROJECTS_DIR);
          realTarget = fs.realpathSync(targetDir);
          if (path.dirname(realTarget) !== realProjects || realTarget === realProjects) {
            return { isError: true, content: [{ type: "text", text: "安全拦截：工程目录边界校验失败。" }] };
          }
          stagedTrashDir = path.join(
            realProjects,
            `.del-${safeId}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`
          );
          fs.renameSync(realTarget, stagedTrashDir);
        }
        let nextIdx;
        try {
          nextIdx = mutateIndex((liveIdx) => {
            liveIdx.projectIds = liveIdx.projectIds.filter((id) => id !== safeId);
            if (liveIdx.activeProjectId === safeId) liveIdx.activeProjectId = liveIdx.projectIds[0] || null;
          });
        } catch (idxErr) {
          if (stagedTrashDir && realTarget && !fs.existsSync(realTarget) && fs.existsSync(stagedTrashDir)) {
            try {
              fs.renameSync(stagedTrashDir, realTarget);
            } catch {}
          }
          throw idxErr;
        }
        if (stagedTrashDir && fs.existsSync(stagedTrashDir)) {
          try {
            fs.rmSync(stagedTrashDir, { recursive: true, force: true });
          } catch {}
        }
        return { content: [{ type: "text", text: `Deleted project ${safeId}` }], structuredContent: await buildBootstrapPayload(nextIdx.activeProjectId) };
      } finally {
        releaseDelLock();
      }
    }

    if (name === "studio_save_config") {
      ensureDir(DATA_DIR);
      const releaseCfgLock = await acquireLockAsync(DATA_DIR, "api-config");
      const assertCfgLockOwned = () => {
        if (!releaseCfgLock.isStillHeld()) {
          const err = new Error("API 配置锁已失效，已中止保存以防并发覆盖密钥或网关设置。");
          err.code = "PACK_LOCKED";
          throw err;
        }
      };
      try {
        // Fail-closed: read config.json directly (ONLY ENOENT means fresh {}); NEVER silently overwrite on EIO/EACCES/corrupt JSON!
        let existing = {};
        try {
          const rawCfg = fs.readFileSync(CONFIG_FILE, "utf8");
          const parsed = JSON.parse(rawCfg);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("配置文件内容不是有效的 JSON 对象");
          }
          existing = parsed;
        } catch (readErr) {
          if (readErr?.code !== "ENOENT") {
            throw new Error(
              `读取现有 API 配置文件失败（${readErr?.message || readErr}），已拒绝覆写以防止原网关配置丢失或凭据目标被静默更改。`
            );
          }
        }
        // Check effective active config across Settings / process.env / .env BEFORE mutating
        const prevResolved = resolveGeminiConfig(CONFIG_FILE);
        if (prevResolved.configReadError) {
          throw new Error(prevResolved.baseUrlWarning || "读取本机配置文件失败，已拒绝保存以防凭据目标错配。");
        }
        const currentConfigRev = Number.isInteger(existing.configRev) ? existing.configRev : 0;
        if (Number.isInteger(args.expectedConfigRev) && args.expectedConfigRev !== currentConfigRev) {
          throw new Error(
            `API 设置版本冲突（预期版本 ${args.expectedConfigRev}，最新为 ${currentConfigRev}），已有其他窗口更新了设置，请重新打开设置确认目标网关后再保存。`
          );
        }
        const updatingKeys =
          !args.clearKey &&
          ((typeof args.apiKey === "string" && args.apiKey.trim().length > 0) ||
            (typeof args.veoApiKey === "string" && args.veoApiKey.trim().length > 0));
        // Treat unconfirmed blank baseUrl:"" IDENTICALLY to baseUrl===undefined so it NEVER bypasses expectedBaseUrl or gateway pinning!
        const hasExplicitNewBase = typeof args.baseUrl === "string" && args.baseUrl.trim().length > 0;
        const isExplicitGoogleReset =
          typeof args.baseUrl === "string" && !args.baseUrl.trim() && args.confirmResetBaseUrlToDefault === true;
        const changingBaseUrl = hasExplicitNewBase || isExplicitGoogleReset;

        if (
          updatingKeys &&
          !changingBaseUrl &&
          typeof args.expectedBaseUrl === "string" &&
          args.expectedBaseUrl.trim() !== (prevResolved.baseUrlInvalid ? "" : prevResolved.baseUrl)
        ) {
          throw new Error(
            `API 目标网关已变更（窗口预期 ${args.expectedBaseUrl || "阻断状态"}，当前为 ${prevResolved.baseUrl || "阻断状态"}），已拒绝提交密钥以防发往错误网关。`
          );
        }

        if (args.clearKey) {
          delete existing.apiKey;
          delete existing.veoApiKey;
        } else {
          if (typeof args.apiKey === "string" && args.apiKey.trim()) existing.apiKey = args.apiKey.trim();
          if (typeof args.veoApiKey === "string" && args.veoApiKey.trim()) existing.veoApiKey = args.veoApiKey.trim();
        }
        // Always prune discontinued OpenAI Sora key on any config save
        delete existing.openaiApiKey;

        // Pin inherited custom env/.env gateway directly into config.json when saving a new Key without changing baseUrl
        // (including unconfirmed blank baseUrl:""), so later .env disappearance or EIO can NEVER silently reroute the saved Key!
        if (
          updatingKeys &&
          !changingBaseUrl &&
          !existing.baseUrl &&
          existing.useDefaultBaseUrl !== true &&
          prevResolved.rawInheritedBaseUrl
        ) {
          existing.baseUrl = prevResolved.rawInheritedBaseUrl;
        }

        if (hasExplicitNewBase) {
          existing.baseUrl = validateApiBaseUrl(args.baseUrl.trim());
          delete existing.useDefaultBaseUrl;
        } else if (isExplicitGoogleReset) {
          // Explicit user confirmation to switch to official Google endpoint (overrides even inherited env / .env gateways!)
          delete existing.baseUrl;
          existing.useDefaultBaseUrl = true;
        }
        if (typeof args.model === "string") {
          if (args.model.trim()) existing.model = args.model.trim();
          else delete existing.model;
        }
        if (typeof args.omniVideoModel === "string") {
          if (args.omniVideoModel.trim()) existing.omniVideoModel = args.omniVideoModel.trim();
          else delete existing.omniVideoModel;
        }
        if (typeof args.veoModel === "string") {
          if (args.veoModel.trim()) existing.veoModel = args.veoModel.trim();
          else delete existing.veoModel;
        }
        if (typeof args.authMode === "string") {
          const m = args.authMode.trim().toLowerCase();
          if (["auto", "api_key", "vertex_adc"].includes(m)) {
            if (m === "auto") delete existing.authMode;
            else existing.authMode = m;
          }
        }
        if (typeof args.vertexProject === "string") {
          const vp = validateVertexProjectId(args.vertexProject);
          if (vp) existing.vertexProject = vp;
          else delete existing.vertexProject;
        }
        if (typeof args.vertexLocation === "string") {
          const rawLoc = args.vertexLocation.trim();
          if (rawLoc) existing.vertexLocation = normalizeVertexLocation(rawLoc);
          else delete existing.vertexLocation;
        }
        if (typeof args.uiLocale === "string") {
          const loc = args.uiLocale.trim().toLowerCase();
          if (loc === "en" || loc === "zh") existing.uiLocale = loc;
          else if (loc === "auto" || loc === "") delete existing.uiLocale;
        }
        existing.configRev = currentConfigRev + 1;
        assertCfgLockOwned();
        atomicWriteJson(CONFIG_FILE, existing, 0o600, { preCommitCheck: assertCfgLockOwned });
        clearVertexTokenCache();
        return { content: [{ type: "text", text: "API settings updated." }], structuredContent: { apiStatus: getPublicApiStatus(CONFIG_FILE) } };
      } finally {
        releaseCfgLock();
      }
    }

    if (name === "flow_browser_task") {
      const result = flowBrowser.report(args);
      return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
    }
    if (name === "studio_google_flow") {
      let projectId = args.projectId;
      // A background import belongs to the original project, independent of
      // the lifetime of the UI request that handed over the receipt.
      const signal=args.action==="macBackground" ? null : extra?.signal;
      const ensureDownloadProject = mode => {
        if (projectId) return;
        const fresh = createEmptyProject({title:"Google Flow", mode});
        saveProject(fresh, true);
        projectId = fresh.id;
      };
      const saveImage = async (buffer, downloaded = false) => {
        const type = detectVerifiedImageSignature(buffer);
        if (!type || buffer.length > MAX_INLINE_UPLOAD_BYTES || !completeFlowImage(buffer, type.ext)) {
          throw new Error("请确认图片下载完整，支持 6 MB 以内的 PNG、JPEG 或 WebP。");
        }
        if (downloaded) ensureDownloadProject("extract");
        const added = await performAddLayer({
          projectId, name: "Google Flow", signal,
          dataUrl: "data:" + type.mimeType + ";base64," + buffer.toString("base64"),
        });
        return { ...added, recentProjects: listProjectSummaries() };
      };
      const saveClip = (source, clip) => {
        const project = resolveOrCreateProject(projectId, "video", "Google Flow");
        clip.path = path.join(projectDir(project.id), clip.id + ".mp4");
        fs.copyFileSync(source, clip.path, fs.constants.COPYFILE_EXCL);
        const updated = commitProject(project.id, latest => {
          // Reopen a new, video-only project on its clip, without changing the
          // workspace of an existing image or SVG project.
          if (latest.mode === "extract" && !latest.layers?.length && !latest.sourceImagePath && !latest.svgPath) {
            latest.mode = "video";
          }
          latest.videoClips = [...(latest.videoClips || []), clip].slice(-20);
          latest.timeline ||= {};
          latest.timeline.clips = [...(latest.timeline.clips || []),
            { id: clip.id, label: clip.title, path: clip.path, durationSec: clip.durationSec }];
        });
        return { project: updated, clip, recentProjects: listProjectSummaries() };
      };
      let result;
      if (args.action === "open") {
        result = await openGoogleFlow();
      } else if (args.action === "image") {
        result = await saveImage(decodeDataUrl(args.dataUrl, MAX_INLINE_UPLOAD_BYTES)?.buffer);
      } else if (args.action === "upload" || args.action === "cancel") {
        result = await importFlowVideo(args, signal, saveClip);
      } else {
        if (["generate", "latest", "macImport", "macCollect", "browserConfirm", "browserReceive"].includes(args.action)) {
          if (projectId && !loadProject(projectId)) throw new Error("请重新选择本地工程。");
          if (args.mode === "video" && !canImportFlowVideo()) {
            if(windowsFlow)throw new Error("Windows 视频组件不可用。请检查系统媒体功能，或安装 FFmpeg 与 FFprobe。未提交任务。");
            throw new Error("请先安装 FFmpeg 和 FFprobe 以导入视频。未提交任务。");
          }
        }
        const save = async (source, mode) => {
            signal?.throwIfAborted();
            if (mode === "video") {
              ensureDownloadProject("video");
              const saved=await commitFlowMp4(source, signal, saveClip);
              tasks.record(saved.project.id,"video","saved");
              return saved;
            }
            if (fs.statSync(source).size > MAX_INLINE_UPLOAD_BYTES) throw new Error("图片超过 6 MB。");
            const saved=await saveImage(fs.readFileSync(source), true);
            tasks.record(saved.project.id,"image","saved");
            return saved;
        };
        const options = { signal, save, progress: (progress, total, message) => onProgress({progress, total, message}) };
        if (args.action==="macBackground") {
          extra?.signal?.throwIfAborted();
          const {linkId,mode,expires}=args;
          if(!projectId || !loadProject(projectId))throw new Error("请在原工程继续检查。");
          const page=await desktopFlow.request({action:"status",projectId});
          extra?.signal?.throwIfAborted();
          if(!page.canTrack || page.recovery?.otherProject!==false || page.recovery.uncertain ||
             page.linkId!==linkId || page.expires!==expires || page.recovery.mode!==mode)
            throw new Error("无法将这次检查转到后台，请在原工程核对。");
          const startedMedia = trackOriginal(mediaMonitor,desktopFlow,{projectId,linkId,mode,expires},async(file,kind)=>{
            assertStudioStorageReady(projectId);
            if(!loadProject(projectId))throw new Error("原工程不存在。");
            return save(file,kind);
          });
          if (startedMedia) activeMediaTarget = { projectId, id: linkId };
          result={running:startedMedia};
        }
        else if (String(args.action).startsWith("browser")) result = await flowBrowser.app(args, save);
        else if (desktopFolders && folderActions.includes(args.action))
          result = {downloads:await desktopFolders.change(args.action,signal)};
        else if (bridgeFlow || String(args.action).startsWith("mac") || String(args.linkId).startsWith("mac-") ||
                 (args.action === "status" && desktopFlow.active())) {
          const resumed=args.action==="status" && await mediaMonitor.take(projectId);
          result = await desktopFlow.request(args, options);
          if (projectId && (result.tracking || result.canTrack)) {
            result.canBackground=true;
            if(resumed)result.resumed=true;
          }
        }
        else {
          result = await flowStudio.request(args, options);
          if (args.action === "status" || args.action === "disconnect") {
            if (browserBackendStore) {
              const backends = await desktopDriver.statuses(signal);
              const backend = desktopDriver.getBackend();
              result.backend = backend;
              result.backends = backends;
              result.mac = backends[backend] || "unavailable";
            } else {
              result.mac = await desktopFlow.support(signal);
            }
          }
        }
        if(desktopFolders && result && !String(args.action).startsWith("browser")){
          result={...result,desktop:windowsFlow?"windows":linuxFlow?"linux":"mac"};
          if(args.action==="status" || result.connected)result.downloads=desktopFolders.label();
        }
      }
      return { content: [{ type: "text", text: "Google Flow" }], structuredContent: result };
    }

    if (name === "studio_google_account") {
      const result = await googleAccount(args.action, signal);
      return {
        content: [{ type: "text", text: "Craft Flow account: " + result.state }],
        structuredContent: result,
      };
    }

    if (name === "studio_vertex_login") {
      await runInteractiveVertexAdcLogin({ signal });
      return {
        content: [{ type: "text", text: "Google OAuth (Vertex AI ADC) login completed." }],
        structuredContent: { apiStatus: getPublicApiStatus(CONFIG_FILE) },
      };
    }

    return { isError: true, content: [{ type: "text", text: `Unknown tool: ${name}` }] };
  } catch (err) {
    const errCode = typeof err?.code === "string" && err.code.trim() ? err.code.trim() : null;
    const baseMsg = err?.message || String(err);
    const text = errCode && !baseMsg.includes(errCode) ? `[${errCode}] ${baseMsg}` : baseMsg;
    return {
      isError: true,
      content: [{ type: "text", text }],
      ...(errCode ? { structuredContent: { errorCode: errCode,
        ...(err instanceof OriginalDownloadError ? {downloadIssue:err.reason} : {}) } } : {}),
    };
  } finally {
    if (!isUpdate) activeCalls--;
    activeCallPromises.delete(callDone);
    finishCall();
  }
});

async function main() {
  ensureDir(DATA_DIR);
  const transport = new StdioServerTransport();
  await server.connect(transport);

  const gracefulShutdown = async (sig) => {
    if (shuttingDown) return;
    shuttingDown = true;
    shutdownAbortController.abort(new DOMException(`Server shutting down (${sig})`, "AbortError"));
    const forceTimer = setTimeout(() => process.exit(0), 2000);
    const tasksToDrain = [...activeCallPromises];
    if (activeMediaTarget) {
      tasksToDrain.push(mediaMonitor.take(activeMediaTarget.projectId, activeMediaTarget.id).catch(() => {}));
      activeMediaTarget = null;
    }
    if (activeMusicTarget) {
      tasksToDrain.push(musicMonitor.take(activeMusicTarget.projectId, activeMusicTarget.id).catch(() => {}));
      activeMusicTarget = null;
    }
    // Closing the MCP transport aborts its request handlers and drops any
    // pending reply. Let them finish their cancellation or local work and
    // give the SDK a turn to serialize the final responses before closing.
    await Promise.allSettled(tasksToDrain);
    await new Promise(resolve => setImmediate(resolve));
    await server.close().catch(() => {});
    // One-shot MCP clients close stdin while the (large) UI response is still
    // buffered. Wait for all queued bytes before exiting, within the same cap.
    if (process.stdout.writableLength > 0) {
      await new Promise(resolve => process.stdout.write("", resolve));
    }
    clearTimeout(forceTimer);
    process.exit(0);
  };
  process.on("SIGINT", () => { void gracefulShutdown("SIGINT"); });
  process.on("SIGTERM", () => { void gracefulShutdown("SIGTERM"); });
  process.stdin.once("end", () => { void gracefulShutdown("stdin EOF"); });
}

main().catch((err) => {
  console.error("[craft-flow] fatal error:", err);
  process.exit(1);
});
