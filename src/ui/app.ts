import { setupStatus, taskModal, type TaskList, type Setup } from "./flow-tasks";
import { pendingMusicPoll, showFlowMusic } from "./modules/audio-panel";
import { flagshipId } from "./modules/flagship-flows";
import { App, applyDocumentTheme, applyHostStyleVariables } from "@modelcontextprotocol/ext-apps";
import { diagnosticText } from "./diagnostics";
import { flowStudioPanel } from "./flow-studio";
import { updatePanel } from "./plugin-update";
import {
  applySettingsModalScroll,
  bindSettingsHeaderControls,
  openSettingsModalState,
  renderSettingsHeaderControls,
  type SettingsModalSection,
} from "./settings-header";
import { assembleAudioPreview, MAX_AUDIO_PREVIEW_BYTES } from "../audio-preview.mjs";
import { accountControls, googleIcon } from "./google-account";
import { bindGoogleFlow, flowAction, flowHeader, importFlowFile } from "./google-flow";
import {
  renderSpecializedModule,
  bindSpecializedModule,
  stopModuleAnimations,
  type PanelHost,
} from "./modules/studio-panels";
import {
  initLocale,
  setHostLocale,
  setUserLocalePref,
  getLang,
  isEn,
  t,
  pickModLabel,
  pickModTitle,
  pickModEngine,
  pickModSummary,
  pickModUseCase,
  pickModBadge,
  pickPackTitle,
} from "./i18n";

// ============================================================================
// Types (1:1 with src/server.mjs)
// ============================================================================

interface ContentBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface LayerItem {
  id: string;
  name: string;
  path: string;
  isBackground: boolean;
  width: number;
  height: number;
  contentBox: ContentBox;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  feather: number;
  brightness: number;
  contrast: number;
  saturation: number;
  blur: number;
  flipX: boolean;
  flipY: boolean;
  visible: boolean;
  locked: boolean;
  version: number;
  history: string[];
}

interface Project {
  id: string;
  title: string;
  mode: string;
  createdAt: string;
  updatedAt: string;
  sourceImagePath: string | null;
  canvasWidth: number;
  canvasHeight: number;
  canvasBg: string;
  layers: LayerItem[];
  selectedLayerId: string | null;
  explodeMode: boolean;
  explodeDepth: number;
  svgPath: string | null;
  svgPreviewPath: string | null;
  svgPrompt: string;
  svgAspectRatio: string;
  polishedPath: string | null;
  latestPreviewPath?: string | null;
  latestExports: { kind: string; path: string; createdAt: string }[];
  promptNote: string;
  stickers?: { id: string; name: string; path: string; width: number; height: number }[];
  stickerSheetPath?: string | null;
  formFillPath?: string | null;
  brushResultPath?: string | null;
  blueprint?: any;
  parallaxVideos?: any[];
  videoClips?: any[];
  audioTracks?: any[];
  workflowRuns?: any[];
  timeline?: any;
}

interface ProjectSummary {
  id: string;
  title: string;
  mode: string;
  layerCount: number;
  hasSvg: boolean;
  clipCount?: number;
  audioCount?: number;
  canvasWidth: number;
  canvasHeight: number;
  thumbPath: string | null;
  updatedAt: string;
}

interface StudioModule {
  id: string;
  group?: "core" | "nb3" | "film" | "ext";
  label: string;
  enShortLabel?: string;
  enLabel?: string;
  zhLabel: string;
  status: "active" | "planned";
  phase?: string;
  engine: string;
  enEngine?: string;
  summary: string;
  enSummary?: string;
  useCase?: string;
  enUseCase?: string;
  badge: string;
  enBadge?: string;
}

interface VertexAuthStatus {
  ready: boolean;
  hasAdcFile: boolean;
  hasUsableCredential: boolean;
  credentialType: string;
  accountHint: string;
  projectId: string;
  location: string;
  gcloudAvailable: boolean;
  warning: string;
}

interface ApiStatus {
  configured: boolean;
  authMode?: "auto" | "api_key" | "vertex_adc";
  effectiveAuthMode?: "api_key" | "vertex_adc";
  hasApiKey?: boolean;
  source: string;
  uiLocale?: "auto" | "en" | "zh";
  model: string;
  omniVideoModel?: string;
  baseUrl: string;
  veoModel?: string;
  hasCustomVeoKey?: boolean;
  hasOpenAiKey?: boolean;
  vertex?: VertexAuthStatus;
}

interface QuickDir {
  label: string;
  path: string;
}

interface LocalImage {
  path: string;
  name: string;
  dir: string;
  ext: string;
  mime: string;
  sizeBytes: number;
  mtimeMs: number;
  width: number | null;
  height: number | null;
}

interface SvgTreeNode {
  cfId: string;
  tag: string;
  label: string;
  isGroup: boolean;
  isText: boolean;
  isImage: boolean;
  visible: boolean;
  locked: boolean;
  children: SvgTreeNode[];
}

interface SvgNodeTransform {
  tx: number;
  ty: number;
  scale: number;
  rotate: number;
}

type CompareMode = "layers" | "polished" | "split";

interface MockBridge {
  sendMessage?: (params: any) => Promise<{isError?:boolean}>;
  callServerTool: (name: string, args?: Record<string, unknown>) => Promise<any>;
  capabilities?: { message?: boolean; updateModelContext?: boolean };
  theme?: "dark" | "light";
}

// ============================================================================
// App & Global State
// ============================================================================

const mockBridge: MockBridge | null = (window as any).__CRAFT_FLOW_MOCK__ || null;
const appInfo = { name: "Craft Flow", version: "0.7.0" };
const mcpApp = mockBridge ? null : new App(appInfo, {});
const updates = updatePanel(appInfo.version, esc,
  args => callTool("studio_plugin_update", args, {timeoutMs: 160_000}),
  async () => {
    if (state.busy || state.conflictServerProject) return false;
    const settings = document.getElementById("cf-update")?.closest(".cf-modal");
    if (!settings || settings.querySelector("input:checked, input[data-edited], select[data-edited]")) return false;
    return flushPendingSave();
  });

const state = {
  ready: false,
  canMessage: false,
  canUpdateContext: false,
  activeModule: "extract" as string,
  project: null as Project | null,
  recentProjects: [] as ProjectSummary[],
  modules: [] as StudioModule[],
  workflows: [] as any[],
  workflowRoots: {} as Record<string, string | null>,
  plaza: null as any,
  flowsTab: "installed" as "installed" | "plaza",
  plazaCategory: "all",
  plazaSearch: "",
  plazaImportInput: "",
  selectedWorkflowId: null as string | null,
  workflowInputs: {} as Record<string, Record<string, any>>,
  showCreateWorkflow: false,
  newWfId: "",
  newWfName: "",
  newWfBadge: "FLOW",
  newWfRuntime: "declarative",
  newWfDesc: "",
  ingredients: [] as any[],
  ttsVoices: [] as any[],
  apiStatus: {
    configured: false,
    authMode: "auto",
    effectiveAuthMode: "api_key",
    hasApiKey: false,
    source: "unconfigured",
    model: "gemini-nano-banana-3",
    omniVideoModel: "gemini-omni-1.2-flash",
    baseUrl: "https://generativelanguage.googleapis.com",
    veoModel: "",
    veoConfigured: false,
    hasCustomVeoKey: false,
    vertex: {
      ready: false,
      hasAdcFile: false,
      hasUsableCredential: false,
      credentialType: "",
      accountHint: "",
      projectId: "",
      location: "global",
      gcloudAvailable: false,
      warning: "",
    },
  } as ApiStatus & { veoConfigured?: boolean },
  runtimeHealth: null as any,
  flowSetup: undefined as Setup | undefined,
  dirty: false,
  saveError: false,
  saveErrorMsg: "",
  conflictServerProject: null as Project | null,
  inflightCount: 0,
  quickDirs: [] as QuickDir[],
  quickImages: [] as LocalImage[],
  scanDirInput: "",
  exportsDir: "",

  // Asset caches (path -> dataUrl or svgText)
  imageCache: new Map<string, string>(),
  loadingAssets: new Set<string>(),
  failedAssets: new Set<string>(),
  assetErrors: new Map<string, string>(),

  // Staged intake state
  stagedImagePath: null as string | null,
  stagedImageName: null as string | null,
  intakePrompt: "",
  flowOutput: "image" as "image" | "video",
  flowDrafts: { image: "", video: "" },
  localPickerOpen: false,
  extractLayerCount: 4,
  extractImageSize: "1K" as "1K" | "2K",
  extractAspectRatio: "auto",

  // View & interaction state
  zoom: 1,
  fitMode: true,
  panX: 0,
  panY: 0,
  orbitX: 12,
  orbitY: -34,
  compareMode: "layers" as CompareMode,
  splitRatio: 0.5,
  projectMenuOpen: false,
  leftDrawerOpen: false,
  rightDrawerOpen: false,
  renamingLayerId: null as string | null,

  // Mask inpaint state
  maskMode: false,
  maskBrushSize: 36,
  maskPrompt: "",
  maskDirty: false,

  // Layer AI edit, Outpaint & Crop state
  layerEditPrompt: "",
  polishPrompt: "",
  showOutpaintPanel: false,
  outpaintAr: "16:9",
  outpaintDir: "all" as "all" | "left" | "right" | "top" | "bottom",
  showCropPanel: false,
  cropRatio: "tight" as "tight" | "1:1" | "16:9" | "4:3" | "9:16",

  // SVG Editor state
  svgText: "" as string,
  svgDocEl: null as SVGSVGElement | null,
  svgDocProjectId: null as string | null,
  svgDocRev: null as number | null,
  svgTree: [] as SvgTreeNode[],
  svgSelectedId: null as string | null,
  svgCollapsed: new Set<string>(),
  svgLocked: new Set<string>(),
  svgExplode: false,
  svgExplodeDepth: 48,
  svgPromptInput: "",
  svgUseSourceImage: false,
  svgAspectRatio: "16:9",
  svgImageSize: "2K" as "1K" | "2K",
  svgImgPrompt: "",
  inlineTextEditId: null as string | null,

  // Specialized modules UI state
  ingDraftName: "",
  ingDraftRole: "character",
  ingDraftPath: "",
  parallaxMotion: "orbit",
  parallaxDuration: 4,
  parallaxFps: 30,
  parallaxIntensity: 1.0,
  parallaxShowVideo: false,
  collageQueue: [] as string[],
  collageAutoCutout: true,
  collageRunPolish: true,
  stickerStyle: "diecut-white",
  stickerCount: 4,
  stickerPrompt: "",
  brushColor: "#e85432",
  brushSize: 18,
  brushStrength: "balanced",
  brushEraser: false,
  brushPrompt: "",
  brushSnapshotDataUrl: null as string | null,
  brushBaseTemp: null as string | null,
  ffText: "FLOW",
  ffMaterial: "glossy ripe red tomatoes with water droplets",
  ffBgMode: "studio-dark",
  ffAspectRatio: "16:9",
  bpSelectedId: null as string | null,
  bpShowOrig: false,
  bpPrompt: "",
  vidProvider: "flow",
  vidOperation: "generate",
  vidResolution: "720p",
  vidAspectRatio: "16:9",
  vidDuration: 5,
  vidMotion: "orbit",
  vidUseIngredients: true,
  vidSourceClipId: "",
  vidSourceVideoPath: "",
  vidPrompt: "",
  vidStartPath: "",
  vidEndPath: "",
  tlCapStyle: "pill",
  tlCapPos: "bottom",
  audioTab: "music" as "music" | "tts",
  audMusicPrompt: "",
  audMood: "cinematic warm editorial",
  audBpm: 96,
  audTtsText: "",
  audVoice: "Kore",

  // Progress HUD
  busy: null as { title: string; subtitle: string; startedAt: number; label?: string } | null,

  // Modal state
  modal: null as
    | null
    | { kind: "settings"; section?: "api" }
    | { kind: "account" }
    | { kind: "flowStudio" }
    | { kind: "flowTasks"; data?:TaskList; failed?:boolean; opening?:boolean }
    | { kind: "export" }
    | { kind: "roadmap"; moduleId: string }
    | { kind: "intake" }
    | { kind: "flow_source"; data: any }
    | { kind: "confirm"; title: string; message: string; confirmLabel: string; onConfirm: () => Promise<void> | void },
  exportDirInput: "",
  exportFilenameInput: "",
};

let saveTimer: number | null = null;
let saveInFlightPromise: Promise<boolean> | null = null;
let editSeq = 0;
let savedSeq = 0;
let dirtySvgSeq = 0;
let editProjectId: string | null = null;
let isPointerEditing = false;
let deferredSvgLoad: {
  svgText: string;
  ownerId: string | null;
  targetRev: number | null;
  expectedSeq?: number;
} | null = null;
let svgHydrationGen = 0;
let pendingSvgHydrationPromise: Promise<void> | null = null;
const inflightAssetLoads = new Map<string, Promise<string | null>>();
let hudTimer: number | null = null;
let revPollTimer: number | null = null;
let hydrateSeq = 0;
let activeAbortController: AbortController | null = null;
let renderAbortController: AbortController | null = null;
let hasReceivedInitialToolInput = false;
let maskCanvasRef: HTMLCanvasElement | null = null;
let maskStrokeLayerId: string | null = null;

function isTypingInField(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

function safeAsyncRender() {
  // Never wipe an open settings/export/search input or active pointer drag while the user is interacting!
  if (isPointerEditing) return;
  const el = document.activeElement as HTMLElement | null;
  if (el && (el.closest("#modal-root") || el.id === "inp-plaza-search" || el.id === "inp-plaza-import")) {
    return;
  }
  render();
}

// ============================================================================
// Server Bridge Helpers
// ============================================================================

const NON_FLUSH_TOOLS = new Set([
  "studio_flow_tasks",
  "studio_plugin_update",
  "studio_google_account",
  "studio_save_project",
  "studio_check_rev",
  "studio_load_asset",
  "studio_bootstrap",
  "studio_scan_images",
  "studio_create_project",
  "studio_open_project",
  "studio_delete_project",
  "studio_save_config",
  "studio_manage_flow_packs",
  "studio_refresh_workflows",
]);

// Hard pre-flight byte budget safely below @modelcontextprotocol/sdk StdioServerTransport's 10 MiB ReadBuffer ceiling
const MAX_MCP_STDIO_JSON_BYTES = 8_800_000;
const SVG_EXTERNAL_ASSET_PLACEHOLDER =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

async function callTool<T = any>(
  name: string,
  args: Record<string, unknown> = {},
  opts?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<T> {
  // Flush any pending unsaved UI edits BEFORE invoking mutating server tools so server sees latest transforms!
  const flowImport = (name === "studio_google_flow" && (args.action === "macImport" || args.action === "macCollect")) ||
    (name === "studio_flow_music" && args.projectId != null);
  const flowLaunch = (name === "studio_flow_music" && ["open", "cancel", "inspect", "forget"].includes(String(args.action))) ||
    name === "studio_google_flow" && !flowImport && (String(args.action).startsWith("mac") ||
    ["open", "cancel", "status", "disconnect", "quote", "browserStatus", "browserStop"].includes(String(args.action)));
  if (!flowLaunch && !NON_FLUSH_TOOLS.has(name) && state.project && (editSeq > savedSeq || saveTimer || state.conflictServerProject)) {
    const flushed = await flushPendingSave();
    if (!flushed) {
      throw new Error(t("当前工程有未保存修改或版本冲突，请先在顶栏处理冲突/重试保存后再继续操作。", "This project has unsaved changes or a revision conflict. Resolve or retry saving in the top bar first."));
    }
  }
  if (flowImport && state.project?.id !== args.projectId)
    throw new Error(t("请切回原工程后再取回作品。", "Return to the original project to import this result."));
  const estimatedFrameBytes = new TextEncoder().encode(
    JSON.stringify({ jsonrpc: "2.0", id: 0, method: "tools/call", params: { name, arguments: args } })
  ).length;
  if (estimatedFrameBytes > MAX_MCP_STDIO_JSON_BYTES) {
    throw new Error(
      t(
        `请求体积过大（${(estimatedFrameBytes / 1024 / 1024).toFixed(1)} MB），超过 MCP Stdio 安全单帧上限（8.4 MB），已在发送前拦截以保护连接不断开。请压缩图片或使用本机路径载入。`,
        `Payload too large (${(estimatedFrameBytes / 1024 / 1024).toFixed(1)} MB) — exceeds the 8.4 MB MCP Stdio frame limit. Compress the image or load via local file path.`
      )
    );
  }
  if (mockBridge) {
    const res = await mockBridge.callServerTool(name, args);
    if (res?.isError) {
      const err: any = new Error(res.content?.[0]?.text || "Mock tool error");
      err.structuredContent = res?.structuredContent ?? null;
      throw err;
    }
    return (res?.structuredContent ?? res) as T;
  }
  if (!mcpApp) throw new Error("MCP App not initialized");
  const isLongOp = !name.startsWith("studio_load") && name !== "studio_check_rev" && name !== "studio_save_project";
  const reqOpts: any = {
    timeout: opts?.timeoutMs ?? (isLongOp ? 600_000 : 60_000),
    resetTimeoutOnProgress: true,
    onprogress: (p: any) => {
      if (state.busy && p?.message) {
        state.busy.subtitle = String(p.message);
        const subEl = document.getElementById("cf-hud-sub");
        if (subEl) subEl.textContent = String(p.message);
      }
    },
  };
  const sig = opts?.signal ?? (isLongOp && !flowLaunch && name !== "studio_google_account" && name !== "studio_plugin_update" ? activeAbortController?.signal : undefined);
  if (sig) reqOpts.signal = sig;

  const res: any = await mcpApp.callServerTool({ name, arguments: args }, reqOpts);
  if (res?.isError) {
    const errText =
      res?.content?.find((c: any) => c.type === "text")?.text || t("服务器执行失败", "Server execution failed");
    const err: any = new Error(errText);
    err.structuredContent = res?.structuredContent ?? null;
    throw err;
  }
  return (res?.structuredContent ?? {}) as T;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256FallbackHex(bytes: Uint8Array): string {
  const len = bytes.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const paddedLen = ((len + 9 + 63) >> 6) << 6;
  const msg = new Uint8Array(paddedLen);
  msg.set(bytes);
  msg[len] = 0x80;
  const dv = new DataView(msg.buffer);
  dv.setUint32(paddedLen - 8, bitLenHi, false);
  dv.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, "0")).join("");
}

async function computeBytesSha256(bytes: Uint8Array): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest === "function") {
    try {
      const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } catch {
      // Fall through to deterministic pure-JS SHA-256 (e.g. opaque/non-secure iframe context)
    }
  }
  return sha256FallbackHex(bytes);
}

async function computeDataUrlSha256(dataUrl: string): Promise<string | null> {
  const m = String(dataUrl || "").match(/^data:[^;]+;base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) return null;
  try {
    const b64 = m[1].replace(/\s+/g, "");
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return await computeBytesSha256(bytes);
  } catch {
    return null;
  }
}

let assetCacheGen = 0;

// Large previews are blob URLs, not persistent project data. Keep at most two
// for side-by-side listening and release them on refresh or project change.
const audioPreviewUrls = new Map<string, string>();

function releaseAudioPreview(key: string) {
  const url = audioPreviewUrls.get(key);
  if (!url) return;
  URL.revokeObjectURL(url);
  audioPreviewUrls.delete(key);
  if (state.imageCache.get(key) === url) state.imageCache.delete(key);
}

function cacheAudioPreview(key: string, preview: Blob): string {
  const url = URL.createObjectURL(preview);
  releaseAudioPreview(key);
  if (audioPreviewUrls.size >= 2) releaseAudioPreview(audioPreviewUrls.keys().next().value!);
  audioPreviewUrls.set(key, url);
  state.failedAssets.delete(key);
  state.assetErrors.delete(key);
  state.imageCache.set(key, url);
  return url;
}

async function ensureImageLoaded(
  filePath: string | null | undefined,
  expectedSha?: string | null
): Promise<string | null> {
  if (!filePath) return null;
  const reqGen = assetCacheGen;
  const cleanSha = typeof expectedSha === "string" ? expectedSha.trim().toLowerCase() : "";
  const cacheKey = cleanSha ? `${filePath}#sha=${cleanSha}` : filePath;
  if (state.imageCache.has(cacheKey)) return state.imageCache.get(cacheKey)!;
  // If an unkeyed cache entry already exists (e.g. freshly uploaded), accept it ONLY if digest matches!
  if (cleanSha && state.imageCache.has(filePath)) {
    const existing = state.imageCache.get(filePath)!;
    const actual = await computeDataUrlSha256(existing);
    if (reqGen !== assetCacheGen) return null;
    if (actual && actual === cleanSha) {
      state.imageCache.set(cacheKey, existing);
      return existing;
    }
  }
  if (state.failedAssets.has(cacheKey)) return null;
  // Share in-flight promise so concurrent renders/exports NEVER see null and drop a visible layer!
  const existingPromise = inflightAssetLoads.get(cacheKey);
  if (existingPromise) return existingPromise;

  state.loadingAssets.add(cacheKey);
  const projectId = state.project?.id;
  const audio = /\.(mp3|wav)$/i.test(filePath);
  const current = () => reqGen === assetCacheGen && (!audio || projectId === state.project?.id);
  const p = (async (): Promise<string | null> => {
    try {
      const payload: Record<string, any> = { path: filePath };
      if (cleanSha) payload.expectedSha = cleanSha;
      if (audio) payload.audioChunk = 0;
      const res = await callTool<{ dataUrl?: string; svgText?: string; sha256?: string; audioChunk?: number }>("studio_load_asset", payload);
      // Discard stale pre-refresh response so deleted/replaced media can NEVER repopulate after forceRefresh!
      if (!current()) return null;
      if (audio && res?.audioChunk === 0) {
        const preview = await assembleAudioPreview(res, (audioChunk: number) => {
          if (!current()) throw new Error("Audio preview cancelled");
          return callTool("studio_load_asset", { path: filePath, audioChunk });
        }, computeBytesSha256, cleanSha);
        return current() ? cacheAudioPreview(cacheKey, preview) : null;
      }
      if (res?.dataUrl) {
        if (cleanSha) {
          const actualSha = await computeDataUrlSha256(res.dataUrl);
          if (reqGen !== assetCacheGen) return null;
          if (!actualSha || actualSha !== cleanSha) {
            state.failedAssets.add(cacheKey);
            state.assetErrors.set(cacheKey, t("媒体缓存 SHA-256 摘要不匹配，已阻止载入。", "Media cache SHA-256 mismatch — load blocked."));
            return null;
          }
          state.assetErrors.delete(cacheKey);
          state.imageCache.set(cacheKey, res.dataUrl);
          return res.dataUrl;
        }
        state.assetErrors.delete(cacheKey);
        state.imageCache.set(cacheKey, res.dataUrl);
        return res.dataUrl;
      }
      if (res?.svgText && !cleanSha) {
        const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(res.svgText)}`;
        state.assetErrors.delete(cacheKey);
        state.imageCache.set(cacheKey, encoded);
        return encoded;
      }
      state.failedAssets.add(cacheKey);
      state.assetErrors.set(cacheKey, t("媒体资源返回内容为空。", "Empty media asset payload."));
    } catch (loadErr: any) {
      if (!current()) return null;
      state.failedAssets.add(cacheKey);
      state.assetErrors.set(cacheKey, String(loadErr?.message || t("无法载入该媒体文件", "Unable to load media file")));
    } finally {
      if (reqGen === assetCacheGen) {
        state.loadingAssets.delete(cacheKey);
        if (inflightAssetLoads.get(cacheKey) === p) inflightAssetLoads.delete(cacheKey);
      }
    }
    return null;
  })();
  inflightAssetLoads.set(cacheKey, p);
  return p;
}

async function loadSvgFileIntoState(
  svgPath: string | null,
  expectedSeq?: number,
  expectedProjectId?: string,
  baselineEditSeq?: number,
  baselineDirtySvgSeq?: number,
  expectedRev?: number | null
) {
  if (!svgPath) {
    deferredSvgLoad = null;
    state.svgText = "";
    state.svgDocEl = null;
    state.svgDocProjectId = null;
    state.svgDocRev = null;
    state.svgTree = [];
    state.svgSelectedId = null;
    return;
  }
  const ownerId = expectedProjectId || state.project?.id || null;
  const loadStartEditSeq = baselineEditSeq ?? editSeq;
  const loadStartDirtySvgSeq = baselineDirtySvgSeq ?? dirtySvgSeq;
  const targetRev =
    typeof expectedRev === "number"
      ? expectedRev
      : typeof (state.project as any)?.rev === "number"
      ? (state.project as any).rev
      : null;
  try {
    const res = await callTool<{ svgText?: string }>("studio_load_asset", { path: svgPath });
    if (expectedSeq !== undefined && expectedSeq !== hydrateSeq) return;
    if (ownerId && state.project?.id !== ownerId) return;
    // Do NOT overwrite user's newer SVG edits made during image prefetch OR SVG file load!
    if (
      (dirtySvgSeq > loadStartDirtySvgSeq || editSeq > loadStartEditSeq) &&
      state.svgDocProjectId === ownerId
    ) {
      // If a newer server revision arrived while user edited an older SVG DOM, surface explicit conflict instead of silent overwrite!
      if (typeof targetRev === "number" && typeof state.svgDocRev === "number" && targetRev > state.svgDocRev) {
        state.conflictServerProject = state.project;
        state.dirty = true;
        state.saveError = true;
        state.saveErrorMsg = t("Agent 已更新工程 SVG，存在版本冲突", "Agent updated the project SVG (revision conflict)");
      }
      return;
    }
    if (res.svgText) {
      // NEVER replace state.svgDocEl underneath an active pointerdown drag or inline text editor!
      if (isPointerEditing && state.svgDocEl && state.svgDocProjectId === ownerId) {
        deferredSvgLoad = { svgText: res.svgText, ownerId, targetRev, expectedSeq };
        return;
      }
      deferredSvgLoad = null;
      mountSvgFromString(res.svgText, ownerId, targetRev);
    }
  } catch (err: any) {
    if (expectedSeq !== undefined && expectedSeq !== hydrateSeq) return;
    showToast(t(`加载 SVG 失败：${err?.message || err}`, `Failed to load SVG: ${err?.message || err}`), "error");
  }
}

async function openAuditModalForWorkflow(workflowId: string) {
  try {
    const res = await callTool("studio_manage_flow_packs", {
      action: "inspect_source",
      workflowId,
    });
    if (res?.source) {
      state.modal = { kind: "flow_source", data: res.source };
      renderModal();
      bindModalEvents();
    }
  } catch (err: any) {
    showToast(err?.message || t("读取源码失败", "Failed to read pack source"), "error");
  }
}

function hydrateFromPayload(payload: any, opts?: { preserveMode?: boolean; allowOverwriteDirty?: boolean }) {
  if (!payload || typeof payload !== "object") return;
  if (Array.isArray(payload.modules)) state.modules = payload.modules;
  if (Array.isArray(payload.workflows)) state.workflows = payload.workflows;
  if (payload.workflowRoots) state.workflowRoots = payload.workflowRoots;
  if (payload.plaza) state.plaza = payload.plaza;
  if (payload.flowSetup) state.flowSetup = payload.flowSetup;
  if (payload.runtimeHealth) state.runtimeHealth = payload.runtimeHealth;
  if (payload.requestedFlowsTab === "plaza" || payload.requestedFlowsTab === "installed") {
    state.flowsTab = payload.requestedFlowsTab;
  }
  if (typeof payload.requestedWorkflowId === "string" && payload.requestedWorkflowId) {
    state.selectedWorkflowId = payload.requestedWorkflowId;
  }
  if (Array.isArray(payload.recentProjects)) state.recentProjects = payload.recentProjects;
  if (Array.isArray(payload.ingredients)) state.ingredients = payload.ingredients;
  if (Array.isArray(payload.ttsVoices)) state.ttsVoices = payload.ttsVoices;
  if (payload.apiStatus) {
    state.apiStatus = payload.apiStatus;
    if (payload.apiStatus.uiLocale === "en" || payload.apiStatus.uiLocale === "zh" || payload.apiStatus.uiLocale === "auto") {
      setUserLocalePref(payload.apiStatus.uiLocale);
    }
  }
  if (Array.isArray(payload.quickDirs)) state.quickDirs = payload.quickDirs;
  if (Array.isArray(payload.quickImages)) state.quickImages = payload.quickImages;
  if (payload.exportsDir) state.exportsDir = payload.exportsDir;

  const proj: Project | null = payload.activeProject ?? payload.project ?? null;
  if (proj) {
    const sameProject = state.project?.id === proj.id;
    const hasUnsavedDraft =
      Boolean(state.project) &&
      !opts?.allowOverwriteDirty &&
      (editSeq > savedSeq || isPointerEditing || Boolean(state.conflictServerProject));
    if (hasUnsavedDraft) {
      if (sameProject) {
        // NEVER let passive ontoolresult / background sync silently wipe user's unsaved draft!
        state.conflictServerProject = proj;
        state.dirty = true;
        state.saveError = true;
        state.saveErrorMsg = t("Agent 已更新工程，存在版本冲突", "Agent updated this project (revision conflict)");
        showToast(
          t(
            "检测到 Agent 更新了当前工程，已保留你的本地草稿，请在顶栏选择「保留我的修改」或「采用服务端最新」。",
            "Agent updated this project. Your local draft was preserved — choose Keep Mine or Use Latest in the top bar."
          ),
          "accent"
        );
      } else {
        // Cross-project passive arrival MUST NOT discard unsaved edits on the currently open project!
        showToast(
          t(
            `Agent 已更新其他工程「${proj.title}」，当前工程「${state.project!.title}」有未保存修改已为你保留。`,
            `Agent updated "${proj.title}". Unsaved edits on "${state.project!.title}" were preserved.`
          ),
          "info"
        );
      }
      return;
    }

    const seq = ++hydrateSeq;
    if (payload.forceRefresh || !sameProject) {
      for (const key of audioPreviewUrls.keys()) releaseAudioPreview(key);
    }
    if (payload.forceRefresh) {
      assetCacheGen++;
      inflightAssetLoads.clear();
      state.loadingAssets.clear();
      state.failedAssets.clear();
      state.assetErrors.clear();
      if (proj.polishedPath) state.imageCache.delete(proj.polishedPath);
      if (proj.formFillPath) state.imageCache.delete(proj.formFillPath);
      if (proj.brushResultPath) state.imageCache.delete(proj.brushResultPath);
      if (proj.blueprint?.renderedPath) state.imageCache.delete(proj.blueprint.renderedPath);
      if (proj.timeline?.renderedPath) state.imageCache.delete(proj.timeline.renderedPath);
      for (const l of proj.layers || []) {
        if (l.path) state.imageCache.delete(l.path);
      }
      for (const vc of proj.videoClips || []) {
        if (vc?.path) state.imageCache.delete(vc.path);
      }
      for (const pv of proj.parallaxVideos || []) {
        if (pv?.path) state.imageCache.delete(pv.path);
      }
      for (const au of proj.audioTracks || []) {
        if (au?.path) state.imageCache.delete(au.path);
      }
    }
    if (!sameProject) state.flowDrafts.image = state.flowDrafts.video = "";
    state.project = proj;
    // A local import already has the exact bytes. Reuse the selected File before
    // prefetching, but only when the committed track kept its size and format.
    const file = payload.audioPreviewFile;
    if (file && file instanceof File && file.size > 0 && file.size <= MAX_AUDIO_PREVIEW_BYTES) {
      const track = proj.audioTracks?.find(a => a.path === payload.audio?.path);
      const mime = /\.mp3$/i.test(file.name) ? "audio/mpeg" : /\.wav$/i.test(file.name) ? "audio/wav" : "";
      if (track?.path && track.sizeBytes === file.size && mime && track.mimeType === mime) {
        try {
          cacheAudioPreview(track.path, file.slice(0, file.size, mime));
        } catch {
          // Restricted host or stale File. Let the regular asset loader try instead.
        }
      }
    }
    savedSeq = editSeq;
    dirtySvgSeq = 0;
    editProjectId = proj.id;
    state.dirty = false;
    state.saveError = false;
    state.saveErrorMsg = "";
    state.conflictServerProject = null;
    deferredSvgLoad = null;
    if (!sameProject || !proj.svgPath) {
      // Immediately detach previous project's SVG DOM BEFORE async asset load so it can NEVER be written into the new project!
      state.svgDocEl = null;
      state.svgDocProjectId = null;
      state.svgDocRev = null;
      state.svgTree = [];
      state.svgText = "";
      state.svgSelectedId = null;
    }
    if (payload.requestedMode) {
      state.activeModule = payload.requestedMode;
    } else if (!opts?.preserveMode && !hasReceivedInitialToolInput) {
      state.activeModule = proj.mode || "extract";
    } else if (!sameProject && !opts?.preserveMode) {
      state.activeModule = proj.mode || "extract";
    }
    state.stagedImagePath = proj.sourceImagePath || null;
    state.stagedImageName = proj.sourceImagePath ? basename(proj.sourceImagePath) : null;
    state.svgPromptInput = proj.svgPrompt || "";
    state.svgAspectRatio = proj.svgAspectRatio || "16:9";
    state.exportDirInput = state.exportDirInput || state.exportsDir;
    state.exportFilenameInput = slugify(proj.title);
    if (payload.requestedCompareMode) {
      state.compareMode = payload.requestedCompareMode;
    } else if (!sameProject && !opts?.preserveMode) {
      state.compareMode = "layers";
    }
    if (!sameProject) {
      state.maskMode = false;
      state.maskDirty = false;
      state.fitMode = true;
      state.zoom = 1;
      state.panX = 0;
      state.panY = 0;
    }

    const hydrateStartEditSeq = editSeq;
    const hydrateStartDirtySvgSeq = dirtySvgSeq;
    const hydrateProjRev = typeof (proj as any).rev === "number" ? (proj as any).rev : null;
    prefetchProjectAssets(proj, seq, hydrateStartEditSeq, hydrateStartDirtySvgSeq, hydrateProjRev);
  } else if (payload.requestedMode) {
    state.activeModule = payload.requestedMode;
  }

  if (payload.requestedOpenAudit && payload.requestedWorkflowId) {
    void openAuditModalForWorkflow(payload.requestedWorkflowId);
  }

  for (const img of state.quickImages.slice(0, 12)) {
    if (!state.imageCache.has(img.path)) {
      ensureImageLoaded(img.path).then((u) => {
        if (u) safeAsyncRender();
      });
    }
  }
  for (const ing of (state.ingredients || []).slice(0, 14)) {
    if (ing.path && !state.imageCache.has(ing.path)) {
      ensureImageLoaded(ing.path).then((u) => {
        if (u) safeAsyncRender();
      });
    }
  }
}

async function prefetchProjectAssets(
  proj: Project,
  seq: number,
  baselineEditSeq: number = editSeq,
  baselineDirtySvgSeq: number = dirtySvgSeq,
  expectedRev: number | null = typeof (proj as any)?.rev === "number" ? (proj as any).rev : null
) {
  const paths: string[] = [];
  if (proj.sourceImagePath) paths.push(proj.sourceImagePath);
  if (proj.polishedPath) paths.push(proj.polishedPath);
  if (proj.svgPreviewPath) paths.push(proj.svgPreviewPath);
  if (proj.stickerSheetPath) paths.push(proj.stickerSheetPath);
  if (proj.formFillPath) paths.push(proj.formFillPath);
  if (proj.brushResultPath) paths.push(proj.brushResultPath);
  if (proj.blueprint?.sourcePath) paths.push(proj.blueprint.sourcePath);
  if (proj.blueprint?.sourceImagePath) paths.push(proj.blueprint.sourceImagePath);
  if (proj.blueprint?.renderedPath) paths.push(proj.blueprint.renderedPath);
  for (const l of proj.layers || []) {
    if (l.path) paths.push(l.path);
  }
  const stickerArr = Array.isArray(proj.stickers) ? proj.stickers : [];
  for (const s of stickerArr.slice(0, 12)) {
    if (s.path) paths.push(s.path);
  }
  const lastParallax = proj.parallaxVideos?.[proj.parallaxVideos.length - 1];
  if (lastParallax?.path) paths.push(lastParallax.path);
  const lastVideo = proj.videoClips?.[proj.videoClips.length - 1];
  if (lastVideo?.path) paths.push(lastVideo.path);
  if (proj.timeline?.renderedPath) paths.push(proj.timeline.renderedPath);
  const lastAudio = proj.audioTracks?.[proj.audioTracks.length - 1];
  if (lastAudio?.path) paths.push(lastAudio.path);
  const lastWfRun = proj.workflowRuns?.[proj.workflowRuns.length - 1];
  if (lastWfRun?.previewImagePath) paths.push(lastWfRun.previewImagePath);
  if (lastWfRun?.videoPath) paths.push(lastWfRun.videoPath);

  await Promise.all(paths.map((p) => ensureImageLoaded(p)));
  // Generation token guard: discard stale prefetch results if user already switched projects!
  if (seq !== hydrateSeq || state.project?.id !== proj.id) return;

  if (proj.svgPath) {
    // If user already edited the live SVG while preview images were prefetching, NEVER overwrite their edits!
    if (
      (dirtySvgSeq > baselineDirtySvgSeq || editSeq > baselineEditSeq) &&
      state.svgDocProjectId === proj.id
    ) {
      if (typeof expectedRev === "number" && typeof state.svgDocRev === "number" && expectedRev > state.svgDocRev) {
        state.conflictServerProject = state.project;
        state.dirty = true;
        state.saveError = true;
        state.saveErrorMsg = t("Agent 已更新工程 SVG，存在版本冲突", "Agent updated the project SVG (revision conflict)");
      }
      return;
    }
    await loadSvgFileIntoState(proj.svgPath, seq, proj.id, baselineEditSeq, baselineDirtySvgSeq, expectedRev);
  } else {
    state.svgDocEl = null;
    state.svgDocProjectId = null;
    state.svgDocRev = null;
    state.svgTree = [];
    state.svgText = "";
  }
  if (seq !== hydrateSeq || state.project?.id !== proj.id) return;
  if (dirtySvgSeq > baselineDirtySvgSeq || editSeq > baselineEditSeq) return;
  safeAsyncRender();
}

async function persistProjectNow(includeSvg = false, force = false): Promise<boolean> {
  if (!state.project) return true;
  if (includeSvg) dirtySvgSeq = Math.max(dirtySvgSeq, editSeq || 1);
  if (force && editSeq <= savedSeq) {
    editSeq++;
    state.dirty = true;
  }
  if (saveInFlightPromise) {
    // Wait for the current save loop to finish; it automatically loops while editSeq > savedSeq!
    const prevOk = await saveInFlightPromise;
    if (!force || !prevOk) return prevOk && editSeq <= savedSeq && !state.conflictServerProject;
  }

  const runLoop = async (): Promise<boolean> => {
    let firstPass = true;
    while (state.project && (editSeq > savedSeq || (force && firstPass))) {
      firstPass = false;
      const curProj = state.project;
      const targetId = curProj.id;
      const snapSeq = editSeq;
      const snapIncludeSvg = includeSvg || dirtySvgSeq > savedSeq;
      const snapProject = JSON.parse(JSON.stringify(curProj));
      const baseProjRevBeforeSave = typeof snapProject.rev === "number" ? snapProject.rev : null;
      try {
        const args: Record<string, unknown> = { project: snapProject };
        if (force) args.force = true;
        if (snapIncludeSvg && state.svgDocEl && state.svgDocProjectId === targetId) {
          // NEVER allow a stale SVG DOM loaded at an older rev to claim a newer server rev!
          if (
            !force &&
            typeof state.svgDocRev === "number" &&
            typeof snapProject.rev === "number" &&
            state.svgDocRev < snapProject.rev
          ) {
            snapProject.rev = state.svgDocRev;
          }
          state.svgText = serializeCleanSvg(state.svgDocEl, false, true);
          args.svgText = state.svgText;
        }
        const res = await callTool<{ ok?: boolean; conflict?: boolean; rev?: number; serverProject?: Project; svgPath?: string }>(
          "studio_save_project",
          args
        );
        if (res?.conflict && res.serverProject) {
          // Non-destructive conflict handling: preserve user's unsaved local draft and let them choose!
          state.conflictServerProject = res.serverProject;
          state.dirty = true;
          state.saveError = true;
          state.saveErrorMsg = t("Agent 已更新工程，存在版本冲突", "Agent updated this project (revision conflict)");
          showToast(
            t(
              "检测到 Agent 刚刚更新了此工程，已保留你的本地草稿，请在顶栏选择「保留我的修改」或「采用服务端最新」。",
              "Agent just updated this project. Your local draft was preserved — choose Keep Mine or Use Latest in the top bar."
            ),
            "accent"
          );
          safeAsyncRender();
          return false;
        }
        if (state.project?.id === targetId) {
          if (typeof res?.rev === "number") {
            (state.project as any).rev = res.rev;
            if (
              state.svgDocProjectId === targetId &&
              (snapIncludeSvg || (baseProjRevBeforeSave !== null && state.svgDocRev === baseProjRevBeforeSave))
            ) {
              state.svgDocRev = res.rev;
            }
          }
          if (res?.svgPath) state.project.svgPath = res.svgPath;
          savedSeq = Math.max(savedSeq, snapSeq);
          state.conflictServerProject = null;
          state.dirty = editSeq > savedSeq;
          state.saveError = false;
          state.saveErrorMsg = "";
          force = false;
          includeSvg = false;
        } else {
          // Project changed out from under us; stop loop cleanly
          break;
        }
      } catch (err: any) {
        state.saveError = true;
        state.saveErrorMsg = err?.message || t("保存失败", "Save failed");
        showToast(t(`工程未保存：${state.saveErrorMsg}`, `Project not saved: ${state.saveErrorMsg}`), "error");
        safeAsyncRender();
        return false;
      }
    }
    return editSeq <= savedSeq && !state.saveError && !state.conflictServerProject;
  };

  saveInFlightPromise = runLoop();
  try {
    return await saveInFlightPromise;
  } finally {
    saveInFlightPromise = null;
  }
}

function scheduleAutoSave(includeSvg = false) {
  if (!state.project) return;
  editSeq++;
  editProjectId = state.project.id;
  if (includeSvg) dirtySvgSeq = editSeq;
  state.dirty = true;
  if (saveTimer) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(async () => {
    const targetId = editProjectId;
    saveTimer = null;
    if (!state.project || (targetId && state.project.id !== targetId)) return;
    if (editSeq > savedSeq && !state.conflictServerProject) {
      await persistProjectNow(dirtySvgSeq > savedSeq);
    }
  }, 450);
}

async function flushPendingSave(): Promise<boolean> {
  if (saveTimer) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (saveInFlightPromise) {
    const prevOk = await saveInFlightPromise;
    if (!prevOk) return false;
  }
  if (state.project && (editSeq > savedSeq || state.dirty)) {
    return persistProjectNow(dirtySvgSeq > savedSeq);
  }
  return !state.saveError && !state.conflictServerProject;
}

// ============================================================================
// Utilities & Icons
// ============================================================================

function esc(str: string | null | undefined): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function basename(p: string): string {
  const parts = String(p).split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

function slugify(name: string): string {
  return (
    String(name || "craft-flow")
      .replace(/[^a-zA-Z0-9._-\u4e00-\u9fa5]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "craft-flow"
  );
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function formatTimer(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = String(Math.floor(totalSec / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function showToast(message: string, tone: "info" | "accent" | "error" = "info") {
  const host = document.getElementById("toasts");
  if (!host) return;
  const el = document.createElement("div");
  el.className = `cf-toast is-${tone}`;
  el.textContent = message;
  host.appendChild(el);
  window.setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 220ms ease";
    window.setTimeout(() => el.remove(), 240);
  }, tone === "error" ? 5000 : 3200);
}

function setBusy(title: string, subtitle: string, label?: string) {
  state.inflightCount++;
  activeAbortController = new AbortController();
  state.busy = { title, subtitle, label, startedAt: Date.now() };
  render();
  if (hudTimer) window.clearInterval(hudTimer);
  hudTimer = window.setInterval(() => {
    const el = document.getElementById("cf-hud-elapsed");
    if (el && state.busy) {
      el.textContent = formatTimer(Date.now() - state.busy.startedAt);
    }
  }, 500);
}

function clearBusy() {
  state.inflightCount = Math.max(0, state.inflightCount - 1);
  if (state.inflightCount > 0) return;
  activeAbortController = null;
  state.busy = null;
  if (hudTimer) {
    window.clearInterval(hudTimer);
    hudTimer = null;
  }
  render();
}

function cancelActiveBusy() {
  if (activeAbortController) {
    try {
      activeAbortController.abort();
    } catch {}
    activeAbortController = null;
  }
  const workflow = state.workflows.find(pack => pack.id === state.selectedWorkflowId);
  if (state.activeModule === "flows" && flagshipId(workflow) && state.workflowInputs[workflow.id]?.mode === "ai") {
    showToast(t(
      "已请求停止。可用「查找中断任务」查看已保存的图片。请先核对用量，已提交的请求仍可能计费。",
      "Stop requested. Use Find interrupted runs to locate saved images. Check usage first. Submitted requests may still be billed."
    ), "info");
    return;
  }
  if (state.activeModule === "audio") {
    showToast(state.busy?.title?.includes("Lyria")
      ? t("已停止等待。已提交的配乐仍可能计费，请先核对用量。", "Stopped waiting. Submitted music requests may still be billed. Check usage before trying again.")
      : t("已请求取消音频操作。", "Audio cancellation requested."), "info");
    return;
  }
  showToast(
    t(
      "已发送取消信号（如云端视频任务已提交，请在任务列表确认后再重试）",
      "Cancel signal sent (if a cloud video job was already submitted, check status before retrying)"
    ),
    "info"
  );
}

const ICONS = {
  logo: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none"><rect x="1.5" y="1.5" width="21" height="21" rx="5" fill="#141519" stroke="rgba(244,239,230,0.22)"/><path d="M6 15.5L12 18.5L18 15.5L12 12.5L6 15.5Z" fill="#F4EFE6" fill-opacity="0.22" stroke="#F4EFE6" stroke-opacity="0.55" stroke-width="1.2" stroke-linejoin="round"/><path d="M6 12L12 15L18 12L12 9L6 12Z" fill="#F4EFE6" fill-opacity="0.28" stroke="#F4EFE6" stroke-opacity="0.82" stroke-width="1.2" stroke-linejoin="round"/><path d="M6 8.5L12 11.5L18 8.5L12 5.5L6 8.5Z" fill="#E85432" stroke="#FF8A75" stroke-width="1.2" stroke-linejoin="round"/></svg>`,
  extract: `<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M3 10.5L10 14L17 10.5"/><path d="M3 14L10 17.5L17 14"/><path d="M10 2.5L3 6L10 9.5L17 6L10 2.5Z"/></svg>`,
  svg: `<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12.5 3.5L16.5 7.5L7.5 16.5H3.5V12.5L12.5 3.5Z"/><circle cx="4.5" cy="4.5" r="1.5"/><circle cx="15.5" cy="15.5" r="1.5"/></svg>`,
  ingredients: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><circle cx="7.5" cy="7" r="2.8"/><path d="M3 16c.6-2.6 2.4-4 4.5-4s3.9 1.4 4.5 4"/><rect x="12.5" y="4.5" width="4.8" height="4.8" rx="1"/><path d="M13 13h4.2M15.1 10.9v4.2" stroke-linecap="round"/></svg>`,
  parallax: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="2.5" y="4.5" width="9.5" height="11" rx="1.5"/><path d="M14.5 6L17.5 7.2V12.8L14.5 14"/></svg>`,
  collage: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3" y="3" width="6.5" height="8" rx="1.2"/><rect x="11.5" y="3" width="5.5" height="5.5" rx="1.2"/><rect x="3" y="13" width="5.5" height="4" rx="1.2"/><rect x="10.5" y="10.5" width="6.5" height="6.5" rx="1.2"/></svg>`,
  stickers: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M5 3h10a2 2 0 0 1 2 2v6.5L11.5 17H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M11.5 17v-4a1.5 1.5 0 0 1 1.5-1.5h4"/><circle cx="7.8" cy="8.2" r="1" fill="currentColor"/><circle cx="11.8" cy="8.2" r="1" fill="currentColor"/></svg>`,
  brush: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15.8 3.2a2 2 0 0 1 0 2.8L9.6 12.2l-3.2-3.2L12.6 2.8a2 2 0 0 1 3.2.4Z"/><path d="M6.4 9C4.4 9.5 3.8 11.4 3.6 13.4c-.1 1-.8 1.9-1.4 2.4 1.6.8 4.4.9 6-.6 1.2-1.1 1.5-2.6 1.4-3"/></svg>`,
  formfill: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5V4h12v1.5M10 4v12M7.2 16h5.6"/><path d="M15.5 12.5l1.2 1.2-1.2 1.2" opacity="0.7"/></svg>`,
  blueprint: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3" y="3" width="14" height="14" rx="1.5"/><path d="M3 10h6v7M9 3v4h8M13 10v7"/></svg>`,
  video: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="2.5" y="4.5" width="10.5" height="11" rx="2"/><path d="M13 8.2L17.5 5.8V14.2L13 11.8"/></svg>`,
  audio: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 11V9M7 14V6M10 16V4M13 13V7M16 11V9"/></svg>`,
  timeline: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="2.5" y="4" width="15" height="4" rx="1"/><rect x="5" y="10" width="9.5" height="3.2" rx="1"/><rect x="2.5" y="15" width="12" height="2" rx="0.8"/><path d="M8.5 2.5v15" stroke-linecap="round"/></svg>`,
  flows: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3" y="3" width="5.8" height="5.8" rx="1.3"/><rect x="11.2" y="3" width="5.8" height="5.8" rx="1.3"/><rect x="3" y="11.2" width="5.8" height="5.8" rx="1.3"/><path d="M14.1 11.4v5.2M11.5 14h5.2" stroke-linecap="round"/></svg>`,
  eye: `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4-6.5-4-6.5-4Z"/><circle cx="8" cy="8" r="1.8"/></svg>`,
  eyeOff: `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2 2l12 12M6.2 4.3A6.6 6.6 0 0 1 8 4c4.1 0 6.5 4 6.5 4a11 11 0 0 1-2.1 2.5M9.8 11.7A6.6 6.6 0 0 1 8 12c-4.1 0-6.5-4-6.5-4a11 11 0 0 1 2.2-2.6"/></svg>`,
  lock: `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7"/></svg>`,
  unlock: `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5.2a2.5 2.5 0 0 1 4.6-1.3"/></svg>`,
  trash: `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/></svg>`,
  plus: `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg>`,
  chevron: `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 6.5L8 10l3.5-3.5"/></svg>`,
  spark: `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M8 1.5l1.6 4.4L14 7.5l-4.4 1.6L8 13.5l-1.6-4.4L2 7.5l4.4-1.6L8 1.5Z"/></svg>`,
  download: `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.5v7.5M5 7.5L8 10.5l3-3M3 13h10"/></svg>`,
  reset: `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 6A5 5 0 1 1 4 11M3.5 3v3h3"/></svg>`,
  close: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>`,
  settings: `<svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="2.2"/><path d="M6.7 1.8h2.6l.4 1.6a4.8 4.8 0 0 1 1.1.6l1.5-.6 1.3 2.2-1.2 1a5 5 0 0 1 0 1.4l1.2 1-1.3 2.2-1.5-.6a4.8 4.8 0 0 1-1.1.6l-.4 1.6H6.7l-.4-1.6a4.8 4.8 0 0 1-1.1-.6l-1.5.6-1.3-2.2 1.2-1a5 5 0 0 1 0-1.4l-1.2-1 1.3-2.2 1.5.6a4.8 4.8 0 0 1 1.1-.6l.4-1.6Z"/></svg>`,
};

// ============================================================================
// SVG DOM Parsing, <defs>/<use> Unwrapping, & Transform Helpers
// ============================================================================

const SVG_NS = "http://www.w3.org/2000/svg";
const EDITABLE_SVG_TAGS = new Set([
  "g",
  "text",
  "image",
  "rect",
  "circle",
  "ellipse",
  "polygon",
  "polyline",
  "path",
  "line",
]);

function svgLocalName(el: Element | null | undefined): string {
  if (!el) return "";
  const raw = (el as any).localName || el.tagName || "";
  const idx = raw.indexOf(":");
  return (idx >= 0 ? raw.slice(idx + 1) : raw).toLowerCase();
}

function isInsideDefsEl(el: Element | null | undefined): boolean {
  let cur: Node | null = el?.parentNode || null;
  while (cur && cur.nodeType === 1) {
    if (svgLocalName(cur as Element) === "defs") return true;
    cur = cur.parentNode;
  }
  return false;
}

function findSvgElementsByLocal(root: Element, localLower: string): SVGElement[] {
  const out: SVGElement[] = [];
  const all = root.querySelectorAll("*");
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (svgLocalName(el) === localLower) out.push(el as SVGElement);
  }
  return out;
}

function getSvgHrefAttr(el: Element | null | undefined): string {
  if (!el) return "";
  const direct = el.getAttribute("href") || el.getAttribute("xlink:href");
  if (direct) return direct;
  for (const attr of Array.from(el.attributes)) {
    const name = attr.name.toLowerCase();
    if (name === "href" || name.endsWith(":href")) {
      if (attr.value) return attr.value;
    }
  }
  return "";
}

function clearSvgPrefixedHrefAttrs(el: Element) {
  for (const attr of Array.from(el.attributes)) {
    if (attr.name.toLowerCase().endsWith(":href")) el.removeAttribute(attr.name);
  }
}

function unwrapDefsUses(svgEl: SVGSVGElement) {
  const promotedDefs = new Map<string, Element>();
  const liveUsedIds = new Set<string>();
  const allDefsIds = new Set<string>();
  const defOriginIds = new WeakMap<Element, string>();
  for (const el of Array.from(svgEl.querySelectorAll("[id]"))) {
    const id = el.getAttribute("id");
    if (!id) continue;
    if (isInsideDefsEl(el)) {
      allDefsIds.add(id);
      defOriginIds.set(el, id);
    } else if (svgLocalName(el) !== "use") {
      liveUsedIds.add(id);
    }
  }
  const allocUniqueLiveId = (base: string, avoidDefsCollision = false): string => {
    const raw = String(base || "node").trim() || "node";
    const stem = raw.replace(/__u\d+$/, "") || raw;
    const isTaken = (cand: string) => liveUsedIds.has(cand) || (avoidDefsCollision && allDefsIds.has(cand));
    if (!isTaken(raw)) {
      liveUsedIds.add(raw);
      if (avoidDefsCollision) allDefsIds.add(raw);
      return raw;
    }
    let idx = 2;
    while (isTaken(`${stem}__u${idx}`)) idx++;
    const next = `${stem}__u${idx}`;
    liveUsedIds.add(next);
    if (avoidDefsCollision) allDefsIds.add(next);
    return next;
  };
  const deduplicateCloneIds = (rootEl: Element, skipRoot = false) => {
    const idMap = new Map<string, string>();
    const all = skipRoot
      ? Array.from(rootEl.querySelectorAll("[id]"))
      : [rootEl, ...Array.from(rootEl.querySelectorAll("[id]"))];
    for (const el of all) {
      const origId = el.getAttribute("id");
      if (!origId) continue;
      const inNestedDefs = isInsideDefsEl(el);
      const rootOrigin = origId.replace(/__u\d+$/, "") || origId;
      const freshId = allocUniqueLiveId(origId, inNestedDefs);
      if (freshId !== origId) {
        el.setAttribute("id", freshId);
        idMap.set(origId, freshId);
      }
      if (inNestedDefs && !defOriginIds.has(el)) defOriginIds.set(el, rootOrigin);
    }
    if (idMap.size > 0) {
      const subEls = [rootEl, ...Array.from(rootEl.querySelectorAll("*"))];
      for (const el of subEls) {
        for (const attr of Array.from(el.attributes)) {
          const val = attr.value || "";
          if (!val) continue;
          let nextVal = val;
          const aLower = attr.name.toLowerCase();
          if ((aLower === "href" || aLower.endsWith(":href")) && val.startsWith("#")) {
            const mapped = idMap.get(val.slice(1));
            if (mapped) nextVal = `#${mapped}`;
          } else if (val.includes("url(#")) {
            nextVal = val.replace(/url\(\s*#([^)\s]+)\s*\)/g, (full, refId) => {
              const mapped = idMap.get(refId);
              return mapped ? `url(#${mapped})` : full;
            });
          }
          if (nextVal !== val) el.setAttribute(attr.name, nextVal);
        }
      }
    }
  };

  // Fixed-point nested <use> expansion (namespace-prefix aware & rebuilding defsTemplates every pass
  // so cloned nested <defs> / <s:defs> expand identically to server unwrapDefsUsesServer on the very first pass).
  const MAX_USE_EXPANSIONS = 256;
  let totalExpansions = 0;
  for (let pass = 0; pass < 32 && totalExpansions < MAX_USE_EXPANSIONS; pass++) {
    const defsTemplates = new Map<string, Element>();
    for (const el of Array.from(svgEl.querySelectorAll("[id]"))) {
      if (!isInsideDefsEl(el)) continue;
      const id = el.getAttribute("id");
      if (id && !defsTemplates.has(id)) defsTemplates.set(id, el);
    }
    const passUses = findSvgElementsByLocal(svgEl, "use").filter((el) => {
      if (isInsideDefsEl(el)) return false;
      const h = getSvgHrefAttr(el);
      return h.startsWith("#") && defsTemplates.has(h.slice(1));
    });
    if (passUses.length === 0) break;
    let expandedThisPass = 0;

    for (const useEl of passUses) {
      if (totalExpansions >= MAX_USE_EXPANSIONS) break;
      const href = getSvgHrefAttr(useEl);
      if (!href.startsWith("#")) continue;
      const targetId = href.slice(1);
      const target = defsTemplates.get(targetId);
      if (!target) continue;
      const originId = defOriginIds.get(target) || targetId.replace(/__u\d+$/, "") || targetId;

      const ancestorEl = useEl.closest("[data-cf-use-chain]");
      const chainList = ancestorEl
        ? (ancestorEl.getAttribute("data-cf-use-chain") || "").split(",").filter(Boolean)
        : [];
      if (chainList.includes(targetId) || chainList.includes(originId)) continue;
      const nextChain = [...chainList, originId].join(",");

      const clone = target.cloneNode(true) as SVGElement;
      const isAlreadyGroup = svgLocalName(clone) === "g";
      const wrapper = isAlreadyGroup ? clone : document.createElementNS(SVG_NS, "g");
      const useExplicitId = useEl.getAttribute("id");
      wrapper.setAttribute("id", allocUniqueLiveId(useExplicitId || `${originId}-live`));
      wrapper.setAttribute("data-cf-use-chain", nextChain);

      // Transfer presentation attributes from <use> to wrapper
      for (const attr of Array.from(useEl.attributes)) {
        const aLower = attr.name.toLowerCase();
        if (
          aLower === "id" ||
          aLower === "href" ||
          aLower.endsWith(":href") ||
          aLower === "x" ||
          aLower === "y" ||
          aLower === "data-cf-use-chain"
        ) {
          continue;
        }
        if (aLower === "transform") {
          const existingTf = wrapper.getAttribute("transform") || "";
          wrapper.setAttribute("transform", `${attr.value} ${existingTf}`.trim());
        } else if (!wrapper.hasAttribute(attr.name)) {
          wrapper.setAttribute(attr.name, attr.value);
        }
      }

      const ux = parseFloat(useEl.getAttribute("x") || "0") || 0;
      const uy = parseFloat(useEl.getAttribute("y") || "0") || 0;
      if (ux !== 0 || uy !== 0) {
        const prevTf = wrapper.getAttribute("transform") || "";
        wrapper.setAttribute("transform", `translate(${ux}, ${uy}) ${prevTf}`.trim());
      }

      if (!isAlreadyGroup) {
        const cloneOrigId = clone.getAttribute("id");
        if (cloneOrigId) {
          clone.setAttribute("id", allocUniqueLiveId(cloneOrigId));
        }
        deduplicateCloneIds(clone, true);
        wrapper.appendChild(clone);
      } else {
        deduplicateCloneIds(wrapper, true);
      }
      useEl.replaceWith(wrapper);
      promotedDefs.set(targetId, target);
      expandedThisPass++;
      totalExpansions++;
    }
    if (expandedThisPass === 0) break;
  }

  for (const el of Array.from(svgEl.querySelectorAll("[data-cf-use-chain]"))) {
    el.removeAttribute("data-cf-use-chain");
  }

  // Fixed-point cleanup of unreferenced <defs> templates that were promoted
  for (let cleanPass = 0; cleanPass < 32; cleanPass++) {
    let removedAny = false;
    const remainingUseHrefs = new Set(findSvgElementsByLocal(svgEl, "use").map((u) => getSvgHrefAttr(u)));
    for (const [id, defTarget] of Array.from(promotedDefs.entries())) {
      if (!defTarget || !defTarget.parentNode) {
        promotedDefs.delete(id);
        continue;
      }
      const stillUsed = remainingUseHrefs.has(`#${id}`);
      if (!stillUsed && isInsideDefsEl(defTarget)) {
        defTarget.remove();
        promotedDefs.delete(id);
        removedAny = true;
      }
    }
    if (!removedAny) break;
  }
}

function buildSvgTree(svgEl: SVGSVGElement): SvgTreeNode[] {
  // Strip any stray data-cf-node inside <defs> / <s:defs> templates so selection can NEVER hit a defs node!
  for (const el of Array.from(svgEl.querySelectorAll("[data-cf-node]"))) {
    if (isInsideDefsEl(el)) el.removeAttribute("data-cf-node");
  }

  // Pre-scan ALL remaining data-cf-node IDs across the whole SVG at EVERY depth so newly allocated IDs
  // NEVER collide with existing IDs, and deduplicate ALL pre-existing duplicates across ALL depths!
  const reservedIds = new Set<string>();
  let maxCounter = 0;
  const taggedEls = Array.from(svgEl.querySelectorAll("[data-cf-node]"));
  for (const el of taggedEls) {
    const id = el.getAttribute("data-cf-node");
    if (!id) continue;
    reservedIds.add(id);
    const m = id.match(/^svgn_(\d+)$/);
    if (m) maxCounter = Math.max(maxCounter, Number(m[1]));
  }
  const allocUniqueId = (): string => {
    let cand: string;
    do {
      cand = `svgn_${++maxCounter}`;
    } while (reservedIds.has(cand));
    reservedIds.add(cand);
    return cand;
  };

  // Full-document deduplication pass across ALL depths (not capped at depth < 3!)
  const docSeenIds = new Set<string>();
  for (const el of taggedEls) {
    const id = el.getAttribute("data-cf-node");
    if (!id || docSeenIds.has(id)) {
      const fresh = allocUniqueId();
      el.setAttribute("data-cf-node", fresh);
      docSeenIds.add(fresh);
    } else {
      docSeenIds.add(id);
    }
  }

  function labelFor(el: Element): string {
    const tag = svgLocalName(el);
    if (tag === "text") {
      const t = (el.textContent || "").trim().replace(/\s+/g, " ");
      return t ? t.slice(0, 28) : "Text";
    }
    const id = el.getAttribute("id");
    if (id) return id.replace(/^layer-/, "").replace(/-live$/, "");
    if (tag === "image") return "Raster Image";
    return tag.toUpperCase();
  }

  function walk(parent: Element, depth: number): SvgTreeNode[] {
    const list: SvgTreeNode[] = [];
    for (const child of Array.from(parent.children)) {
      const tag = svgLocalName(child);
      if (tag === "defs" || tag === "style" || tag === "title" || tag === "desc" || tag === "metadata") {
        continue;
      }
      if (!EDITABLE_SVG_TAGS.has(tag)) continue;

      let cfId = child.getAttribute("data-cf-node");
      if (!cfId) {
        cfId = allocUniqueId();
        child.setAttribute("data-cf-node", cfId);
      }

      const isGroup = tag === "g";
      const children = isGroup && depth < 3 ? walk(child, depth + 1) : [];

      // Flatten trivial single-wrapper <g> around one <g>
      const styleDisplay = (child as SVGElement).style?.display;
      const attrDisplay = child.getAttribute("display");
      const visible = styleDisplay !== "none" && attrDisplay !== "none";

      list.push({
        cfId,
        tag,
        label: labelFor(child),
        isGroup,
        isText: tag === "text",
        isImage: tag === "image",
        visible,
        locked: state.svgLocked.has(cfId),
        children,
      });
    }
    return list;
  }

  // Reverse top-level order so topmost rendered layer appears at top of layer tree
  return walk(svgEl, 0).reverse();
}

const DISALLOWED_BROWSER_SVG_TAGS = new Set([
  "script",
  "foreignobject",
  "iframe",
  "object",
  "embed",
  "applet",
  "audio",
  "video",
  "animate",
  "set",
  "animatemotion",
  "animatetransform",
  "handler",
  "listener",
  "meta",
  "link",
  "base",
  "form",
  "input",
  "button",
]);

function isSafeBrowserSvgHref(val: string): boolean {
  const s = String(val || "").trim();
  if (!s) return false;
  if (/^#[a-zA-Z0-9_.:-]+$/.test(s)) return true;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(s)) return true;
  return false;
}

const BROWSER_SVG_CSS_SCOPE = "svg[data-cf-svg-scope]";

function safeCssColor(raw: string | null | undefined, fallback = "#0d0e12"): string {
  const s = String(raw || "").trim();
  if (!s) return fallback;
  if (/^(?:transparent|#[0-9a-fA-F]{3,8}|rgba?\(\s*[\d.,%\s/]+\)|hsla?\(\s*[\d.,%\s/deg]+\)|[a-zA-Z]{3,20})$/.test(s)) {
    return s;
  }
  return fallback;
}

function decodeBrowserCssEscapes(css: string): string {
  return String(css || "").replace(/\\([0-9a-fA-F]{1,6})\s?|\\([\s\S])/g, (_, hex, ch) => {
    if (hex) {
      const code = parseInt(hex, 16);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {}
      }
      return "";
    }
    return ch || "";
  });
}

function sanitizeBrowserSvgCss(css: string): string {
  return decodeBrowserCssEscapes(css)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/@import\b[^;]*;?/gi, "")
    .replace(/@charset\b[^;]*;?/gi, "")
    .replace(/@namespace\b[^;]*;?/gi, "")
    .replace(/expression\s*\([^)]*\)/gi, "none")
    .replace(/(?:-webkit-)?image-set\s*\([\s\S]*?\)/gi, "none")
    .replace(/cross-fade\s*\([\s\S]*?\)/gi, "none")
    .replace(/javascript\s*:/gi, "")
    .replace(/vbscript\s*:/gi, "")
    .replace(/-moz-binding\s*:[^;"]*/gi, "")
    .replace(/behavior\s*:[^;"]*/gi, "")
    .replace(/url\(\s*(['"]?)([^)'"]*)\1\s*\)/gi, (_, _q, target) =>
      isSafeBrowserSvgHref(target) ? `url(${String(target).trim()})` : "none"
    )
    .replace(/(?:https?|file|ftp):\/\/[^\s)'";]+/gi, "none");
}

function stripBrowserQuotedStrings(s: string): string {
  return String(s || "").replace(/"[^"]*"|'[^']*'/g, '""');
}

function splitBrowserTopLevelSelectors(rawList: string): string[] {
  const out: string[] = [];
  let cur = "";
  let parenDepth = 0;
  let bracketDepth = 0;
  let inQuote = "";
  for (let i = 0; i < rawList.length; i++) {
    const ch = rawList[i];
    if (inQuote) {
      cur += ch;
      if (ch === inQuote) inQuote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
      cur += ch;
      continue;
    }
    if (ch === "(") parenDepth++;
    else if (ch === ")") parenDepth--;
    else if (ch === "[") bracketDepth++;
    else if (ch === "]") bracketDepth--;
    if (parenDepth < 0 || bracketDepth < 0) return [];
    if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (inQuote || parenDepth !== 0 || bracketDepth !== 0) return [];
  if (cur) out.push(cur);
  return out;
}

function scopeBrowserSvgStyleSheet(css: string): string {
  let cleaned = sanitizeBrowserSvgCss(css);
  cleaned = cleaned.replace(/@(?:font-face|keyframes|-webkit-keyframes|property|layer|page)\b[^{]*\{[\s\S]*?\}/gi, "");
  cleaned = cleaned.replace(/@[a-z-]+[^{;]*;/gi, "");
  const out: string[] = [];
  const ruleRe = /([^{}@]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = ruleRe.exec(cleaned)) !== null) {
    const sels = splitBrowserTopLevelSelectors(m[1])
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        const unquoted = stripBrowserQuotedStrings(s);
        const structural = unquoted.replace(/\[[^\]]*\]/g, "[]");
        const low = structural.toLowerCase();
        if (
          /\b(?:html|body)\b|:root|:host|#app|\.cf-/.test(low) ||
          /[+~()]/.test(structural) ||
          /^[>]/.test(structural) ||
          /[()]/.test(unquoted)
        ) {
          return "";
        }
        if (s.startsWith(BROWSER_SVG_CSS_SCOPE)) {
          const rawRest = s.slice(BROWSER_SVG_CSS_SCOPE.length);
          if (!rawRest.trim()) return BROWSER_SVG_CSS_SCOPE;
          // Preserve direct root attachment & child combinator for 100% idempotency!
          if (/^[.#:[>]/.test(rawRest)) return `${BROWSER_SVG_CSS_SCOPE}${rawRest}`;
          const trimmedRest = rawRest.trim();
          if (/^[>]/.test(trimmedRest)) return `${BROWSER_SVG_CSS_SCOPE} ${trimmedRest}`;
          if (!/^[a-zA-Z0-9_.*#[:]/.test(trimmedRest)) return "";
          return `${BROWSER_SVG_CSS_SCOPE} ${trimmedRest}`;
        }
        if (/^svg(?=$|[\s.#:[>])/.test(low)) return s.replace(/^svg/i, BROWSER_SVG_CSS_SCOPE);
        if (!/^[a-zA-Z0-9_.*#[:]/.test(s)) return "";
        return `${BROWSER_SVG_CSS_SCOPE} ${s}`;
      })
      .filter(Boolean);
    const body = sanitizeBrowserSvgCss(m[2]).trim();
    if (sels.length > 0 && body) out.push(`${sels.join(", ")} { ${body} }`);
  }
  return out.join("\n");
}

function sanitizeSvgElement(svgEl: SVGSVGElement) {
  svgEl.setAttribute("data-cf-svg-scope", "1");

  // Unwrap <a> elements so vector/text children remain editable while hyperlink navigation is impossible
  for (const anchor of Array.from(svgEl.querySelectorAll("a"))) {
    const parent = anchor.parentNode;
    if (!parent) continue;
    while (anchor.firstChild) parent.insertBefore(anchor.firstChild, anchor);
    parent.removeChild(anchor);
  }

  const all = [svgEl, ...Array.from(svgEl.querySelectorAll("*"))];
  for (const el of all) {
    const tag = (el.localName || el.tagName || "").toLowerCase();
    if (el !== svgEl && DISALLOWED_BROWSER_SVG_TAGS.has(tag)) {
      el.remove();
      continue;
    }
    if (tag === "style") {
      el.textContent = scopeBrowserSvgStyleSheet(el.textContent || "");
    }
    for (const attr of Array.from(el.attributes)) {
      const lower = attr.name.toLowerCase();
      const local = lower.includes(":") ? lower.split(":").pop()! : lower;
      if (lower.startsWith("on") || local.startsWith("on") || local === "formaction" || local === "autofocus" || local === "actuate") {
        el.removeAttribute(attr.name);
        continue;
      }
      // Match ANY XML namespace prefix for href (href, xlink:href, xl:href, q:href, ...) and src!
      if (local === "href" || local === "src") {
        if (!isSafeBrowserSvgHref(attr.value)) el.removeAttribute(attr.name);
        continue;
      }
      if (lower === "style") {
        const clean = sanitizeBrowserSvgCss(attr.value).trim();
        if (clean) el.setAttribute(attr.name, clean);
        else el.removeAttribute(attr.name);
        continue;
      }
      if (/url\s*\(|image-set|cross-fade|\\/i.test(attr.value)) {
        const clean = sanitizeBrowserSvgCss(attr.value).trim();
        if (clean) el.setAttribute(attr.name, clean);
        else el.removeAttribute(attr.name);
      }
    }
  }
}

function mountSvgFromString(
  rawSvg: string,
  ownerProjectId: string | null = state.project?.id || null,
  ownerRev: number | null = state.project &&
    ownerProjectId === state.project.id &&
    typeof (state.project as any).rev === "number"
    ? (state.project as any).rev
    : null
) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawSvg, "image/svg+xml");
  const parsedSvg = doc.documentElement as unknown as SVGSVGElement;
  if (!parsedSvg || svgLocalName(parsedSvg) !== "svg") {
    showToast(t("SVG 文件格式无效", "Invalid SVG file"), "error");
    return;
  }

  // Adopt into main document ONCE so mountLiveSvgIntoHost() NEVER clones/replaces state.svgDocEl!
  const svgEl =
    typeof document !== "undefined" && typeof document.importNode === "function"
      ? (document.importNode(parsedSvg, true) as SVGSVGElement)
      : parsedSvg;

  sanitizeSvgElement(svgEl);
  unwrapDefsUses(svgEl);
  sanitizeSvgElement(svgEl);

  // Ensure viewBox exists
  if (!svgEl.getAttribute("viewBox")) {
    const w = parseFloat(svgEl.getAttribute("width") || "1280") || 1280;
    const h = parseFloat(svgEl.getAttribute("height") || "768") || 768;
    svgEl.setAttribute("viewBox", `0 0 ${w} ${h}`);
  }

  const vb = (svgEl.getAttribute("viewBox") || "0 0 1280 768").split(/[\s,]+/).map(Number);
  if (
    state.project &&
    vb.length === 4 &&
    vb[2] > 0 &&
    vb[3] > 0 &&
    (state.activeModule === "svg" || !state.project.layers?.length)
  ) {
    state.project.canvasWidth = Math.round(vb[2]);
    state.project.canvasHeight = Math.round(vb[3]);
  }

  state.svgDocEl = svgEl;
  state.svgDocProjectId = ownerProjectId;
  state.svgDocRev = typeof ownerRev === "number" ? ownerRev : null;
  state.svgTree = buildSvgTree(svgEl);
  state.svgText = serializeCleanSvg(svgEl, false, true);

  // Hydrate any dehydrated project-owned <image> placeholders asynchronously with strict SHA-256 verification
  const externalizedImgs = findSvgElementsByLocal(svgEl, "image").filter(
    (im) => im.getAttribute("data-cf-externalized") === "1" && Boolean(im.getAttribute("data-cf-asset-path"))
  );
  if (externalizedImgs.length > 0) {
    const hydrationGen = ++svgHydrationGen;
    let integrityWarned = false;
    pendingSvgHydrationPromise = Promise.all(
      externalizedImgs.map(async (im) => {
        const assetPath = im.getAttribute("data-cf-asset-path");
        const expectedSha = im.getAttribute("data-cf-asset-sha") || "";
        if (!assetPath) return;
        const url = await ensureImageLoaded(assetPath, expectedSha || undefined);
        if (state.svgDocEl !== svgEl || state.svgDocProjectId !== ownerProjectId) return;
        if (!url) {
          // Leave data-cf-externalized="1" & data-cf-asset-sha intact so autosave NEVER replaces original pixels!
          if (expectedSha && !integrityWarned) {
            integrityWarned = true;
            showToast(
              t(
                "SVG 外置图片缓存内容与预期摘要不符，已阻止替换为异常缓存。",
                "Externalized SVG image cache digest mismatch — blocked unexpected cache replacement."
              ),
              "error"
            );
          }
          return;
        }
        clearSvgPrefixedHrefAttrs(im);
        im.setAttribute("href", url);
        im.removeAttribute("data-cf-externalized");
      })
    ).then(() => {
      if (svgHydrationGen === hydrationGen && state.svgDocEl === svgEl && state.svgDocProjectId === ownerProjectId) {
        safeAsyncRender();
      }
    });
  } else {
    pendingSvgHydrationPromise = null;
  }

  // Auto-select first text node if any, otherwise topmost layer
  const firstText = findFirstSvgNode(state.svgTree, (n) => n.isText);
  state.svgSelectedId = firstText?.cfId || state.svgTree[0]?.cfId || null;
}

function findFirstSvgNode(
  nodes: SvgTreeNode[],
  pred: (n: SvgTreeNode) => boolean
): SvgTreeNode | null {
  for (const n of nodes) {
    if (pred(n)) return n;
    const sub = findFirstSvgNode(n.children, pred);
    if (sub) return sub;
  }
  return null;
}

function getSelectedSvgElement(): SVGElement | null {
  if (!state.svgDocEl || !state.svgSelectedId) return null;
  const matches = Array.from(
    state.svgDocEl.querySelectorAll(`[data-cf-node="${CSS.escape(state.svgSelectedId)}"]`)
  ).filter((el) => !isInsideDefsEl(el)) as SVGElement[];
  return matches.length === 1 ? matches[0] : null;
}

function getSvgNodeTransform(el: SVGElement): SvgNodeTransform {
  const tx = parseFloat(el.getAttribute("data-cf-tx") || "0") || 0;
  const ty = parseFloat(el.getAttribute("data-cf-ty") || "0") || 0;
  const scale = parseFloat(el.getAttribute("data-cf-scale") || "1") || 1;
  const rotate = parseFloat(el.getAttribute("data-cf-rot") || "0") || 0;
  return { tx, ty, scale, rotate };
}

function applySvgNodeTransform(el: SVGElement, tf: SvgNodeTransform) {
  if (!el.hasAttribute("data-cf-base-tf")) {
    el.setAttribute("data-cf-base-tf", el.getAttribute("transform") || "");
  }
  const baseTf = el.getAttribute("data-cf-base-tf") || "";
  el.setAttribute("data-cf-tx", String(Math.round(tf.tx * 10) / 10));
  el.setAttribute("data-cf-ty", String(Math.round(tf.ty * 10) / 10));
  el.setAttribute("data-cf-scale", String(Math.round(tf.scale * 100) / 100));
  el.setAttribute("data-cf-rot", String(Math.round(tf.rotate * 10) / 10));

  // Try to scale/rotate around element's own bbox center when mounted
  let cx = 0;
  let cy = 0;
  try {
    const live = document.querySelector(`.cf-svg-host [data-cf-node="${CSS.escape(el.getAttribute("data-cf-node") || "")}"]`) as SVGGraphicsElement | null;
    if (live && typeof live.getBBox === "function") {
      const bb = live.getBBox();
      cx = bb.x + bb.width / 2;
      cy = bb.y + bb.height / 2;
    }
  } catch {
    // ignore unmounted
  }

  const parts: string[] = [];
  if (tf.tx !== 0 || tf.ty !== 0) parts.push(`translate(${tf.tx}, ${tf.ty})`);
  if (tf.rotate !== 0) parts.push(`rotate(${tf.rotate}, ${cx}, ${cy})`);
  if (tf.scale !== 1) parts.push(`translate(${cx}, ${cy}) scale(${tf.scale}) translate(${-cx}, ${-cy})`);
  if (baseTf) parts.push(baseTf);

  if (parts.length > 0) {
    el.setAttribute("transform", parts.join(" "));
  } else {
    el.removeAttribute("transform");
  }
}

function serializeCleanSvg(svgEl: SVGSVGElement, stripInternal = true, externalizeAssets = false): string {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  if (externalizeAssets && !stripInternal) {
    for (const im of findSvgElementsByLocal(clone, "image").filter((el) => Boolean(el.getAttribute("data-cf-asset-path")))) {
      // ALWAYS re-externalize ANY image bound to an expected content digest (data-cf-asset-sha)
      // regardless of inline href length, so small replacement rasters (<256 chars) can NEVER slip
      // past server-side SHA-256 verification!
      if (!im.getAttribute("data-cf-asset-sha")) continue;
      const href = getSvgHrefAttr(im);
      if (/^data:/i.test(href) && href !== SVG_EXTERNAL_ASSET_PLACEHOLDER) {
        clearSvgPrefixedHrefAttrs(im);
        im.setAttribute("href", SVG_EXTERNAL_ASSET_PLACEHOLDER);
        im.setAttribute("data-cf-externalized", "1");
      }
    }
  }
  if (stripInternal) {
    const all = [clone, ...Array.from(clone.querySelectorAll("*"))];
    for (const node of all) {
      for (const attr of Array.from(node.attributes)) {
        if (attr.name.startsWith("data-cf-")) node.removeAttribute(attr.name);
      }
    }
    // Unwrap scope prefix inside <style> tags when stripping data-cf-svg-scope so standalone exported SVG/PNG preserves CSS rules!
    for (const st of findSvgElementsByLocal(clone, "style")) {
      if (st.textContent) {
        st.textContent = st.textContent.replace(/svg(?:\[data-cf-svg-scope(?:="[^"]*")?\])+/gi, "svg");
      }
    }
  }
  const xml = new XMLSerializer().serializeToString(clone);
  return xml.startsWith("<?xml") ? xml : `<?xml version="1.0" encoding="UTF-8"?>\n${xml}`;
}

// ============================================================================
// Offscreen Canvas2D Compositing (WYSIWYG Polish & Export)
// ============================================================================

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(t("图片加载失败", "Failed to load image")));
    img.src = src;
  });
}

async function renderExtractCompositeDataUrl(): Promise<string> {
  const proj = state.project;
  if (!proj) throw new Error(t("没有活跃工程", "No active project"));
  const w = proj.canvasWidth || 1024;
  const h = proj.canvasHeight || 1024;

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(t("Canvas2D 不可用", "Canvas2D unavailable"));

  if (proj.canvasBg && proj.canvasBg !== "transparent") {
    ctx.fillStyle = proj.canvasBg;
    ctx.fillRect(0, 0, w, h);
  }

  for (const layer of proj.layers || []) {
    if (!layer.visible) continue;
    const src = await ensureImageLoaded(layer.path);
    if (!src) {
      throw new Error(
        t(
          `导出已中止：可见图层「${layer.name}」的素材加载失败或文件缺失，避免导出残缺成片。`,
          `Export aborted: visible layer "${layer.name}" failed to load or is missing.`
        )
      );
    }
    const img = await loadHtmlImage(src);

    // Draw layer with exact same contentBox-centered transform math as live CSS preview
    const box = resolveContentBox(layer, proj);
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;

    const layerCanvas = document.createElement("canvas");
    layerCanvas.width = w;
    layerCanvas.height = h;
    const lctx = layerCanvas.getContext("2d")!;

    lctx.save();
    const filterParts: string[] = [];
    if (layer.brightness !== 1) filterParts.push(`brightness(${layer.brightness})`);
    if (layer.contrast !== 1) filterParts.push(`contrast(${layer.contrast})`);
    if (layer.saturation !== 1) filterParts.push(`saturate(${layer.saturation})`);
    const totalBlur = (layer.blur || 0) + (layer.feather > 0 ? layer.feather * 0.28 : 0);
    if (totalBlur > 0) filterParts.push(`blur(${totalBlur.toFixed(1)}px)`);
    if (filterParts.length) lctx.filter = filterParts.join(" ");

    lctx.drawImage(img, 0, 0, w, h);
    lctx.restore();

    ctx.save();
    ctx.globalAlpha = clamp(layer.opacity, 0, 1);
    ctx.translate(cx + layer.x, cy + layer.y);
    ctx.rotate((layer.rotation * Math.PI) / 180);
    ctx.scale(layer.scale * (layer.flipX ? -1 : 1), layer.scale * (layer.flipY ? -1 : 1));
    ctx.translate(-cx, -cy);
    ctx.drawImage(layerCanvas, 0, 0, w, h);
    ctx.restore();
  }

  return canvas.toDataURL("image/png");
}

async function renderSvgCompositeDataUrl(): Promise<string> {
  if (!state.svgDocEl || !state.project) throw new Error(t("当前没有可渲染的 SVG", "No active SVG to render"));
  const w = state.project.canvasWidth || 1280;
  const h = state.project.canvasHeight || 768;
  const cleanSvg = serializeCleanSvg(state.svgDocEl, true);
  const blob = new Blob([cleanSvg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadHtmlImage(url);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ============================================================================
// Layer & Project Actions
// ============================================================================

function resolveContentBox(layer: LayerItem, proj: Project | null): { x: number; y: number; w: number; h: number } {
  if (
    layer.contentBox &&
    Number.isFinite(layer.contentBox.x) &&
    Number.isFinite(layer.contentBox.y) &&
    Number.isFinite(layer.contentBox.w) &&
    Number.isFinite(layer.contentBox.h) &&
    layer.contentBox.w > 0 &&
    layer.contentBox.h > 0
  ) {
    return layer.contentBox;
  }
  return {
    x: 0,
    y: 0,
    w: proj?.canvasWidth || layer.width || 1024,
    h: proj?.canvasHeight || layer.height || 1024,
  };
}

function getSelectedLayer(): LayerItem | null {
  if (!state.project) return null;
  return (
    state.project.layers.find((l) => l.id === state.project!.selectedLayerId) ||
    state.project.layers[state.project.layers.length - 1] ||
    null
  );
}

function layerTransformCss(layer: LayerItem): string {
  const sx = layer.scale * (layer.flipX ? -1 : 1);
  const sy = layer.scale * (layer.flipY ? -1 : 1);
  return `translate(${layer.x}px, ${layer.y}px) rotate(${layer.rotation}deg) scale(${sx}, ${sy})`;
}

function layerOriginCss(layer: LayerItem, canvasW: number, canvasH: number): string {
  const box = layer.contentBox || { x: 0, y: 0, w: canvasW, h: canvasH };
  const ox = ((box.x + box.w / 2) / canvasW) * 100;
  const oy = ((box.y + box.h / 2) / canvasH) * 100;
  return `${ox.toFixed(3)}% ${oy.toFixed(3)}%`;
}

function layerFilterCss(layer: LayerItem): string {
  const parts: string[] = [];
  if (layer.brightness !== 1) parts.push(`brightness(${layer.brightness})`);
  if (layer.contrast !== 1) parts.push(`contrast(${layer.contrast})`);
  if (layer.saturation !== 1) parts.push(`saturate(${layer.saturation})`);
  const blurTotal = (layer.blur || 0) + (layer.feather > 0 ? layer.feather * 0.22 : 0);
  if (blurTotal > 0) parts.push(`blur(${blurTotal.toFixed(1)}px)`);
  return parts.length ? parts.join(" ") : "none";
}

function computeDisplayScale(): number {
  const proj = state.project;
  if (!proj) return 1;
  const stage = document.querySelector(".cf-canvas-viewport") as HTMLElement | null;
  const availW = stage ? Math.max(260, stage.clientWidth - 64) : 640;
  const availH = stage ? Math.max(240, stage.clientHeight - 156) : 520;
  const fit = Math.min(availW / proj.canvasWidth, availH / proj.canvasHeight, 1);
  return state.fitMode ? fit : state.zoom;
}

const MAX_INLINE_UPLOAD_BYTES = 6 * 1024 * 1024;

async function handleFileUpload(file: File, target: "stage" | "add_layer" | "replace_layer" | "svg_add_img") {
  if (!file) return;
  // Pin project, layer & SVG identity BEFORE async FileReader so switching projects while reading can NEVER cross-wire A's file into B!
  const startProjId = state.project?.id || null;
  const startSelectedLayerId = state.project?.selectedLayerId || null;
  const startSvgDoc = state.svgDocEl;
  try {
    if (file.size > MAX_INLINE_UPLOAD_BYTES) {
      showToast(
        t(
          `图片过大（${(file.size / 1024 / 1024).toFixed(1)} MB），侧栏直传上限为 6 MB（受 MCP Stdio 10 MB 单帧限制）。大图请直接填入本机路径或用「扫描目录」零拷贝载入！`,
          `Image too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Inline upload limit is 6 MB — paste a local file path or use Scan Folder for zero-copy loading.`
        ),
        "error"
      );
      return;
    }
    const reader = new FileReader();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error(t("读取本地文件失败", "Failed to read local file")));
      reader.readAsDataURL(file);
    });

    if (file.name.toLowerCase().endsWith(".svg") && target === "stage") {
      if (startProjId && state.project?.id !== startProjId) {
        showToast(t("已中止载入：读取本地 SVG 期间已切换工程。", "Load aborted: project switched while reading SVG."), "info");
        return;
      }
      const uploaded = await callTool<{ path: string }>("studio_upload_image", {
        name: file.name,
        dataUrl,
        projectId: startProjId || undefined,
      });
      const res = await callTool<{ project: Project; recentProjects: ProjectSummary[] }>(
        "studio_load_local_svg",
        { svgPath: uploaded.path, title: `SVG · ${file.name.replace(/\.svg$/i, "")}` }
      );
      state.activeModule = "svg";
      hydrateFromPayload(res);
      state.modal = null;
      showToast(t(`已打开本地 SVG：${file.name}`, `Opened local SVG: ${file.name}`), "accent");
      render();
      return;
    }

    if (target === "add_layer") {
      if (!startProjId || state.project?.id !== startProjId) {
        showToast(t("添加图层已中止：读取本地文件期间已切换至其他工程，避免跨工程串图。", "Add layer aborted: project switched during read."), "info");
        return;
      }
      const res = await callTool<{ project: Project }>("studio_add_layer", {
        projectId: startProjId,
        name: file.name.replace(/\.[^.]+$/, ""),
        dataUrl,
      });
      if (state.project?.id === startProjId) {
        hydrateFromPayload(res);
        showToast(t(`已添加图层：${file.name}`, `Added layer: ${file.name}`), "accent");
        render();
      }
      return;
    }

    if (target === "replace_layer") {
      if (!startProjId || !startSelectedLayerId || state.project?.id !== startProjId || state.project?.selectedLayerId !== startSelectedLayerId) {
        showToast(t("替换图层已中止：读取本地文件期间工程或选中图层已变化，避免误替换其他图层。", "Replace layer aborted: active project or layer changed."), "info");
        return;
      }
      const res = await callTool<{ project: Project }>("studio_edit_layer", {
        projectId: startProjId,
        layerId: startSelectedLayerId,
        operation: "replace",
        replaceDataUrl: dataUrl,
      });
      if (state.project?.id === startProjId) {
        hydrateFromPayload(res);
        showToast(t("已替换当前图层图片（可随时撤销）", "Layer image replaced (undoable)"), "accent");
        render();
      }
      return;
    }

    if (target === "svg_add_img") {
      if (/\.svg$/i.test(file.name) || /^data:image\/svg\+xml/i.test(dataUrl)) {
        showToast(t("向 SVG 插入位图层仅支持 PNG / JPEG / WebP / GIF 格式，不支持嵌套 SVG。", "Only PNG / JPEG / WebP / GIF images can be inserted into an SVG (no nested SVG)."), "error");
        return;
      }
      if (!startProjId || !startSvgDoc || state.project?.id !== startProjId || state.svgDocEl !== startSvgDoc || state.svgDocProjectId !== startProjId) {
        showToast(t("添加 SVG 图片已中止：读取本地文件期间工程或画布已切换。", "Add SVG image aborted: project or canvas changed."), "info");
        return;
      }
      // Upload image into this project's own directory FIRST so multi-image SVG autosaves stay tiny (~2 KB) and NEVER hit Stdio's 10 MiB limit!
      const uploaded = await callTool<{ path: string; name: string }>("studio_upload_image", {
        name: file.name,
        dataUrl,
        projectId: startProjId,
      });
      if (state.project?.id !== startProjId || state.svgDocEl !== startSvgDoc || state.svgDocProjectId !== startProjId) {
        showToast(t("工程已切换，已取消向旧 SVG 插入图片。", "Project changed — canceled inserting image into previous SVG."), "info");
        return;
      }
      state.imageCache.set(uploaded.path, dataUrl);
      const g = document.createElementNS(SVG_NS, "g");
      g.setAttribute("id", `added-image-${Date.now().toString(36)}`);
      const imgEl = document.createElementNS(SVG_NS, "image");
      const w = Math.round(state.project.canvasWidth * 0.4);
      const h = Math.round(state.project.canvasHeight * 0.4);
      imgEl.setAttribute("href", dataUrl);
      imgEl.setAttribute("data-cf-asset-path", uploaded.path);
      if ((uploaded as any).sha256) {
        imgEl.setAttribute("data-cf-asset-sha", String((uploaded as any).sha256));
      }
      imgEl.setAttribute("x", String(Math.round((state.project.canvasWidth - w) / 2)));
      imgEl.setAttribute("y", String(Math.round((state.project.canvasHeight - h) / 2)));
      imgEl.setAttribute("width", String(w));
      imgEl.setAttribute("height", String(h));
      g.appendChild(imgEl);
      state.svgDocEl.appendChild(g);
      state.svgTree = buildSvgTree(state.svgDocEl);
      state.svgSelectedId = g.getAttribute("data-cf-node");
      scheduleAutoSave(true);
      showToast(t("已向 SVG 添加图片层", "Added image layer to SVG"), "accent");
      render();
      return;
    }

    if (startProjId && state.project?.id !== startProjId) {
      showToast(t("载入素材已中止：读取本地文件期间已切换工程。", "Load aborted: project switched during read."), "info");
      return;
    }
    const uploaded = await callTool<{ path: string; name: string }>("studio_upload_image", {
      name: file.name,
      dataUrl,
      projectId: startProjId || undefined,
    });
    if (startProjId && state.project?.id !== startProjId) {
      showToast(t("载入素材已中止：上传期间已切换工程。", "Load aborted: project switched during upload."), "info");
      return;
    }
    state.imageCache.set(uploaded.path, dataUrl);
    state.stagedImagePath = uploaded.path;
    state.stagedImageName = file.name;
    if (state.activeModule === "svg") {
      state.svgUseSourceImage = true;
    }
    showToast(t(`已载入素材：${file.name}`, `Staged media: ${file.name}`), "info");
    render();
  } catch (err: any) {
    showToast(err?.message || t("载入文件失败", "Failed to load file"), "error");
  }
}

async function runExtractAction() {
  if (!state.stagedImagePath && !state.intakePrompt.trim()) {
    showToast(t("请先拖入/选择一张图片，或输入画面描述", "Drop or pick an image, or enter a visual prompt first"), "error");
    return;
  }
  setBusy(
    t("Nano Banana 3 正在拆解 RGBA 透明图层", "Nano Banana 3 is extracting RGBA layers"),
    t(
      `目标 ${state.extractLayerCount} 层 · 自动补全遮挡背景并计算物体边界框（约 30–50 秒）`,
      `Target ${state.extractLayerCount} layers · auto-inpainting occluded background & computing tight bboxes (~30–50s)`
    )
  );
  try {
    const res = await callTool<{ project: Project; recentProjects: ProjectSummary[] }>(
      "studio_run_extract",
      {
        imagePath: state.stagedImagePath || undefined,
        prompt: state.intakePrompt.trim() || undefined,
        layerCount: state.extractLayerCount,
        imageSize: state.extractImageSize,
        aspectRatio: state.extractAspectRatio,
      }
    );
    state.modal = null;
    state.activeModule = "extract";
    hydrateFromPayload(res);
    showToast(t(`拆解完成：共 ${res.project.layers.length} 个独立 RGBA 图层`, `Extracted ${res.project.layers.length} independent RGBA layers`), "accent");
  } catch (err: any) {
    showToast(err?.message || t("拆解图层失败", "Layer extraction failed"), "error");
  } finally {
    clearBusy();
  }
}

async function runSvgAction(fromDock = false) {
  const prompt = (fromDock ? state.svgPromptInput : state.intakePrompt).trim();
  const useImg = fromDock ? state.svgUseSourceImage : Boolean(state.stagedImagePath);
  const imagePath = useImg ? state.stagedImagePath || state.project?.sourceImagePath : null;

  if (!prompt && !imagePath) {
    showToast(t("请输入分层 SVG 提示词，或选择一张图片转换为 SVG", "Enter an SVG prompt or select an image to convert"), "error");
    return;
  }

  setBusy(
    imagePath
      ? t("正在将图片逆向转换为可编辑分层 SVG", "Converting image into editable layered SVG")
      : t("Nano Banana 3 正在生成可编辑分层 SVG", "Nano Banana 3 is generating layered SVG"),
    t(
      `task: SVG_LAYERING · ${state.svgAspectRatio} · ${state.svgImageSize}（含实时文字节点与语义图层组，约 35–60 秒）`,
      `task: SVG_LAYERING · ${state.svgAspectRatio} · ${state.svgImageSize} (live <text> & semantic groups, ~35–60s)`
    )
  );
  try {
    const res = await callTool<{ project: Project; recentProjects: ProjectSummary[] }>(
      "studio_run_svg",
      {
        prompt: prompt || undefined,
        imagePath: imagePath || undefined,
        aspectRatio: state.svgAspectRatio,
        imageSize: state.svgImageSize,
      }
    );
    state.modal = null;
    state.activeModule = "svg";
    hydrateFromPayload(res);
    showToast(t("可编辑分层 SVG 生成完成，双击画布文字即可实时修改", "Editable layered SVG ready — double-click canvas text to edit live"), "accent");
  } catch (err: any) {
    showToast(err?.message || t("SVG 生成失败", "SVG generation failed"), "error");
  } finally {
    clearBusy();
  }
}

async function runSingleLayerAi(
  operation: "prompt_edit" | "upscale" | "cutout" | "inpaint" | "outpaint" | "crop" | "revert",
  opts: {
    targetSize?: "1K" | "2K" | "4K";
    prompt?: string;
    aspectRatio?: string;
    direction?: "all" | "left" | "right" | "top" | "bottom";
    cropBox?: { x: number; y: number; w: number; h: number };
  } = {}
) {
  const proj = state.project;
  const layer = getSelectedLayer();
  if (!proj || !layer) return;

  if (operation === "revert") {
    try {
      const res = await callTool<{ project: Project }>("studio_edit_layer", {
        projectId: proj.id,
        layerId: layer.id,
        operation: "revert",
      });
      hydrateFromPayload(res);
      showToast(t(`已撤销图层「${layer.name}」到上一版本`, `Reverted layer "${layer.name}" to previous version`), "info");
    } catch (err: any) {
      showToast(err?.message || t("撤销失败", "Revert failed"), "error");
    }
    return;
  }

  let maskDataUrl: string | undefined;
  if (operation === "inpaint") {
    if (!maskCanvasRef || !state.maskDirty) {
      showToast(t("请先用画笔在画布上涂抹需要局部重绘的区域", "Paint a mask on the canvas before running local inpaint"), "error");
      return;
    }
    maskDataUrl = buildBinaryMaskDataUrl(maskCanvasRef, layer, proj.canvasWidth, proj.canvasHeight);
  }

  const labelMap: Record<string, string> = {
    prompt_edit: t(`正在用 Prompt 精修图层「${layer.name}」`, `AI-editing layer "${layer.name}"`),
    upscale: t(`正在将图层「${layer.name}」无损超分至 ${opts.targetSize || "2K"}`, `Upscaling "${layer.name}" to ${opts.targetSize || "2K"}`),
    cutout: t(`正在对图层「${layer.name}」执行原生 RGBA 精细抠图`, `Running RGBA cutout on "${layer.name}"`),
    inpaint: t(`正在对图层「${layer.name}」蒙版区域执行局部重绘`, `Inpainting masked area on "${layer.name}"`),
    outpaint: t(`正在对图层「${layer.name}」执行 Outpaint 智能扩图 (${opts.aspectRatio || state.outpaintAr})`, `Outpainting "${layer.name}" (${opts.aspectRatio || state.outpaintAr})`),
    crop: t(`正在裁剪图层「${layer.name}」`, `Cropping layer "${layer.name}"`),
  };

  setBusy(
    labelMap[operation] || t("正在处理图层", "Processing layer"),
    t("仅修改当前选中图层，其余图层与排版完全保留（随时可撤销）", "Only the selected layer is modified — all other layers stay intact (undoable)")
  );
  try {
    const res = await callTool<{ project: Project }>("studio_edit_layer", {
      projectId: proj.id,
      layerId: layer.id,
      operation,
      prompt: opts.prompt ?? (operation === "inpaint" ? state.maskPrompt : state.layerEditPrompt),
      targetSize: opts.targetSize || "2K",
      aspectRatio: opts.aspectRatio || state.outpaintAr,
      direction: opts.direction || state.outpaintDir,
      cropBox: opts.cropBox,
      maskDataUrl,
    });
    state.maskMode = false;
    state.maskDirty = false;
    state.showOutpaintPanel = false;
    state.showCropPanel = false;
    state.layerEditPrompt = "";
    state.maskPrompt = "";
    hydrateFromPayload({ ...res, forceRefresh: true });
    showToast(t(`图层「${layer.name}」更新完成`, `Layer "${layer.name}" updated`), "accent");
  } catch (err: any) {
    showToast(err?.message || t("单层 AI 编辑失败", "Single-layer AI edit failed"), "error");
  } finally {
    clearBusy();
  }
}

async function runSvgEmbeddedImageAi(operation: "prompt_edit" | "cutout" | "outpaint") {
  const proj = state.project;
  const selEl = getSelectedSvgElement();
  if (!proj || !selEl || !state.svgDocEl) return;

  let imgEl: SVGElement | null = null;
  if (svgLocalName(selEl) === "image") {
    imgEl = selEl;
  } else {
    const groupImgs = findSvgElementsByLocal(selEl, "image").filter((el) => !isInsideDefsEl(el));
    if (groupImgs.length > 1) {
      showToast(
        t(
          `当前选中图组包含 ${groupImgs.length} 张内嵌图片，请在左侧图层树中直接选中具体的单张图片后再执行精修。`,
          `This group has ${groupImgs.length} embedded images. Select a specific <image> node in the layer tree first.`
        ),
        "error"
      );
      return;
    }
    imgEl = groupImgs[0] || null;
  }
  if (!imgEl || isInsideDefsEl(imgEl)) {
    showToast(t("当前选中节点不包含可编辑的内嵌 <image> 图层", "Selected node has no editable embedded <image>"), "error");
    return;
  }

  const origSvgDoc = state.svgDocEl;
  const origImgEl = imgEl;
  const origHrefFull = getSvgHrefAttr(imgEl);

  // Exclude <defs>/<s:defs> images using localName so imageIndex strictly matches server-side extractSvgEmbeddedImage!
  const initImgs = findSvgElementsByLocal(origSvgDoc, "image").filter((el) => !isInsideDefsEl(el));
  if (initImgs.indexOf(origImgEl) < 0) {
    showToast(t("选中图片位于不可编辑的 <defs> 模板中，无法直接精修。", "Image is inside <defs> and cannot be edited directly."), "error");
    return;
  }

  // Enforce unified svgDocRev & ownership check (NEVER bypass persistProjectNow with raw studio_save_project!)
  if (state.svgDocProjectId !== proj.id) {
    showToast(t("当前 SVG 画布尚未归属于此工程，请刷新后重试。", "SVG canvas is not bound to this project. Sync and retry."), "error");
    return;
  }
  if (
    typeof state.svgDocRev === "number" &&
    typeof (proj as any).rev === "number" &&
    state.svgDocRev < (proj as any).rev
  ) {
    state.conflictServerProject = proj;
    state.dirty = true;
    state.saveError = true;
    state.saveErrorMsg = t("Agent 已更新工程 SVG，存在版本冲突", "Agent updated the project SVG (revision conflict)");
    showToast(t("检测到 Agent 刚刚更新了此工程的 SVG，已阻止旧画面覆盖服务端最新内容，请在顶栏处理版本冲突。", "Agent updated this SVG. Resolve the revision conflict in the top bar first."), "accent");
    render();
    return;
  }
  if (editSeq > savedSeq || dirtySvgSeq > savedSeq || saveTimer || state.conflictServerProject) {
    const saved = await persistProjectNow(true, false);
    if (!saved) {
      showToast(t("当前工程存在未保存修改或版本冲突，请先在顶栏处理后再执行内嵌图精修。", "Resolve unsaved changes or conflicts in the top bar first."), "error");
      return;
    }
  }

  // Re-verify target <image> identity AFTER async autosave so deletion/reordering/project-switch during save can NEVER mutate another image!
  if (
    !state.project ||
    state.project.id !== proj.id ||
    !state.svgDocEl ||
    state.svgDocEl !== origSvgDoc ||
    state.svgDocProjectId !== proj.id
  ) {
    showToast(t("等待保存期间工程或 SVG 画布已切换，已中止内嵌图片精修。", "Project or SVG switched during save — aborted image edit."), "error");
    return;
  }
  if (!origImgEl.parentNode || !state.svgDocEl.contains(origImgEl) || isInsideDefsEl(origImgEl)) {
    showToast(t("目标内嵌图片在等待保存期间已被删除或替换，已中止精修以防误改其他图片。", "Target image was removed or replaced during save — aborted."), "error");
    return;
  }
  if (editSeq > savedSeq || dirtySvgSeq > savedSeq) {
    showToast(t("保存期间画布又有新的未保存修改，已中止精修请重新点击。", "Canvas changed during save — click again to edit."), "error");
    return;
  }
  const allImgs = findSvgElementsByLocal(state.svgDocEl, "image").filter((el) => !isInsideDefsEl(el));
  const imageIndex = allImgs.indexOf(origImgEl);
  if (imageIndex < 0) {
    showToast(t("无法重新定位目标内嵌图片，已中止精修。", "Could not relocate target image — aborted."), "error");
    return;
  }
  const curHrefFull = getSvgHrefAttr(origImgEl);
  if (
    origHrefFull &&
    curHrefFull &&
    curHrefFull !== origHrefFull &&
    origHrefFull !== SVG_EXTERNAL_ASSET_PLACEHOLDER
  ) {
    showToast(t("目标内嵌图片内容在等待保存期间已变化，已中止精修请重试。", "Target image changed during save — please retry."), "error");
    return;
  }
  const id = origImgEl.getAttribute("id") || undefined;
  if (id) {
    const globalIdMatches = Array.from(state.svgDocEl.querySelectorAll(`[id="${CSS.escape(id)}"]`)).filter(
      (el) => !isInsideDefsEl(el)
    );
    if (globalIdMatches.length > 1) {
      showToast(t(`SVG 中存在多个重复的 id="${id}" 节点，目标不唯一，已中止精修以免错改图片。`, `Duplicate id="${id}" found in SVG — edit aborted for safety.`), "error");
      return;
    }
  } else {
    // Positional targeting guard: refuse before model invocation if any unexpanded live <use> still references <defs>
    const defIds = new Set(
      Array.from(state.svgDocEl.querySelectorAll("[id]"))
        .filter((el) => isInsideDefsEl(el))
        .map((el) => el.getAttribute("id"))
        .filter(Boolean) as string[]
    );
    const hasUnresolvedUse = findSvgElementsByLocal(state.svgDocEl, "use").some((u) => {
      if (isInsideDefsEl(u)) return false;
      const h = getSvgHrefAttr(u);
      return h.startsWith("#") && defIds.has(h.slice(1));
    });
    if (hasUnresolvedUse) {
      showToast(t("SVG 中存在无法完全展开的 <use> 模板引用，为防止按序号错改图片已中止精修，请为目标图片指定唯一 id。", "Unexpanded <use> template found — assign a unique id to the target image first."), "error");
      return;
    }
  }

  // Cryptographically bind the exact selected image content digest so server verifies identity BEFORE model execution!
  const boundSha = (origImgEl.getAttribute("data-cf-asset-sha") || "").trim().toLowerCase();
  const isInlineDataImg = /^data:/i.test(curHrefFull) && curHrefFull !== SVG_EXTERNAL_ASSET_PLACEHOLDER;
  const expectedImageSha = boundSha || (isInlineDataImg ? (await computeDataUrlSha256(curHrefFull)) || undefined : undefined);
  if (isInlineDataImg && !expectedImageSha) {
    showToast(t("无法计算所选内嵌图片的 SHA-256 摘要，已中止精修以防错改图片。", "Failed to hash target image — edit aborted."), "error");
    return;
  }

  const expectedRev =
    typeof (state.project as any)?.rev === "number"
      ? (state.project as any).rev
      : typeof (proj as any)?.rev === "number"
      ? (proj as any).rev
      : undefined;

  setBusy(
    t(`Nano Banana 3 正在对 SVG 内嵌图片执行 ${operation}`, `Nano Banana 3 is running ${operation} on embedded image`),
    t("完成后将直接写回当前 SVG 文档，文字节点与矢量层保持不动", "Text nodes and vector layers remain completely intact")
  );
  try {
    const res = await callTool<{ project: Project; svgText?: string }>("studio_edit_svg_image", {
      projectId: proj.id,
      id,
      imageIndex,
      expectedImageSha,
      operation,
      prompt: state.svgImgPrompt.trim(),
      aspectRatio: state.svgAspectRatio || "auto",
      expectedRev,
    });
    state.svgImgPrompt = "";
    if (res.project) state.project = res.project;
    if (res.svgText) {
      mountSvgFromString(
        res.svgText,
        res.project?.id || state.project?.id || null,
        typeof (res.project as any)?.rev === "number" ? (res.project as any).rev : null
      );
    } else if (res.project?.svgPath) {
      await loadSvgFileIntoState(
        res.project.svgPath,
        undefined,
        res.project.id,
        undefined,
        undefined,
        typeof (res.project as any)?.rev === "number" ? (res.project as any).rev : null
      );
    }
    showToast(t(`SVG 内嵌图片 ${operation} 完成`, `SVG embedded image ${operation} complete`), "accent");
  } catch (err: any) {
    showToast(err?.message || t("SVG 内嵌图片精修失败", "Embedded SVG image edit failed"), "error");
  } finally {
    clearBusy();
  }
}

function buildBinaryMaskDataUrl(
  paintCanvas: HTMLCanvasElement,
  layer: Layer,
  canvasW: number,
  canvasH: number
): string {
  const w = Math.max(16, Math.round(layer.width || canvasW));
  const h = Math.max(16, Math.round(layer.height || canvasH));
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, w, h);

  // Map painted artboard mask into the layer's OWN local coordinate space using exact inverse transform!
  const tmp = document.createElement("canvas");
  tmp.width = w;
  tmp.height = h;
  const tctx = tmp.getContext("2d")!;

  const box = layer.contentBox || { x: 0, y: 0, w: canvasW, h: canvasH };
  const cx = (box.x || 0) + (box.w || canvasW) / 2;
  const cy = (box.y || 0) + (box.h || canvasH) / 2;
  const scaleX = w / (canvasW || w);
  const scaleY = h / (canvasH || h);
  const s = Math.max(0.05, layer.scale || 1);
  const fx = layer.flipX ? -1 : 1;
  const fy = layer.flipY ? -1 : 1;
  const rad = ((layer.rotation || 0) * Math.PI) / 180;

  tctx.save();
  tctx.scale(scaleX, scaleY);
  // Inverse of: translate(cx + x, cy + y) -> rotate(rad) -> scale(s*fx, s*fy) -> translate(-cx, -cy)
  tctx.translate(cx, cy);
  tctx.scale(1 / (s * fx), 1 / (s * fy));
  tctx.rotate(-rad);
  tctx.translate(-(cx + (layer.x || 0)), -(cy + (layer.y || 0)));
  tctx.drawImage(paintCanvas, 0, 0, canvasW, canvasH);
  tctx.restore();

  const imgData = tctx.getImageData(0, 0, w, h);
  const outData = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < imgData.data.length; i += 4) {
    if (imgData.data[i + 3] > 20) {
      outData.data[i] = 255;
      outData.data[i + 1] = 255;
      outData.data[i + 2] = 255;
      outData.data[i + 3] = 255;
    }
  }
  ctx.putImageData(outData, 0, 0);
  return out.toDataURL("image/png");
}

async function runPolishAction() {
  if (!state.project) return;
  // Pin target project, mode, prompt, rev & editSeq BEFORE async canvas rendering so switching A -> B can NEVER cross-wire A's canvas into B!
  const polishProj = state.project;
  const polishProjId = polishProj.id;
  const polishMode = state.activeModule;
  const polishPrompt = state.polishPrompt.trim() || undefined;
  const baseRevAtStart = typeof (polishProj as any).rev === "number" ? (polishProj as any).rev : null;
  const startEditSeq = editSeq;
  setBusy(
    t("Nano Banana 3 正在执行 Polish 光影融合", "Nano Banana 3 is running Lighting Polish"),
    t("保持排版与文字不变，统一环境光照、接触阴影与边缘过渡", "Preserving layout & copy while harmonizing ambient lighting, contact shadows & edges")
  );
  try {
    if (polishMode === "svg" && pendingSvgHydrationPromise) {
      await pendingSvgHydrationPromise;
    }
    let compositeDataUrl: string | undefined;
    if (polishMode === "svg") {
      const hasPendingExternalized = Boolean(
        state.svgDocEl &&
          state.svgDocProjectId === polishProjId &&
          state.svgDocEl.querySelector("image[data-cf-externalized='1']")
      );
      if (hasPendingExternalized) {
        if (!polishProj.svgPath) {
          throw new Error(t("SVG 内嵌大图尚未完成载入，已中止 Polish 以免使用占位图。", "Embedded SVG image is still loading — Polish aborted."));
        }
        // Let server rasterize the complete self-contained on-disk editable.svg headlessly!
        compositeDataUrl = undefined;
      } else {
        compositeDataUrl = await renderSvgCompositeDataUrl();
      }
    } else {
      compositeDataUrl = await renderExtractCompositeDataUrl();
    }
    if (state.project?.id !== polishProjId) {
      showToast(t("Polish 已中止：渲染期间已切换至其他工程，避免跨工程串图。", "Polish aborted: project switched during render."), "info");
      return;
    }
    if (compositeDataUrl && compositeDataUrl.length > 7_500_000) {
      compositeDataUrl = undefined;
    }
    const res = await callTool<{ polishedPath: string; project: Project }>("studio_polish", {
      projectId: polishProjId,
      compositeDataUrl,
      prompt: polishPrompt,
      imageSize: "2K",
    });
    if (state.project?.id !== polishProjId) {
      showToast(t(`工程「${polishProj.title}」的 Polish 光影融合已在后台完成。`, `Polish finished in background for "${polishProj.title}".`), "info");
      return;
    }
    if (editSeq === startEditSeq && !state.dirty && !isPointerEditing && !state.conflictServerProject) {
      hydrateFromPayload(res);
    } else if (res?.project) {
      state.project.polishedPath = res.polishedPath || res.project.polishedPath;
      state.project.latestPreviewPath = res.project.latestPreviewPath || state.project.latestPreviewPath;
      const nextRev = typeof (res.project as any).rev === "number" ? (res.project as any).rev : null;
      if (
        baseRevAtStart !== null &&
        nextRev === baseRevAtStart + 1 &&
        (state.project as any).rev === baseRevAtStart
      ) {
        (state.project as any).rev = nextRev;
        if (state.svgDocRev === baseRevAtStart) state.svgDocRev = nextRev;
      } else if (baseRevAtStart !== null && nextRev !== null && nextRev > baseRevAtStart + 1) {
        state.conflictServerProject = res.project;
        state.dirty = true;
        state.saveError = true;
        state.saveErrorMsg = t("Polish 期间 Agent 已更新工程，存在版本冲突", "Agent updated project during Polish (conflict)");
      }
    }
    await ensureImageLoaded(res.polishedPath);
    if (state.project?.id === polishProjId) {
      state.compareMode = "split";
      state.splitRatio = 0.5;
      showToast(t("Polish 光影融合完成，可拖动中轴拉帘对比前后效果", "Polish complete — drag the split curtain to compare before & after"), "accent");
    }
  } catch (err: any) {
    showToast(err?.message || t("Polish 失败", "Polish failed"), "error");
  } finally {
    clearBusy();
  }
}

async function runExportAction(
  kind: "composite_png" | "all_layers" | "svg" | "svg_png" | "stickers_dir" | "video_mp4" | "audio"
) {
  if (!state.project) return;
  // Pin project ID, filename, targetDir, rev & editSeq BEFORE any await so project switch can NEVER cross-wire A's render into B!
  const exportProj = state.project;
  const exportProjId = exportProj.id;
  const exportDir = state.exportDirInput.trim() || undefined;
  const exportFilename = state.exportFilenameInput.trim() || slugify(exportProj.title);
  const baseRevAtExportStart = typeof (exportProj as any).rev === "number" ? (exportProj as any).rev : null;
  const startEditSeq = editSeq;
  try {
    let dataUrl: string | undefined;
    let svgText: string | undefined;

    if ((kind === "svg" || kind === "svg_png") && pendingSvgHydrationPromise) {
      await pendingSvgHydrationPromise;
    }
    if (state.project?.id !== exportProjId) {
      showToast(t("导出已中止：等待图片载入期间已切换至其他工程，避免跨工程串图。", "Export aborted: project switched during asset load."), "info");
      return;
    }
    if ((kind === "composite_png" || kind === "all_layers") && exportProj.layers?.length) {
      dataUrl = await renderExtractCompositeDataUrl();
    } else if (kind === "svg_png" && state.svgDocEl && state.svgDocProjectId === exportProjId) {
      const hasPendingExternalized = Boolean(state.svgDocEl.querySelector("image[data-cf-externalized='1']"));
      if (!hasPendingExternalized) {
        dataUrl = await renderSvgCompositeDataUrl();
      }
    }
    if (kind === "svg" && state.svgDocEl && state.svgDocProjectId === exportProjId) {
      const hasPendingExternalized = Boolean(state.svgDocEl.querySelector("image[data-cf-externalized='1']"));
      if (hasPendingExternalized) {
        if (!exportProj.svgPath) {
          throw new Error(t("SVG 内嵌大图尚未完成载入，请稍后再试导出。", "Embedded SVG image is still loading — try exporting in a moment."));
        }
        // Let server export the full self-contained on-disk editable.svg (stripped of internal data-cf-* attrs)!
        svgText = undefined;
      } else {
        svgText = serializeCleanSvg(state.svgDocEl, true);
      }
    }

    // Re-check project ownership after async canvas rendering!
    if (state.project?.id !== exportProjId) {
      showToast(t("导出已中止：渲染期间已切换至其他工程，避免跨工程串图。", "Export aborted: project switched during render."), "info");
      return;
    }

    // Guard against MCP Stdio 10 MiB transport frame ceiling on giant 4K Canvas exports (including svg_png!):
    // if Base64 composite exceeds 7.5 MiB, let server composite/rasterize headlessly on disk!
    if (dataUrl && dataUrl.length > 7_500_000 && (kind === "composite_png" || kind === "all_layers" || kind === "svg_png")) {
      dataUrl = undefined;
    }
    // Also avoid blowing Stdio frame on giant inline SVG exports when server already has editable.svg on disk
    if (svgText && svgText.length > 7_500_000 && kind === "svg" && exportProj.svgPath) {
      svgText = undefined;
    }

    const res = await callTool<{ paths: string[]; project: Project }>("studio_export", {
      projectId: exportProjId,
      kind,
      targetDir: exportDir,
      filename: exportFilename,
      dataUrl,
      svgText,
    });
    if (state.project?.id === exportProjId && res?.project) {
      const nextRev = typeof (res.project as any).rev === "number" ? (res.project as any).rev : null;
      if (editSeq === startEditSeq && !state.dirty && !isPointerEditing && !state.conflictServerProject) {
        if (baseRevAtExportStart !== null && nextRev !== null && nextRev > baseRevAtExportStart + 1) {
          hydrateFromPayload({ project: res.project }, { preserveMode: true });
        } else {
          state.project = res.project;
          savedSeq = editSeq;
          if (state.svgDocProjectId === exportProjId && state.svgDocRev === baseRevAtExportStart && nextRev !== null) {
            state.svgDocRev = nextRev;
          }
        }
      } else {
        // User edited locally while studio_export was running:
        // Merge ONLY latestExports; NEVER assign res.project.rev if concurrent server edits occurred (nextRev > baseRev + 1)!
        state.project.latestExports = res.project.latestExports || state.project.latestExports;
        if (
          baseRevAtExportStart !== null &&
          nextRev === baseRevAtExportStart + 1 &&
          (state.project as any).rev === baseRevAtExportStart
        ) {
          (state.project as any).rev = nextRev;
          if (state.svgDocProjectId === exportProjId && state.svgDocRev === baseRevAtExportStart) {
            state.svgDocRev = nextRev;
          }
        } else if (baseRevAtExportStart !== null && nextRev !== null && nextRev > baseRevAtExportStart + 1) {
          state.conflictServerProject = res.project;
          state.dirty = true;
          state.saveError = true;
          state.saveErrorMsg = t("导出期间 Agent 已更新工程，存在版本冲突", "Agent updated project during export (conflict)");
        }
      }
    }
    state.modal = null;
    showToast(t(`已导出：${res.paths[0]}`, `Exported: ${res.paths[0]}`), "accent");
    render();
  } catch (err: any) {
    showToast(err?.message || t("导出失败", "Export failed"), "error");
  }
}

function buildAgentContextSummary(): string {
  const proj = state.project;
  const activeRefs = (state.ingredients || []).filter((i: any) => i.active);
  if (!proj) {
    return activeRefs.length
      ? t(
          `[Craft Flow 工作台] 当前模式：${state.activeModule}，已启用 ${activeRefs.length}/14 张参考素材：${activeRefs.map((r: any) => r.name).join("、")}`,
          `[Craft Flow Studio] Mode: ${state.activeModule}, ${activeRefs.length}/14 active refs: ${activeRefs.map((r: any) => r.name).join(", ")}`
        )
      : t("Craft Flow 当前没有活跃工程。", "No active Craft Flow project.");
  }

  const lines = [
    t(`[Craft Flow 工作台上下文]`, `[Craft Flow Studio Context]`),
    t(`- 工程：${proj.title} (id: ${proj.id}, 模块: ${state.activeModule})`, `- Project: ${proj.title} (id: ${proj.id}, module: ${state.activeModule})`),
    t(`- 画布尺寸：${proj.canvasWidth} × ${proj.canvasHeight}`, `- Canvas: ${proj.canvasWidth} × ${proj.canvasHeight}`),
  ];
  if (activeRefs.length) {
    lines.push(
      t(
        `- 已启用参考素材（${activeRefs.length}/14）：${activeRefs.map((r: any) => `${r.name}[${r.role}]`).join("、")}`,
        `- Active Ingredients (${activeRefs.length}/14): ${activeRefs.map((r: any) => `${r.name}[${r.role}]`).join(", ")}`
      )
    );
  }
  if (proj.sourceImagePath) lines.push(t(`- 源图片：${proj.sourceImagePath}`, `- Source image: ${proj.sourceImagePath}`));

  if (state.activeModule === "extract" || state.activeModule === "collage") {
    const sel = getSelectedLayer();
    if (sel) {
      lines.push(
        t(
          `- 当前选中图层：「${sel.name}」 (${sel.path}) | offset=(${Math.round(sel.x)}, ${Math.round(sel.y)}) scale=${Math.round(sel.scale * 100)}% rot=${Math.round(sel.rotation)}° opacity=${Math.round(sel.opacity * 100)}%`,
          `- Selected layer: "${sel.name}" (${sel.path}) | offset=(${Math.round(sel.x)}, ${Math.round(sel.y)}) scale=${Math.round(sel.scale * 100)}% rot=${Math.round(sel.rotation)}° opacity=${Math.round(sel.opacity * 100)}%`
        )
      );
    }
    lines.push(
      t(
        `- 全部图层（共 ${proj.layers.length} 层）：${proj.layers.map((l) => `${l.name} (${l.path})`).join(" ; ")}`,
        `- All layers (${proj.layers.length}): ${proj.layers.map((l) => `${l.name} (${l.path})`).join(" ; ")}`
      )
    );
  } else if (state.activeModule === "svg") {
    if (proj.svgPath) lines.push(t(`- 当前可编辑 SVG：${proj.svgPath}`, `- Active editable SVG: ${proj.svgPath}`));
    const selEl = getSelectedSvgElement();
    if (selEl) {
      const selTag = svgLocalName(selEl);
      const txt = selTag === "text" ? t(` 内容="${selEl.textContent?.trim()}"`, ` text="${selEl.textContent?.trim()}"`) : "";
      lines.push(
        t(
          `- 当前选中 SVG 节点：<${selTag} id="${selEl.getAttribute("id") || ""}">${txt}`,
          `- Selected SVG node: <${selTag} id="${selEl.getAttribute("id") || ""}">${txt}`
        )
      );
    }
  } else if (state.activeModule === "stickers" && proj.stickers?.length) {
    lines.push(t(`- 已裁切透明贴纸：${proj.stickers.length} 张（底表：${proj.stickerSheetPath || ""}）`, `- Sliced RGBA stickers: ${proj.stickers.length} (sheet: ${proj.stickerSheetPath || ""})`));
  } else if (state.activeModule === "formfill" && proj.formFillPath) {
    lines.push(t(`- Form Fill 材质塑字：${proj.formFillPath}`, `- Form Fill typography: ${proj.formFillPath}`));
  } else if (state.activeModule === "brush" && proj.brushResultPath) {
    lines.push(t(`- Image Brush 涂鸦成图：${proj.brushResultPath}`, `- Image Brush render: ${proj.brushResultPath}`));
  } else if (state.activeModule === "blueprint" && proj.blueprint) {
    lines.push(
      t(
        `- Blueprint 空间：${proj.blueprint.roomName || "Room"} (${proj.blueprint.items?.length || 0} 件家具${proj.blueprint.renderedPath ? `，最新重绘：${proj.blueprint.renderedPath}` : ""})`,
        `- Blueprint room: ${proj.blueprint.roomName || "Room"} (${proj.blueprint.items?.length || 0} items${proj.blueprint.renderedPath ? `, render: ${proj.blueprint.renderedPath}` : ""})`
      )
    );
  } else if (state.activeModule === "parallax" && proj.parallaxVideos?.length) {
    lines.push(t(`- 最新 2.5D 视差 MP4：${proj.parallaxVideos[proj.parallaxVideos.length - 1].path}`, `- Latest 2.5D parallax MP4: ${proj.parallaxVideos[proj.parallaxVideos.length - 1].path}`));
  } else if (state.activeModule === "video" && proj.videoClips?.length) {
    lines.push(t(`- 最新视频镜头：${proj.videoClips[proj.videoClips.length - 1].path}`, `- Latest video clip: ${proj.videoClips[proj.videoClips.length - 1].path}`));
  } else if (state.activeModule === "audio" && proj.audioTracks?.length) {
    lines.push(t(`- 音轨（${proj.audioTracks.length} 条）：${proj.audioTracks.map((a: any) => `[${a.kind}] ${a.title}`).join("、")}`, `- Audio tracks (${proj.audioTracks.length}): ${proj.audioTracks.map((a: any) => `[${a.kind}] ${a.title}`).join(", ")}`));
  } else if (state.activeModule === "timeline" && proj.timeline) {
    lines.push(t(`- Scene Builder 时间线：${proj.timeline.clips?.length || 0} 个镜头${proj.timeline.renderedPath ? `，成片：${proj.timeline.renderedPath}` : ""}`, `- Scene Builder timeline: ${proj.timeline.clips?.length || 0} clips${proj.timeline.renderedPath ? `, output: ${proj.timeline.renderedPath}` : ""}`));
  } else if (state.activeModule === "flows") {
    const selWf = (state.workflows || []).find((w: any) => w.id === state.selectedWorkflowId);
    if (selWf) lines.push(t(`- 当前选中扩展工作流：${selWf.zhName} (${selWf.id} / ${selWf.runtime})`, `- Selected Flow Pack: ${pickPackTitle(selWf)} (${selWf.id} / ${selWf.runtime})`));
    const matchingRuns = (proj.workflowRuns || []).filter((r: any) => !selWf || r.workflowId === selWf.id);
    const lastRun = matchingRuns[matchingRuns.length - 1];
    if (lastRun) lines.push(t(`- 最新运行结果：${lastRun.summary}${lastRun.previewImagePath ? ` | ${lastRun.previewImagePath}` : ""}${lastRun.videoPath ? ` | ${lastRun.videoPath}` : ""}`, `- Latest run: ${lastRun.summary}${lastRun.previewImagePath ? ` | ${lastRun.previewImagePath}` : ""}${lastRun.videoPath ? ` | ${lastRun.videoPath}` : ""}`));
  }
  if (proj.polishedPath) lines.push(t(`- 最新 Polish 融合图：${proj.polishedPath}`, `- Latest Polish render: ${proj.polishedPath}`));
  if (proj.latestExports?.length) {
    const last = proj.latestExports[proj.latestExports.length - 1];
    lines.push(t(`- 最新导出：[${last.kind}] ${last.path}`, `- Latest export: [${last.kind}] ${last.path}`));
  }
  return lines.join("\n");
}

async function attachContextToAgent() {
  if (!mcpApp || !state.canUpdateContext) return;
  try {
    const flushed = await flushPendingSave();
    if (!flushed) {
      showToast(t("当前工程有未保存修改或版本冲突，请先在顶栏处理后再附加上下文。", "Resolve unsaved changes or conflicts in the top bar first."), "error");
      return;
    }
    const summary = buildAgentContextSummary();
    await mcpApp.updateModelContext({
      content: [
        {
          type: "text",
          text: summary,
          _meta: {
            "com.google.antigravity/ui": {
              label: `Craft Flow · ${state.project?.title || t("当前画布", "Canvas")}`,
            },
          },
        } as any,
      ],
    });
    showToast(t("已将当前画布与选中图层上下文附到下条消息", "Attached current canvas context to your next message"), "accent");
  } catch (err: any) {
    showToast(err?.message || t("附加 Agent 上下文失败", "Failed to attach context"), "error");
  }
}

async function sendToAgentNow() {
  if (!mcpApp || !state.canMessage) return;
  try {
    const flushed = await flushPendingSave();
    if (!flushed) {
      showToast(t("当前工程有未保存修改或版本冲突，请先在顶栏处理后再发送给 Agent。", "Resolve unsaved changes or conflicts in the top bar first."), "error");
      return;
    }
    const summary = buildAgentContextSummary();
    await mcpApp.sendMessage({
      role: "user",
      content: [
        {
          type: "text",
          text: `${summary}\n\n${t("请基于我在 Craft Flow 里选中的当前图层/元素状态继续配合修改。", "Please continue editing based on my selected layer/element state in Craft Flow.")}`,
        },
      ],
    });
    showToast(t("已发送当前 Craft Flow 状态给 Agent", "Sent current Craft Flow state to Agent"), "accent");
  } catch (err: any) {
    showToast(err?.message || t("发送给 Agent 失败", "Failed to send to Agent"), "error");
  }
}

// ============================================================================
// Rendering
// ============================================================================

function openSettingsModal(section?: SettingsModalSection) {
  openSettingsModalState({
    section,
    projectMenuOpen: state.projectMenuOpen,
    setProjectMenuOpen: (open) => {
      state.projectMenuOpen = open;
    },
    setModal: (modal) => {
      state.modal = modal;
    },
    render,
    renderModal,
    bindModalEvents,
  });
}

function getPanelHost(): PanelHost {
  return {
    state,
    esc,
    basename,
    callTool,
    ensureAsset: ensureImageLoaded,
    getBusySignal: () => activeAbortController?.signal,
    hydrate: (payload: any) => hydrateFromPayload({ requestedMode: state.activeModule, ...payload }, { preserveMode: true }),
    scheduleSave: scheduleAutoSave,
    setBusy,
    clearBusy,
    toast: showToast,
    render,
    renderSignal: renderAbortController?.signal,
    setPointerEditing: (active: boolean) => {
      isPointerEditing = active;
    },
    markDirtyNow: (includeSvg = false) => {
      if (!state.project) return;
      editSeq++;
      editProjectId = state.project.id;
      if (includeSvg) dirtySvgSeq = editSeq;
      state.dirty = true;
    },
    openSourceModal: (data: any) => {
      state.modal = { kind: "flow_source", data };
      renderModal();
      bindModalEvents();
    },
    openSettingsModal,
    openConfirmModal: (opts) => {
      state.modal = {
        kind: "confirm",
        title: opts.title,
        message: opts.message,
        confirmLabel: opts.confirmLabel || t("确认", "Confirm"),
        onConfirm: opts.onConfirm,
      };
      renderModal();
      bindModalEvents();
    },
    openExternalUrl: async (rawUrl: string) => {
      const trimmed = String(rawUrl || "").trim();
      if (!/^https:\/\//i.test(trimmed)) return;
      try {
        if (mcpApp && typeof (mcpApp as any).openLink === "function") {
          const res = await (mcpApp as any).openLink({ url: trimmed });
          if (!res?.isError) return;
        }
      } catch {}
      try {
        const opened = window.open(trimmed, "_blank", "noopener,noreferrer");
        if (opened) return;
      } catch {}
      // A noopener window may return null even after opening. Preserve the
      // creator's copied submission when no host success signal is available.
      if (/^https:\/\/github\.com\/ZSeven-W\/craft-flow-community\/issues\/new\?template=(?:workflow|flow-pack-submission)\.yml$/.test(trimmed)) {
        showToast(t("若网页未打开，请手动打开投稿链接。", "If the form did not open, open its link manually."), "info");
        return;
      }
      try {
        await navigator.clipboard.writeText(trimmed);
        showToast(t("已复制链接，请在浏览器中打开。", "Link copied — open it in your browser."), "info");
      } catch {
        showToast(trimmed, "info");
      }
    },
    icons: ICONS,
  };
}

function bindRailTooltips() {
  let tip = document.getElementById("cf-rail-tooltip");
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "cf-rail-tooltip";
    tip.className = "cf-rail-tooltip";
    document.body.appendChild(tip);
  }
  tip.classList.remove("is-visible");

  const showFor = (el: HTMLElement) => {
    if (!tip) return;
    const title = el.dataset.tipTitle || "";
    const en = el.dataset.tipEn || "";
    const engine = el.dataset.tipEngine || "";
    const desc = el.dataset.tipDesc || "";
    const use = el.dataset.tipUse || "";
    if (!title && !desc) return;

    tip.innerHTML = `
      <div class="cf-tip-head">
        <span class="cf-tip-title">${esc(title)}</span>
        <span class="cf-tip-en">${esc(en)}</span>
      </div>
      ${engine ? `<div class="cf-tip-engine">${esc(engine)}</div>` : ""}
      ${desc ? `<div class="cf-tip-desc">${esc(desc)}</div>` : ""}
      ${use ? `<div class="cf-tip-use">${esc(use)}</div>` : ""}
    `;
    const rect = el.getBoundingClientRect();
    tip.style.left = `${Math.round(rect.right + 10)}px`;
    tip.style.top = "0px";
    tip.classList.add("is-visible");

    const tipH = tip.offsetHeight || 110;
    const desiredTop = rect.top + rect.height / 2 - tipH / 2;
    const clampedTop = clamp(desiredTop, 50, Math.max(50, window.innerHeight - tipH - 12));
    tip.style.top = `${Math.round(clampedTop)}px`;
    const arrowY = clamp(rect.top + rect.height / 2 - clampedTop - 5, 10, tipH - 18);
    tip.style.setProperty("--cf-tip-arrow-y", `${Math.round(arrowY)}px`);
  };

  const hide = () => {
    tip?.classList.remove("is-visible");
  };

  document.querySelectorAll<HTMLElement>(".cf-rail-item").forEach((el) => {
    el.addEventListener("mouseenter", () => showFor(el));
    el.addEventListener("focus", () => showFor(el));
    el.addEventListener("mouseleave", hide);
    el.addEventListener("blur", hide);
    el.addEventListener("click", hide);
  });
}

const google = accountControls(
  (action) => callTool("studio_google_account", { action }, { timeoutMs: 195_000 }),
  esc,
  (visible) => {
    if (state.modal && state.modal.kind !== "account" && !(visible && state.modal.kind === "settings")) return;
    state.modal = visible ? { kind: "account" } : null;
    renderModal();
    if (visible) bindModalEvents();
  },
  (message) => showToast(message, "info")
);

function redrawFlowStudio() {
  // A modal redraw leaves the toolbar and the user's draft mounted.
  const launcher = document.getElementById("btn-open-flow");
  if (launcher) launcher.textContent = studio.headerLabel();
  renderModal();
  bindModalEvents();
}
const studio = flowStudioPanel({
  setupWarning: () => setupStatus(state.flowSetup, true),
  canAsk: () => state.canMessage && !!(mockBridge?.sendMessage || mcpApp),
  ask: async text => {
    const sender = mockBridge || mcpApp;
    if (!state.canMessage || !sender?.sendMessage) throw new Error("No conversation");
    const result = await sender.sendMessage({role: "user", content: [{type:"text", text}]});
    if (result?.isError) throw new Error("Message was declined");
  },
  call: args => callTool("studio_google_flow", args),
  escape: esc,
  visible: () => state.modal?.kind === "flowStudio",
  redraw: redrawFlowStudio,
  notify: message => showToast(message,"info"),
  clearFlowPrompts: () => {
    // Redrawing the modal leaves the launcher's textarea mounted underneath.
    // Only clear Flow inputs. API and local editing drafts are independent.
    state.flowDrafts.image = state.flowDrafts.video = "";
    document.querySelectorAll<HTMLTextAreaElement>("textarea[data-flow-compose]").forEach(input => {
      input.value = "";
    });
  },
  project: () => state.project?.id,
  complete: async args => {
    const direct = args.action === "generate" && String(args.linkId).startsWith("mac-");
    const importing = args.action === "macImport" || args.action === "macCollect";
    if (state.busy || state.project?.id !== args.projectId) {
      if (importing && state.modal?.kind === "flowStudio") studio.recover();
      return;
    }
    state.modal = null;
    const video = args.mode === "video";
    const retrieving = importing || args.action === "latest" || args.action === "browserReceive";
    setBusy(retrieving ? t("取回 Flow 作品","Retrieve from Flow") : video ? t("Flow 正在生视频","Creating video in Flow") : t("Flow 正在生图","Creating image in Flow"),
      retrieving
        ? t("正在核对并取回作品…","Checking and importing the selected media…")
        : t("正在核对设置并等待官网结果。请勿重复提交。","Checking settings and waiting for Flow. Please don't submit again."));
    try {
      const result = await callTool("studio_google_flow", direct ? {...args, trackInPanel:true} : args, {timeoutMs: 610_000, signal:activeAbortController!.signal});
      if (direct && result.tracking === true) {
        if (state.project?.id !== args.projectId) {
          showToast(t("生成已提交，回到原工程可继续检查。","Submitted. Resume tracking in the original project."),"info");
          return;
        }
        state.modal = {kind:"flowStudio"};
        if (!activeAbortController || activeAbortController.signal.aborted) studio.recover(true);
        else studio.startTracking(result);
        return;
      }
      if (state.project?.id !== args.projectId) {
        showToast(t("已导入原工程。","Imported into the original project."),"info");
        return;
      }
      if (result.clip) state.vidSourceClipId = result.clip.id;
      hydrateFromPayload({...result, requestedMode: video ? "video" : "extract"});
      studio.imported();
      showToast(video ? t("Flow 视频已加入时间线","Flow clip added to timeline") : t("Flow 图片已加入图层","Flow image added as a layer"),"accent");
    } catch (e: any) {
      const stopped = !activeAbortController || activeAbortController.signal.aborted;
      if ((!stopped || direct || importing) && state.project?.id === args.projectId) {
        state.modal = { kind: "flowStudio" };
        if (importing) studio.recover(false, stopped ? undefined : e.message, true, stopped ? undefined : e.structuredContent?.downloadIssue);
        else if (stopped || (direct && (e.structuredContent?.errorCode === "FLOW_UNCERTAIN" || e.message?.startsWith("[FLOW_UNCERTAIN]")))) studio.recover(true);
        else if (e.structuredContent?.errorCode === "FLOW_RECOVER" || e.message?.startsWith("[FLOW_RECOVER]")) studio.recover(false, undefined, false, e.structuredContent?.downloadIssue);
        else if (e.structuredContent?.errorCode === "FLOW_REVIEW" || e.message?.startsWith("[FLOW_REVIEW]")) await studio.refresh();
        else studio.showFailure(e.message || t("未取回作品，请检查 Flow。","Check Flow for your result."));
      }
    } finally { clearBusy(); }
  }
});
window.addEventListener("pagehide",()=>{if(state.modal?.kind==="flowStudio")studio.close();});
let flowPreview = "";
async function importFlowDownload(file: File) {
  if (state.busy) return;
  const projectId = state.project?.id;
  if (state.modal?.kind === "intake" || state.modal?.kind === "flowStudio") state.modal = null;
  setBusy(t("导入 Flow 作品", "Import Flow media"), file.name);
  const signal = activeAbortController!.signal;
  try {
    const result = await importFlowFile(file, (args) => {
      if (args.action !== "cancel" && state.project?.id !== projectId) throw new Error(t("工程已切换，请重新选择文件。", "Project changed. Choose the file again."));
      return callTool("studio_google_flow", { ...args, projectId }, { signal: args.action === "cancel" ? undefined : signal });
    }, signal);
    if (state.project?.id !== projectId) return;
    if (result.clip) {
      state.vidSourceClipId = result.clip.id;
      if (file.size > 6_800_000) {
        if (flowPreview) {
          URL.revokeObjectURL(state.imageCache.get(flowPreview) || "");
          state.imageCache.delete(flowPreview);
        }
        flowPreview = result.clip.path;
        state.imageCache.set(flowPreview, URL.createObjectURL(file));
      }
    }
    studio.imported();
    hydrateFromPayload({ ...result, requestedMode: result.clip ? "video" : "extract" });
    showToast(result.clip ? t("已将视频加入时间线", "Added the clip to your timeline") : t("已将图片加入图层", "Added the image as a layer"), "accent");
  } catch (e: any) {
    if (!signal.aborted) showToast(e.message || t("导入失败", "Import failed"), "error");
  } finally {
    clearBusy();
  }
}

function isFlowComposer() {
  return (state.activeModule === "extract" && !state.project?.layers.length && !state.apiStatus.configured)
    || (state.activeModule === "video" && state.vidProvider === "flow");
}

function renderApiMissingBanner(): string {
  if (state.apiStatus.configured || isFlowComposer() || state.activeModule === "audio") return "";
  return `
    <div class="cf-api-banner">
      <div style="display:flex;align-items:center;gap:8px;min-width:0;">
        <span style="font-size:12px;color:var(--cf-text-1);">${t(
          "使用自己的 Google Flow 积分生图、生视频，无需 API Key。",
          "Create images and videos with your Google Flow credits. No API key needed."
        )}</span>
      </div>
    </div>
  `;
}

function render() {
  const root = document.getElementById("app");
  if (!root) return;

  // Cleanly tear down ALL per-render global window listeners to prevent event leaks!
  if (renderAbortController) {
    try {
      renderAbortController.abort();
    } catch {}
  }
  renderAbortController = new AbortController();

  const isCoreCanvas = state.activeModule === "extract" || state.activeModule === "svg";
  if (!isCoreCanvas) {
    root.innerHTML = `
      ${renderHeader()}
      ${renderApiMissingBanner()}
      <div class="cf-workspace">
        ${renderRail()}
        <main class="cf-stage" style="display:flex;flex-direction:column;">
          ${renderSpecializedModule(state.activeModule, getPanelHost())}
          ${state.busy ? renderProgressHud() : ""}
        </main>
      </div>
    `;
    renderModal();
    bindEvents();
    return;
  }

  stopModuleAnimations();
  const hasExtractContent = Boolean(state.project && state.project.layers.length > 0);
  const hasSvgContent = Boolean(state.project && state.svgDocEl);
  const showEmpty =
    (state.activeModule === "extract" && !hasExtractContent) ||
    (state.activeModule === "svg" && !hasSvgContent);

  root.innerHTML = `
    ${renderHeader()}
    ${renderApiMissingBanner()}
    <div class="cf-workspace">
      ${renderRail()}
      ${showEmpty ? "" : renderLeftSidebar()}
      <main class="cf-stage">
        ${showEmpty ? renderEmptyStage() : state.activeModule === "extract" ? renderExtractStage() : renderSvgStage()}
        ${state.busy ? renderProgressHud() : ""}
      </main>
      ${showEmpty ? "" : renderRightInspector()}
    </div>
  `;

  renderModal();
  if (!showEmpty && state.activeModule === "svg" && state.svgDocEl) {
    if (state.svgExplode) {
      mountExplodeSvgSlabs();
    } else {
      mountLiveSvgIntoHost();
    }
  }
  bindEvents();
}

function renderHeader(): string {
  const projTitle = state.project ? state.project.title : t("新建创意工程", "New Studio Project");
  const apiReady = state.apiStatus.configured;
  const activeRefs = (state.ingredients || []).filter((i: any) => i.active).length;
  const isCoreCanvas = state.activeModule === "extract" || state.activeModule === "svg";
  const langEn = isEn();

  return `
    <header class="cf-header">
      <div class="cf-header-left">
        <div class="cf-brand">
          <span class="cf-brand-mark">${ICONS.logo}</span>
          <span>Craft Flow</span>
          <span class="cf-brand-sub mono">OPEN</span>
        </div>
        <span class="cf-sep"></span>
        <div class="cf-project-picker">
          <button class="cf-picker-btn" id="btn-proj-picker" title="${t("切换或新建工程", "Switch or create project")}">
            <span class="cf-picker-title">${esc(projTitle)}</span>
            ${ICONS.chevron}
          </button>
          ${state.projectMenuOpen ? renderProjectPopover() : ""}
        </div>
        ${
          isCoreCanvas
            ? `
          <div class="cf-panel-toggles">
            <button class="cf-icon-btn ${state.leftDrawerOpen ? "is-active" : ""}" id="btn-toggle-left" title="${t("图层面板", "Layers panel")}">${ICONS.extract}</button>
            <button class="cf-icon-btn ${state.rightDrawerOpen ? "is-active" : ""}" id="btn-toggle-right" title="${t("属性检查器", "Inspector panel")}">${ICONS.spark}</button>
          </div>
        `
            : ""
        }
      </div>

      <div class="cf-header-actions">
        ${
          activeRefs > 0
            ? `<button class="cf-chip is-active cf-header-refs" data-module="ingredients" title="${t("已启用的 Characters & Ingredients 参考图", "Active Characters & Ingredients references")}">${ICONS.ingredients} Refs ${activeRefs}/14</button>`
            : ""
        }
        ${
          state.project && !isCoreCanvas
            ? `<button class="cf-icon-btn" id="btn-header-export" title="${t("导出当前工程成品", "Export current project")}">${ICONS.download}</button>`
            : ""
        }
        <button class="cf-chip" id="btn-flow-tasks" title="${t("查看 Flow 任务与取回记录","View Flow tasks and imports")}">${t("任务","Tasks")}</button>
        <button class="cf-icon-btn" id="btn-sync-studio" title="${t("同步磁盘与 Agent 最新改动", "Sync latest disk & Agent edits")}">${ICONS.reset}</button>
        <button class="cf-chip mono" id="btn-lang-toggle" title="${t("切换界面语言 (English / 简体中文)", "Switch UI language (English / 简体中文)")}" style="height:28px;padding:0 8px;font-size:11px;font-weight:600;">${langEn ? "中" : "EN"}</button>
        ${
          state.conflictServerProject
            ? `<button class="cf-chip is-active" id="btn-conflict-keep-mine" title="${t("以当前本地草稿覆盖服务端最新版本", "Overwrite server version with your local draft")}" style="border-color:rgba(232,84,50,0.75);color:var(--cf-accent-hover);">${t("冲突 · 保留我的修改", "Conflict · Keep Mine")}</button>
               <button class="cf-chip" id="btn-conflict-use-server" title="${t("放弃本地草稿，采用 Agent 最新版本", "Discard local draft and load latest Agent version")}">${t("采用服务端最新", "Use Latest")}</button>`
            : state.saveError
            ? `<button class="cf-chip is-active" id="btn-retry-save" title="${esc(state.saveErrorMsg || t("点击重试保存", "Click to retry saving"))}" style="border-color:rgba(232,84,50,0.65);color:var(--cf-accent-hover);">${t("未保存 · 重试", "Unsaved · Retry")}</button>`
            : ""
        }
        ${renderSettingsHeaderControls({
          apiReady,
          effectiveAuthMode: state.apiStatus.effectiveAuthMode,
          source: state.apiStatus.source,
          updateBadge: updates.badge(),
          settingsIcon: ICONS.settings,
          esc,
          t,
        })}
        ${flowHeader(studio.headerLabel())}
        ${
          state.canUpdateContext
            ? `<button class="cf-btn cf-btn-attach" id="btn-attach-agent" title="${t("把当前画布与状态附到下一条对话消息", "Attach current canvas & selection to next chat message")}">${t("附到下条消息", "Attach Context")}</button>`
            : ""
        }
        ${
          state.canMessage
            ? `<button class="cf-btn ${isFlowComposer() ? "" : "cf-btn-primary"}" id="btn-send-agent" title="${t("立即发送当前 Craft Flow 状态给 Agent 协同修改", "Send current Craft Flow state to Agent now")}">${t("发给 Agent", "Send to Agent")}</button>`
            : ""
        }
      </div>
    </header>
  `;
}

function renderProjectPopover(): string {
  const rows = state.recentProjects
    .map((p) => {
      const active = state.project?.id === p.id;
      const meta = p.mode === "svg" ? t("SVG 分层", "Layered SVG") : t(`${p.layerCount} 图层`, `${p.layerCount} layers`);
      return `
        <div class="cf-proj-row ${active ? "is-active" : ""}" data-open-proj="${esc(p.id)}">
          <div class="cf-proj-info">
            <div class="cf-proj-name">${esc(p.title)}</div>
            <div class="cf-proj-sub mono">
              <span>${meta}</span>
              <span>· ${p.canvasWidth}×${p.canvasHeight}</span>
            </div>
          </div>
          <button class="cf-icon-btn" data-del-proj="${esc(p.id)}" title="${t("删除工程", "Delete project")}">${ICONS.trash}</button>
        </div>
      `;
    })
    .join("");

  return `
    <div class="cf-popover" id="proj-popover">
      <div class="cf-popover-head">
        <span>${t(`最近工程 (${state.recentProjects.length})`, `Recent Projects (${state.recentProjects.length})`)}</span>
        <button class="cf-btn cf-btn-ghost" id="btn-new-proj" style="height:22px;padding:0 6px;font-size:11px;">${ICONS.plus} ${t("新建", "New")}</button>
      </div>
      ${rows || `<div style="padding:12px 8px;color:var(--cf-text-3);font-size:11.5px;text-align:center;">${t("暂无历史工程", "No recent projects")}</div>`}
    </div>
  `;
}

function renderRail(): string {
  const iconFor = (id: string) => (ICONS as Record<string, string>)[id] || ICONS.spark;
  const activeRefs = (state.ingredients || []).filter((i: any) => i.active).length;
  const langEn = isEn();

  const renderBtn = (m: StudioModule) => {
    const create = m.id === "extract" && !state.apiStatus.configured && !state.project?.layers.length;
    const badge = m.id === "ingredients" && activeRefs > 0 ? `${activeRefs}/14` : pickModBadge(m);
    const tipSub = langEn ? "" : m.enLabel || m.id;
    return `
      <button
        class="cf-rail-item ${m.status === "planned" ? "is-planned" : ""} ${state.activeModule === m.id ? "is-active" : ""}"
        data-module="${esc(m.id)}"
        data-tip-title="${create ? t("会员创作", "Create with Google Flow") : esc(pickModTitle(m))}"
        data-tip-en="${create ? "" : esc(tipSub)}"
        data-tip-engine="${create ? "Google Flow" : esc(pickModEngine(m))}"
        data-tip-desc="${create ? t("使用自己的 Flow 积分生图或生视频。", "Create images and videos with your Flow credits.") : esc(pickModSummary(m))}"
        data-tip-use="${create ? t("确认所需积分后才会生成。", "Review the cost before submitting.") : esc(pickModUseCase(m))}"
      >
        ${iconFor(m.id)}
        <span class="cf-rail-label">${create ? t("创作", "Create") : esc(pickModLabel(m))}</span>
        <span class="cf-rail-badge">${create ? "FLOW" : esc(badge)}</span>
      </button>
    `;
  };

  const coreMods = state.modules.filter((m) => (m.group || "core") === "core");
  const nb3Mods = state.modules.filter((m) => m.group === "nb3");
  const filmMods = state.modules.filter((m) => m.group === "film");
  const extMods = state.modules.filter((m) => m.group === "ext");
  const pinnedWfs = (state.workflows || []).filter((w: any) => w.pinned && w.valid);

  const renderPinnedBtn = (w: any) => {
    const isAct = state.activeModule === "flows" && state.flowsTab === "installed" && state.selectedWorkflowId === w.id;
    const rawTitle = pickPackTitle(w);
    const shortLabel = langEn ? rawTitle.slice(0, 7) : rawTitle.replace(/\s+/g, "").slice(0, 4);
    const tipTitle = langEn ? `${rawTitle} (Pinned Flow)` : `${w.zhName || rawTitle}（钉选工作流）`;
    const tipDesc = langEn ? w.enDescription || w.description || "" : w.description || "";
    return `
      <button
        class="cf-rail-item ${isAct ? "is-active" : ""}"
        data-pinned-wf="${esc(w.id)}"
        data-tip-title="${esc(tipTitle)}"
        data-tip-en="${esc(langEn ? "" : w.name || "")}"
        data-tip-engine="${esc(w.runtime === "script" ? t("L2 脚本工作流", "L2 Script Flow") : t("L1 声明式工作流", "L1 Declarative Flow"))}"
        data-tip-desc="${esc(tipDesc)}"
        data-tip-use="${t("点击直达此工作流运行台 · 可在工作流中心取消钉选", "Click to open runner · unpin anytime in Flows")}"
      >
        ${ICONS.spark}
        <span class="cf-rail-label">${esc(shortLabel)}</span>
        <span class="cf-rail-badge">${esc(w.badge)}</span>
      </button>
    `;
  };

  return `
    <nav class="cf-rail" aria-label="Studio Modules">
      <div class="cf-rail-section-label">${t("核心", "CORE")}</div>
      ${coreMods.map(renderBtn).join("")}
      ${
        nb3Mods.length
          ? `<div class="cf-rail-divider"></div><div class="cf-rail-section-label">${t("创作", "CREATE")}</div>${nb3Mods.map(renderBtn).join("")}`
          : ""
      }
      ${
        filmMods.length
          ? `<div class="cf-rail-divider"></div><div class="cf-rail-section-label">${t("影视", "FILM")}</div>${filmMods.map(renderBtn).join("")}`
          : ""
      }
      ${
        extMods.length || pinnedWfs.length
          ? `<div class="cf-rail-divider"></div><div class="cf-rail-section-label">${t("生态", "PACKS")}</div>${extMods.map(renderBtn).join("")}${pinnedWfs.map(renderPinnedBtn).join("")}`
          : ""
      }
    </nav>
  `;
}

function renderEmptyStage(): string {
  const isSvg = state.activeModule === "svg";
  const flowFirst = !isSvg && !state.apiStatus.configured;
  const output = flowFirst ? state.flowOutput : "image";
  const stagedUrl = state.stagedImagePath ? state.imageCache.get(state.stagedImagePath) : null;

  const dirChips = state.quickDirs
    .map(
      (d) =>
        `<button class="cf-chip" data-scan-dir="${esc(d.path)}">${esc(d.label)}</button>`
    )
    .join("");

  const thumbCards = state.quickImages
    .slice(0, 12)
    .map((img) => {
      const cached = state.imageCache.get(img.path);
      const picked = state.stagedImagePath === img.path;
      return `
        <div class="cf-thumb-card ${picked ? "is-picked" : ""}" data-pick-img="${esc(img.path)}" data-pick-name="${esc(img.name)}">
          <div class="cf-thumb-box">
            ${cached ? `<img src="${cached}" alt="${esc(img.name)}" />` : `<span class="mono">${esc(img.ext.toUpperCase())}</span>`}
          </div>
          <div class="cf-thumb-name" title="${esc(img.name)}">${esc(img.name)}</div>
        </div>
      `;
    })
    .join("");

  return `
    <div class="cf-empty-stage">
      <div class="cf-empty-card">
        <div class="cf-empty-head">
          <div>
            <h2 class="cf-empty-title">${flowFirst ? `<span class="cf-flow-membership">${googleIcon}${t("用 Google Flow 创作", "Create with Google Flow")}</span>` : isSvg ? t("SVG Editor · 可编辑分层矢量工坊", "SVG Editor · Editable Layered Vector Studio") : t("Image Extract · 智能拆透明图层", "Image Extract · RGBA Layer Decomposition")}</h2>
            <p class="cf-empty-desc">
              ${
                flowFirst ? t("使用自己账号的会员积分，无需 API Key。", "Use your own Flow credits. No API key needed.")
                  : isSvg
                  ? t(
                      "输入提示词直接生成含实时文字与图层组的 SVG，或载入一张平面图逆向转为可编辑分层 SVG。",
                      "Generate layered SVG with live <text> nodes and semantic groups from a prompt, or convert any flat image into editable layered SVG."
                    )
                  : t(
                      "拖入或选择一张本地图片，用 Gemini Nano Banana 3 一键拆解为 2–6 张像素对齐的 RGBA 图层（自动补全遮挡背景）。",
                      "Drop or pick a local image to decompose it into 2–6 pixel-aligned RGBA layers with auto-inpainted occluded backgrounds via Nano Banana 3."
                    )
              }
            </p>
          </div>
          ${flowFirst ? `<div class="cf-seg" role="group" aria-label="${t("生成类型", "Output type")}">
            ${(["image", "video"] as const).map(kind => `<button type="button" class="cf-seg-btn ${kind === output ? "is-active" : ""}" data-flow-output="${kind}" aria-pressed="${kind === output}">${kind === "image" ? t("生图", "Image") : t("生视频", "Video")}</button>`).join("")}
          </div>` : `<div class="cf-seg">
            <button class="cf-seg-btn ${!isSvg ? "is-active" : ""}" data-module="extract">Extract</button>
            <button class="cf-seg-btn ${isSvg ? "is-active" : ""}" data-module="svg">SVG Editor</button>
          </div>`}
        </div>

        ${
          flowFirst ? "" : state.stagedImagePath
            ? `
          <div class="cf-staged-preview">
            ${stagedUrl ? `<img src="${stagedUrl}" alt="staged" />` : `<div class="cf-layer-thumb">IMG</div>`}
            <div style="flex:1;min-width:0;">
              <div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(state.stagedImageName || basename(state.stagedImagePath))}</div>
              <div class="mono" style="font-size:10.5px;color:var(--cf-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(state.stagedImagePath)}</div>
            </div>
            <button class="cf-btn cf-btn-ghost" id="btn-clear-staged">${t("清除", "Clear")}</button>
          </div>
        `
            : `
          <div class="cf-dropzone" id="cf-dropzone">
            <div style="color:var(--cf-accent-hover);">${isSvg ? ICONS.svg : ICONS.extract}</div>
            <div style="font-weight:500;">${t("拖放图片 / SVG 到此处，或点击浏览（支持 Cmd+V 粘贴剪贴板图片）", "Drop image / SVG here, click to browse, or press Cmd+V to paste")}</div>
            <div style="font-size:11px;color:var(--cf-text-3);">${t("PNG · JPG · WebP · SVG — 直读本地工作区文件，无需上传云端画廊", "PNG · JPG · WebP · SVG — reads directly from local workspace with zero cloud upload")}</div>
            <input type="file" id="cf-file-input" accept="image/*,.svg" style="display:none;" />
          </div>
        `
        }

        <div style="display:flex;flex-direction:column;gap:8px;">
          <textarea
            id="cf-intake-prompt"
            class="cf-prompt-textarea"
            rows="${flowFirst ? 4 : 2}"
            ${flowFirst ? `data-flow-compose="${output}" maxlength="5000" aria-label="${t("创作提示词", "Creative prompt")}"` : ""}
            placeholder="${
              flowFirst ? output === "video"
                ? t("描述动作、运镜和声音。例如，镜头贴近湖面，缓缓跟随纸船，远处传来鸟鸣。", "Describe motion, camera and sound. A low camera follows a paper boat across a lake as birds sing in the distance.")
                : t("描述想要的画面。例如，日出时，一只朱红色纸船漂在薄雾笼罩的湖面上。", "Describe your image. A red paper boat floats on a misty lake at sunrise.")
                : isSvg
                ? state.stagedImagePath
                  ? t("可选补充：指定需要重点拆分或保留可编辑文字的区域…", "Optional hint: specify elements to separate or keep as editable text…")
                  : t(
                      "例如：米白纸纹极简杂志封面，朱红圆月与墨黑几何山影，标题 CRAFT FLOW，副标题 LAYER STUDIO…",
                      "e.g. Minimal editorial magazine cover on dark slate with vermilion accent bar, headline CRAFT FLOW, subtitle LAYER STUDIO…"
                    )
                : state.stagedImagePath
                ? t("可选拆解提示：例如「把落地灯、蓝色沙发、圆桌和背景墙分别拆出独立图层」…", "Optional split hint: e.g. 'separate camera, amber prism, coffee cup, and walnut desk into distinct layers'…")
                : t("或直接输入画面描述，由 Nano Banana 3 边生成边拆成多层 RGBA…", "Or describe a scene directly — Nano Banana 3 generates and splits it into RGBA layers…")
            }"
          >${esc(flowFirst ? state.flowDrafts[output] : state.intakePrompt)}</textarea>

          ${flowAction(output, state.apiStatus.configured)}
          <div class="cf-prompt-controls" ${state.apiStatus.configured ? "" : 'style="display:none"'}>
            <div class="cf-prompt-meta">
              ${
                isSvg
                  ? `
                <select id="sel-svg-ar" class="cf-select" title="${t("画幅比例", "Aspect ratio")}">
                  ${["16:9", "9:16", "1:1", "4:3", "3:4", "5:2", "auto"]
                    .map((ar) => `<option value="${ar}" ${state.svgAspectRatio === ar ? "selected" : ""}>${t(`比例 ${ar}`, `Ratio ${ar}`)}</option>`)
                    .join("")}
                </select>
                <select id="sel-svg-size" class="cf-select" title="${t("输出精度", "Resolution")}">
                  <option value="2K" ${state.svgImageSize === "2K" ? "selected" : ""}>${t("2K 推荐", "2K (Rec)")}</option>
                  <option value="1K" ${state.svgImageSize === "1K" ? "selected" : ""}>${t("1K 快速", "1K Fast")}</option>
                </select>
              `
                  : `
                <select id="sel-extract-count" class="cf-select" title="${t("目标拆解层数", "Target layer count")}">
                  ${[2, 3, 4, 5, 6]
                    .map((n) => `<option value="${n}" ${state.extractLayerCount === n ? "selected" : ""}>${t(`目标 ${n} 层`, `${n} Layers`)}</option>`)
                    .join("")}
                </select>
                <select id="sel-extract-size" class="cf-select" title="${t("图层分辨率", "Layer resolution")}">
                  <option value="1K" ${state.extractImageSize === "1K" ? "selected" : ""}>${t("1K 快速拆层", "1K Fast")}</option>
                  <option value="2K" ${state.extractImageSize === "2K" ? "selected" : ""}>${t("2K 高清拆层", "2K High-Res")}</option>
                </select>
              `
              }
            </div>
            <button class="cf-btn cf-btn-primary" id="btn-run-intake" style="height:32px;padding:0 16px;">
              ${ICONS.spark}
              <span>${isSvg ? (state.stagedImagePath ? t("图片转分层 SVG", "Convert to Layered SVG") : t("生成可编辑 SVG", "Generate Layered SVG")) : t("开始拆解 RGBA 图层", "Extract RGBA Layers")}</span>
            </button>
          </div>
        </div>

        ${flowFirst ? `<button type="button" class="cf-dropzone" data-flow-pick style="padding:12px;flex-direction:row;justify-content:center;flex-wrap:wrap;">
          ${ICONS.download}
          <strong>${t("导入已有图片或 MP4", "Import an image or MP4")}</strong>
          <span>${t("也可拖到这里", "or drop it here")}</span>
        </button>` : ""}
        ${flowFirst ? `<details id="cf-local-picker" ${state.localPickerOpen ? "open" : ""}><summary>${t("从工作区添加图片或打开 SVG", "Add an image or open an SVG from the workspace")}</summary>` : ""}
        <div style="border-top:1px solid var(--cf-line);padding-top:12px;display:flex;flex-direction:column;gap:8px;">
          ${flowFirst ? `<button type="button" class="cf-chip" data-module="svg" style="align-self:flex-start;">${t("打开 SVG 编辑器", "Open SVG editor")}</button>` : ""}
          <div class="cf-insp-label">
            <span>${t("工作区快速选图", "Workspace Quick Media")}</span>
            <span class="mono" style="font-weight:400;color:var(--cf-text-3);">${t(`${state.quickImages.length} 项`, `${state.quickImages.length} items`)}</span>
          </div>
          <div class="cf-dir-chips">${dirChips}</div>
          <div class="cf-path-bar">
            <input
              id="cf-scan-input"
              class="cf-input mono"
              type="text"
              value="${esc(state.scanDirInput)}"
              placeholder="${t("输入任意本机文件夹或图片/SVG 路径后回车…", "Paste any local folder, image, or SVG path and press Enter…")}"
            />
            <button class="cf-btn" id="btn-scan-path">${t("扫描", "Scan")}</button>
          </div>
          ${thumbCards ? `<div class="cf-thumb-grid">${thumbCards}</div>` : ""}
        </div>
        ${flowFirst ? "</details>" : ""}
      </div>
    </div>
  `;
}

// ============================================================================
// Left Sidebar (Extract Layers / SVG Tree)
// ============================================================================

function renderLeftSidebar(): string {
  const openCls = state.leftDrawerOpen ? "is-open" : "";
  if (state.activeModule === "extract") {
    const proj = state.project!;
    // Display top-most layer first
    const ordered = [...proj.layers].reverse();

    const rows = ordered
      .map((l) => {
        const selected = l.id === proj.selectedLayerId;
        const thumb = state.imageCache.get(l.path);
        const renaming = state.renamingLayerId === l.id;
        return `
          <div
            class="cf-layer-row ${selected ? "is-selected" : ""} ${!l.visible ? "is-hidden" : ""} ${l.locked ? "is-locked" : ""}"
            data-sel-layer="${esc(l.id)}"
          >
            <div class="cf-layer-thumb">
              ${thumb ? `<img src="${thumb}" alt="${esc(l.name)}" />` : ""}
            </div>
            <div class="cf-layer-meta">
              <div class="cf-layer-name-row">
                ${
                  renaming
                    ? `<input class="cf-layer-rename-input" data-rename-input="${esc(l.id)}" value="${esc(l.name)}" />`
                    : `<span class="cf-layer-name" data-rename-trigger="${esc(l.id)}" title="${t("双击重命名", "Double-click to rename")}">${esc(l.name)}</span>`
                }
                ${l.version > 1 ? `<span class="cf-layer-badge mono">v${l.version}</span>` : ""}
              </div>
              <div class="cf-layer-dims mono">${l.contentBox?.w ?? proj.canvasWidth}×${l.contentBox?.h ?? proj.canvasHeight}${l.isBackground ? " · BG" : ""}</div>
            </div>
            <div class="cf-layer-actions">
              <button class="cf-icon-btn" data-toggle-vis="${esc(l.id)}" title="${l.visible ? t("隐藏", "Hide") : t("显示", "Show")}">${l.visible ? ICONS.eye : ICONS.eyeOff}</button>
              <button class="cf-icon-btn" data-toggle-lock="${esc(l.id)}" title="${l.locked ? t("解锁", "Unlock") : t("锁定", "Lock")}">${l.locked ? ICONS.lock : ICONS.unlock}</button>
            </div>
          </div>
        `;
      })
      .join("");

    return `
      <aside class="cf-sidebar-left ${openCls}">
        <div class="cf-panel-head">
          <span class="cf-panel-title">Layers <span class="cf-count-chip mono">${proj.layers.length}</span></span>
          <div class="cf-panel-actions">
            <button class="cf-icon-btn" id="btn-open-intake" title="${t("重新拆解新图片", "Extract a new image")}">${ICONS.spark}</button>
          </div>
        </div>
        <div class="cf-layer-list">${rows}</div>
        <div class="cf-sidebar-foot">
          <button class="cf-btn" id="btn-add-layer">${ICONS.plus} ${t("添加图片层", "Add Layer")}</button>
          <input type="file" id="cf-add-layer-input" accept="image/*" style="display:none;" />
        </div>
      </aside>
    `;
  }

  // SVG Layer Tree
  const renderNodes = (nodes: SvgTreeNode[], depth = 0): string =>
    nodes
      .map((n) => {
        const sel = state.svgSelectedId === n.cfId;
        const tagCls = n.isText ? "is-text" : n.isImage ? "is-img" : "";
        const childrenHtml =
          n.children.length > 0 && !state.svgCollapsed.has(n.cfId)
            ? renderNodes(n.children, depth + 1)
            : "";

        if (depth === 0) {
          return `
            <div class="cf-layer-row ${sel ? "is-selected" : ""} ${!n.visible ? "is-hidden" : ""}" data-sel-svg="${esc(n.cfId)}">
              <span class="cf-node-tag mono ${tagCls}">${esc(n.tag)}</span>
              <div class="cf-layer-meta">
                <div class="cf-layer-name">${esc(n.label)}</div>
                ${n.children.length ? `<div class="cf-layer-dims mono">${n.children.length} sub-elements</div>` : ""}
              </div>
              <div class="cf-layer-actions">
                <button class="cf-icon-btn" data-svg-vis="${esc(n.cfId)}" title="${n.visible ? t("隐藏", "Hide") : t("显示", "Show")}">${n.visible ? ICONS.eye : ICONS.eyeOff}</button>
              </div>
            </div>
            ${childrenHtml}
          `;
        }

        return `
          <div class="cf-svg-tree-child ${sel ? "is-selected" : ""} ${!n.visible ? "is-hidden" : ""}" style="padding-left:${14 + depth * 12}px" data-sel-svg="${esc(n.cfId)}">
            <span class="cf-node-tag mono ${tagCls}">${esc(n.tag)}</span>
            <span class="cf-layer-name" style="flex:1;">${esc(n.label)}</span>
            <button class="cf-icon-btn" data-svg-vis="${esc(n.cfId)}" title="${n.visible ? t("隐藏", "Hide") : t("显示", "Show")}">${n.visible ? ICONS.eye : ICONS.eyeOff}</button>
          </div>
          ${childrenHtml}
        `;
      })
      .join("");

  return `
    <aside class="cf-sidebar-left ${openCls}">
      <div class="cf-panel-head">
        <span class="cf-panel-title">SVG Layers <span class="cf-count-chip mono">${state.svgTree.length}</span></span>
        <div class="cf-panel-actions">
          <button class="cf-icon-btn" id="btn-open-intake" title="${t("打开本地图片或 SVG", "Open local image or SVG")}">${ICONS.spark}</button>
        </div>
      </div>
      <div class="cf-layer-list">${renderNodes(state.svgTree)}</div>
      <div class="cf-sidebar-foot">
        <button class="cf-btn" id="btn-svg-add-text">${ICONS.plus} ${t("文字", "Text")}</button>
        <button class="cf-btn" id="btn-svg-add-img">${ICONS.plus} ${t("图片", "Image")}</button>
        <input type="file" id="cf-svg-img-input" accept="image/png,image/jpeg,image/webp,image/gif" style="display:none;" />
      </div>
    </aside>
  `;
}

// ============================================================================
// Center Stage — Extract Mode
// ============================================================================

function renderExtractStage(): string {
  const proj = state.project!;
  const sel = getSelectedLayer();
  const displayScale = computeDisplayScale();
  const artW = Math.round(proj.canvasWidth * displayScale);
  const artH = Math.round(proj.canvasHeight * displayScale);
  const polishedUrl = proj.polishedPath ? state.imageCache.get(proj.polishedPath) : null;

  const topBar = `
    <div class="cf-stage-top-bar">
      <div class="cf-zoom-group">
        <button class="cf-icon-btn" id="btn-zoom-out" title="${t("缩小", "Zoom out")}">−</button>
        <span class="cf-zoom-label mono" id="btn-zoom-fit" title="${t("重置适配视图", "Reset fit view")}">${state.fitMode ? "Fit" : `${Math.round(state.zoom * 100)}%`}</span>
        <button class="cf-icon-btn" id="btn-zoom-in" title="${t("放大", "Zoom in")}">+</button>
      </div>
      ${
        polishedUrl
          ? `
        <span class="cf-sep"></span>
        <div class="cf-seg">
          <button class="cf-seg-btn ${state.compareMode === "layers" ? "is-active" : ""}" data-cmp="layers">${t("分层编辑", "Layers")}</button>
          <button class="cf-seg-btn ${state.compareMode === "polished" ? "is-active" : ""}" data-cmp="polished">${t("Polish 融合", "Polished")}</button>
          <button class="cf-seg-btn ${state.compareMode === "split" ? "is-active" : ""}" data-cmp="split">${t("前后拉帘", "Split A/B")}</button>
        </div>
      `
          : ""
      }
    </div>
  `;

  const maskBar = state.maskMode
    ? `
    <div class="cf-mask-bar">
      <span style="font-size:11.5px;font-weight:600;color:var(--cf-accent-hover);">${t("蒙版涂抹模式", "Mask Inpaint Mode")}</span>
      <span class="mono" style="font-size:11px;color:var(--cf-text-2);">${t(`笔刷 ${state.maskBrushSize}px`, `Brush ${state.maskBrushSize}px`)}</span>
      <input type="range" id="rng-mask-brush" min="8" max="110" value="${state.maskBrushSize}" style="width:82px;" />
      <input type="text" id="inp-mask-prompt" class="cf-input" style="width:170px;height:24px;" value="${esc(state.maskPrompt)}" placeholder="${t("重绘指令（如：换成暖色金属灯罩）", "Inpaint instruction (e.g. warm brass lamp)…")}" />
      <button class="cf-btn" id="btn-mask-clear" style="height:24px;">${t("清空", "Clear")}</button>
      <button class="cf-btn cf-btn-primary" id="btn-mask-apply" style="height:24px;">${t("执行局部重绘", "Apply Inpaint")}</button>
      <button class="cf-icon-btn" id="btn-mask-exit" title="${t("退出蒙版模式", "Exit mask mode")}">${ICONS.close}</button>
    </div>
  `
    : "";

  let stageBody = "";

  if (proj.explodeMode) {
    // 3D Explode Isometric Stack!
    const visibleLayers = proj.layers.filter((l) => l.visible);
    const mid = (visibleLayers.length - 1) / 2;
    const slabs = visibleLayers
      .map((l, idx) => {
        const url = state.imageCache.get(l.path) || "";
        const z = (idx - mid) * proj.explodeDepth;
        const isSel = l.id === proj.selectedLayerId;
        return `
          <div
            class="cf-explode-slab ${isSel ? "is-selected" : ""}"
            data-sel-layer="${esc(l.id)}"
            style="transform: translateZ(${z}px); opacity: ${l.opacity};"
          >
            ${url ? `<img src="${url}" alt="${esc(l.name)}" style="transform:${layerTransformCss(l)};transform-origin:${layerOriginCss(l, proj.canvasWidth, proj.canvasHeight)};filter:${layerFilterCss(l)};" />` : ""}
            <span class="cf-explode-tag">${esc(l.name)}</span>
          </div>
        `;
      })
      .join("");

    stageBody = `
      <div class="cf-explode-scene" id="cf-explode-scene">
        <div
          class="cf-explode-stack"
          id="cf-explode-stack"
          style="width:${artW}px;height:${artH}px;transform:rotateX(${state.orbitX}deg) rotateY(${state.orbitY}deg);"
        >
          ${slabs}
        </div>
      </div>
    `;
  } else if (polishedUrl && state.compareMode === "polished") {
    stageBody = `
      <div class="cf-artboard-wrap" style="transform:translate(${state.panX}px,${state.panY}px);">
        <div class="cf-artboard" style="width:${artW}px;height:${artH}px;">
          <img src="${polishedUrl}" style="width:100%;height:100%;display:block;" alt="Polished" />
        </div>
      </div>
    `;
  } else if (polishedUrl && state.compareMode === "split") {
    const layersHtml = render2DLayersMarkup(proj, displayScale);
    const pct = Math.round(state.splitRatio * 100);
    stageBody = `
      <div class="cf-split-wrap" id="cf-split-wrap" style="width:${artW}px;height:${artH}px;">
        <div class="cf-artboard ${proj.canvasBg === "transparent" ? "is-checker" : ""}" style="width:${artW}px;height:${artH}px;background-color:${proj.canvasBg === "transparent" ? "transparent" : esc(safeCssColor(proj.canvasBg))};">
          ${layersHtml}
        </div>
        <div class="cf-split-after" id="cf-split-after" style="clip-path:inset(0 0 0 ${pct}%);">
          <img src="${polishedUrl}" style="width:${artW}px;height:${artH}px;display:block;" alt="Polished" />
        </div>
        <span class="cf-split-label left">${t("分层原图", "Layers")}</span>
        <span class="cf-split-label right">${t("Polish 融合", "Polished")}</span>
        <div class="cf-split-divider" id="cf-split-divider" style="left:${pct}%;">
          <div class="cf-split-knob">⇆</div>
        </div>
      </div>
    `;
  } else {
    // Interactive 2D Canvas with tight object selection box!
    const layersHtml = render2DLayersMarkup(proj, displayScale);
    let selBoxHtml = "";
    if (sel && sel.visible && !state.maskMode) {
      const box = sel.contentBox || { x: 0, y: 0, w: proj.canvasWidth, h: proj.canvasHeight };
      const bw = Math.max(24, box.w * displayScale);
      const bh = Math.max(24, box.h * displayScale);
      const bx = (box.x + sel.x) * displayScale;
      const by = (box.y + sel.y) * displayScale;
      const dispW = Math.round(box.w * sel.scale);
      const dispH = Math.round(box.h * sel.scale);
      const scalePct = Math.round(sel.scale * 100);

      selBoxHtml = `
        <div
          id="cf-selection-box"
          class="cf-selection-box ${sel.locked ? "is-locked" : ""}"
          style="left:${bx}px;top:${by}px;width:${bw}px;height:${bh}px;transform:rotate(${sel.rotation}deg) scale(${sel.scale});transform-origin:center center;"
        >
          ${
            sel.locked
              ? ""
              : `
            <span class="cf-rotate-stem"></span>
            <span class="cf-rotate-handle" data-handle="rotate" title="${t("拖动旋转", "Drag to rotate")}"></span>
            <span class="cf-handle nw" data-handle="nw"></span>
            <span class="cf-handle ne" data-handle="ne"></span>
            <span class="cf-handle sw" data-handle="sw"></span>
            <span class="cf-handle se" data-handle="se"></span>
          `
          }
          <span class="cf-dim-pill" id="cf-dim-pill">${dispW} × ${dispH} · ${scalePct}%</span>
        </div>
      `;
    }

    stageBody = `
      <div class="cf-artboard-wrap" style="transform:translate(${state.panX}px,${state.panY}px);">
        <div
          id="cf-artboard"
          class="cf-artboard ${proj.canvasBg === "transparent" ? "is-checker" : ""}"
          style="width:${artW}px;height:${artH}px;background-color:${proj.canvasBg === "transparent" ? "transparent" : esc(safeCssColor(proj.canvasBg))};"
        >
          ${layersHtml}
          ${state.maskMode ? `<canvas id="cf-mask-canvas" class="cf-mask-canvas" width="${artW}" height="${artH}"></canvas>` : ""}
        </div>
        ${selBoxHtml}
      </div>
    `;
  }

  const bottomDock = `
    <div class="cf-explode-dock">
      <div class="cf-seg">
        <button class="cf-seg-btn ${proj.explodeMode ? "is-active" : ""}" id="btn-mode-explode">Explode 3D</button>
        <button class="cf-seg-btn ${!proj.explodeMode ? "is-active" : ""}" id="btn-mode-2d">2D View</button>
      </div>
      ${
        proj.explodeMode
          ? `
        <div class="cf-depth-control">
          <span>Depth</span>
          <input type="range" id="rng-explode-depth" min="0" max="120" value="${proj.explodeDepth}" />
          <span class="mono" id="val-explode-depth">${proj.explodeDepth}px</span>
          <button class="cf-icon-btn" id="btn-reset-orbit" title="${t("重置 3D 视角", "Reset 3D orbit")}">${ICONS.reset}</button>
        </div>
      `
          : ""
      }
    </div>
  `;

  return `
    ${topBar}
    ${maskBar}
    <div class="cf-canvas-viewport" id="cf-canvas-viewport">
      ${stageBody}
    </div>
    ${bottomDock}
  `;
}

function render2DLayersMarkup(proj: Project, displayScale: number): string {
  return proj.layers
    .filter((l) => l.visible)
    .map((l) => {
      const url = state.imageCache.get(l.path) || "";
      const tx = l.x * displayScale;
      const ty = l.y * displayScale;
      const sx = l.scale * (l.flipX ? -1 : 1);
      const sy = l.scale * (l.flipY ? -1 : 1);
      return `
        <div
          class="cf-layer-node"
          data-canvas-layer="${esc(l.id)}"
          style="
            opacity:${l.opacity};
            transform:translate(${tx}px, ${ty}px) rotate(${l.rotation}deg) scale(${sx}, ${sy});
            transform-origin:${layerOriginCss(l, proj.canvasWidth, proj.canvasHeight)};
            filter:${layerFilterCss(l)};
          "
        >
          ${url ? `<img src="${url}" alt="${esc(l.name)}" />` : ""}
        </div>
      `;
    })
    .join("");
}

// ============================================================================
// Center Stage — SVG Editor Mode
// ============================================================================

function renderSvgStage(): string {
  const proj = state.project!;
  const displayScale = computeDisplayScale();
  const artW = Math.round(proj.canvasWidth * displayScale);
  const artH = Math.round(proj.canvasHeight * displayScale);
  const polishedUrl = proj.polishedPath ? state.imageCache.get(proj.polishedPath) : null;

  const topBar = `
    <div class="cf-stage-top-bar">
      <div class="cf-zoom-group">
        <button class="cf-icon-btn" id="btn-zoom-out" title="${t("缩小", "Zoom out")}">−</button>
        <span class="cf-zoom-label mono" id="btn-zoom-fit">${state.fitMode ? "Fit" : `${Math.round(state.zoom * 100)}%`}</span>
        <button class="cf-icon-btn" id="btn-zoom-in" title="${t("放大", "Zoom in")}">+</button>
      </div>
      <span class="cf-sep"></span>
      <div class="cf-seg">
        <button class="cf-seg-btn ${!state.svgExplode && state.compareMode === "layers" ? "is-active" : ""}" id="btn-svg-2d">${t("矢量编辑", "Vector Edit")}</button>
        <button class="cf-seg-btn ${state.svgExplode ? "is-active" : ""}" id="btn-svg-explode">${t("3D 拆层检视", "3D Explode")}</button>
        ${
          polishedUrl
            ? `<button class="cf-seg-btn ${!state.svgExplode && state.compareMode === "polished" ? "is-active" : ""}" data-cmp="polished">Polish</button>`
            : ""
        }
      </div>
      ${
        state.svgExplode
          ? `<input type="range" id="rng-svg-depth" min="0" max="110" value="${state.svgExplodeDepth}" style="width:76px;" title="${t("SVG 3D 纵深", "SVG 3D Depth")}" />`
          : ""
      }
    </div>
  `;

  let bodyHtml = "";
  if (state.svgExplode && state.svgDocEl) {
    // Render safe placeholder slabs; actual sanitized SVG nodes are mounted via cloneNode(true) in mountExplodeSvgSlabs()!
    const topGroups = Array.from(state.svgDocEl.children).filter(
      (c) =>
        EDITABLE_SVG_TAGS.has(svgLocalName(c)) &&
        (c as SVGElement).style?.display !== "none" &&
        c.getAttribute("display") !== "none"
    );
    const mid = (topGroups.length - 1) / 2;
    const slabs = topGroups
      .map((g, idx) => {
        const cfId = g.getAttribute("data-cf-node") || "";
        const label = g.getAttribute("id") || svgLocalName(g);
        const z = (idx - mid) * state.svgExplodeDepth;
        return `
          <div
            class="cf-explode-slab ${state.svgSelectedId === cfId ? "is-selected" : ""}"
            data-sel-svg="${esc(cfId)}"
            data-explode-slab-idx="${idx}"
            style="transform:translateZ(${z}px);"
          >
            <div class="cf-explode-slab-host" style="width:100%;height:100%;"></div>
            <span class="cf-explode-tag">${esc(label)}</span>
          </div>
        `;
      })
      .join("");

    bodyHtml = `
      <div class="cf-explode-scene" id="cf-explode-scene">
        <div
          class="cf-explode-stack"
          id="cf-explode-stack"
          style="width:${artW}px;height:${artH}px;transform:rotateX(${state.orbitX}deg) rotateY(${state.orbitY}deg);"
        >
          ${slabs}
        </div>
      </div>
    `;
  } else if (polishedUrl && state.compareMode === "polished") {
    bodyHtml = `
      <div class="cf-artboard" style="width:${artW}px;height:${artH}px;">
        <img src="${polishedUrl}" style="width:100%;height:100%;display:block;" alt="Polished SVG" />
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="cf-artboard-wrap" style="transform:translate(${state.panX}px,${state.panY}px);">
        <div class="cf-artboard is-checker" id="cf-svg-artboard" style="width:${artW}px;height:${artH}px;">
          <div class="cf-svg-host" id="cf-svg-host"></div>
          <div id="cf-svg-sel-overlay" style="display:none;"></div>
        </div>
      </div>
    `;
  }

  const promptDock = `
    <div class="cf-prompt-dock">
      <div class="cf-prompt-row">
        <textarea
          id="cf-svg-prompt"
          class="cf-prompt-textarea"
          rows="1"
          placeholder="${t("输入新提示词生成可编辑分层 SVG（支持直接双击画布文字实时改字）…", "Prompt a new editable layered SVG (double-click canvas text to edit live)…")}"
        >${esc(state.svgPromptInput)}</textarea>
        <button class="cf-btn cf-btn-primary" id="btn-svg-create" style="height:36px;padding:0 14px;">
          ${ICONS.spark} Create
        </button>
      </div>
      <div class="cf-prompt-controls">
        <div class="cf-prompt-meta">
          <button class="cf-chip ${!state.svgUseSourceImage ? "is-active" : ""}" id="btn-svg-mode-text">${t("文生分层 SVG", "Text to SVG")}</button>
          <button class="cf-chip ${state.svgUseSourceImage ? "is-active" : ""}" id="btn-svg-mode-img" ${!state.stagedImagePath && !proj.sourceImagePath ? "disabled" : ""}>${t("当前图转 SVG", "Image to SVG")}</button>
          <select id="sel-dock-ar" class="cf-select">
            ${["16:9", "9:16", "1:1", "4:3", "3:4", "5:2", "auto"]
              .map((ar) => `<option value="${ar}" ${state.svgAspectRatio === ar ? "selected" : ""}>${ar}</option>`)
              .join("")}
          </select>
          <select id="sel-dock-size" class="cf-select">
            <option value="2K" ${state.svgImageSize === "2K" ? "selected" : ""}>2K</option>
            <option value="1K" ${state.svgImageSize === "1K" ? "selected" : ""}>1K</option>
          </select>
        </div>
        <span style="font-size:10.5px;color:var(--cf-text-3);">${t("提示：单击选中元素拖动 · 双击文字直接改字", "Tip: Click to drag any element · Double-click text to edit live")}</span>
      </div>
    </div>
  `;

  return `
    ${topBar}
    <div class="cf-canvas-viewport" id="cf-canvas-viewport" style="padding-bottom:124px;">
      ${bodyHtml}
    </div>
    ${promptDock}
  `;
}

function mountExplodeSvgSlabs() {
  if (!state.svgDocEl || !state.project) return;
  const vb = state.svgDocEl.getAttribute("viewBox") || `0 0 ${state.project.canvasWidth} ${state.project.canvasHeight}`;
  const defsEls = findSvgElementsByLocal(state.svgDocEl, "defs");
  const topGroups = Array.from(state.svgDocEl.children).filter(
    (c) =>
      EDITABLE_SVG_TAGS.has(svgLocalName(c)) &&
      (c as SVGElement).style?.display !== "none" &&
      c.getAttribute("display") !== "none"
  );
  topGroups.forEach((g, idx) => {
    const slab = document.querySelector(`[data-explode-slab-idx="${idx}"] .cf-explode-slab-host`);
    if (!slab) return;
    slab.innerHTML = "";
    const svgWrap = document.createElementNS(SVG_NS, "svg");
    svgWrap.setAttribute("viewBox", vb);
    svgWrap.setAttribute("width", "100%");
    svgWrap.setAttribute("height", "100%");
    for (const d of defsEls) svgWrap.appendChild(document.importNode(d, true));
    svgWrap.appendChild(document.importNode(g, true));
    sanitizeSvgElement(svgWrap);
    slab.appendChild(svgWrap);
  });
}

function mountLiveSvgIntoHost() {
  const host = document.getElementById("cf-svg-host");
  if (!host || !state.svgDocEl || state.svgDocProjectId !== state.project?.id) return;
  // Append the SAME adopted state.svgDocEl instance directly (NEVER importNode/clone!)
  // so async image hydration callbacks AND active SVG pointer drags keep exact DOM node identity!
  if (state.svgDocEl.parentNode !== host) {
    host.innerHTML = "";
    host.appendChild(state.svgDocEl);
  }
  updateSvgSelectionOverlay();
}

function updateSvgSelectionOverlay() {
  const overlay = document.getElementById("cf-svg-sel-overlay");
  const artboard = document.getElementById("cf-svg-artboard");
  if (!overlay || !artboard) return;
  const selEl = getSelectedSvgElement();
  if (!selEl) {
    overlay.style.display = "none";
    return;
  }
  const elRect = selEl.getBoundingClientRect();
  const abRect = artboard.getBoundingClientRect();
  if (elRect.width < 1 && elRect.height < 1) {
    overlay.style.display = "none";
    return;
  }
  const left = elRect.left - abRect.left;
  const top = elRect.top - abRect.top;
  overlay.style.display = "block";
  overlay.style.position = "absolute";
  overlay.style.left = `${left - 2}px`;
  overlay.style.top = `${top - 2}px`;
  overlay.style.width = `${elRect.width + 4}px`;
  overlay.style.height = `${elRect.height + 4}px`;
  overlay.style.border = "1.5px solid var(--cf-accent)";
  overlay.style.boxShadow = "0 0 0 1px rgba(0,0,0,0.5)";
  overlay.style.pointerEvents = "none";
  overlay.style.zIndex = "21";
  overlay.innerHTML = `<span class="cf-dim-pill">${esc(svgLocalName(selEl))}${selEl.getAttribute("id") ? ` · ${esc(selEl.getAttribute("id"))}` : ""}</span>`;
}

// ============================================================================
// Right Inspector (Extract & SVG Modes)
// ============================================================================

function renderRightInspector(): string {
  const openCls = state.rightDrawerOpen ? "is-open" : "";
  if (state.activeModule === "extract") {
    const proj = state.project!;
    const layer = getSelectedLayer();

    const body = layer
      ? `
      <div class="cf-insp-section">
        <div class="cf-insp-label">
          <span>${t("单层 AI 精修", "AI Layer Edit")} · ${esc(layer.name)}</span>
          ${layer.history?.length ? `<button class="cf-chip" id="btn-layer-revert" style="height:20px;font-size:10px;">${t(`撤销 v${layer.version - 1}`, `Revert v${layer.version - 1}`)}</button>` : ""}
        </div>
        <div class="cf-ai-prompt-box">
          <textarea id="inp-layer-prompt" class="cf-ai-textarea" placeholder="${esc(t(`仅修改「${layer.name}」：例如「改成磨砂陶瓷质感 / 暖金色光线」…`, `Edit only '${layer.name}': e.g. matte ceramic texture or warm golden rim light…`))}">${esc(state.layerEditPrompt)}</textarea>
          <button class="cf-btn cf-btn-primary" id="btn-layer-prompt-edit" style="width:100%;">
            ${ICONS.spark} ${t("Prompt 精修当前层", "AI Edit Selected Layer")}
          </button>
        </div>
        <div class="cf-chip-row">
          <button class="cf-chip" id="btn-layer-upscale-2k">${t("超分 2K", "Upscale 2K")}</button>
          <button class="cf-chip" id="btn-layer-upscale-4k">${t("超分 4K", "Upscale 4K")}</button>
          <button class="cf-chip" id="btn-layer-upscale-8k">${t("超分 8K", "Upscale 8K")}</button>
          <button class="cf-chip" id="btn-layer-cutout">${t("RGBA 精细抠图", "RGBA Cutout")}</button>
          <button class="cf-chip ${state.maskMode ? "is-active" : ""}" id="btn-layer-mask">${t("蒙版局部重绘", "Mask Inpaint")}</button>
          <button class="cf-chip ${state.showOutpaintPanel ? "is-active" : ""}" id="btn-layer-outpaint-toggle">${t("Outpaint 扩图", "Outpaint")}</button>
          <button class="cf-chip ${state.showCropPanel ? "is-active" : ""}" id="btn-layer-crop-toggle">${t("Crop 裁剪", "Crop")}</button>
          <button class="cf-chip" id="btn-layer-replace">${t("替换图片", "Replace")}</button>
          <input type="file" id="cf-replace-layer-input" accept="image/*" style="display:none;" />
        </div>
        ${
          state.showOutpaintPanel
            ? `
          <div style="padding:8px;border-radius:var(--cf-r);background:var(--cf-raised);border:1px solid var(--cf-line-strong);display:flex;flex-direction:column;gap:6px;">
            <div class="cf-grid-2">
              <label class="cf-field">
                <span class="cf-field-label">${t("目标画幅", "Target Ratio")}</span>
                <select id="sel-outpaint-ar" class="cf-select" style="height:26px;">
                  ${["16:9", "9:16", "1:1", "4:3", "3:4", "5:2"]
                    .map((ar) => `<option value="${ar}" ${state.outpaintAr === ar ? "selected" : ""}>${ar}</option>`)
                    .join("")}
                </select>
              </label>
              <label class="cf-field">
                <span class="cf-field-label">${t("扩展方向", "Direction")}</span>
                <select id="sel-outpaint-dir" class="cf-select" style="height:26px;">
                  ${[
                    ["all", t("四周均衡", "All Sides")],
                    ["left", t("向左扩", "Left")],
                    ["right", t("向右扩", "Right")],
                    ["top", t("向上扩", "Top")],
                    ["bottom", t("向下扩", "Bottom")],
                  ]
                    .map(([v, lbl]) => `<option value="${v}" ${state.outpaintDir === v ? "selected" : ""}>${lbl}</option>`)
                    .join("")}
                </select>
              </label>
            </div>
            <button class="cf-btn cf-btn-primary" id="btn-layer-outpaint-run" style="height:26px;">${ICONS.spark} ${t("执行 Outpaint 扩图", "Run Outpaint")}</button>
          </div>
        `
            : ""
        }
        ${
          state.showCropPanel
            ? `
          <div style="padding:8px;border-radius:var(--cf-r);background:var(--cf-raised);border:1px solid var(--cf-line-strong);display:flex;flex-direction:column;gap:6px;">
            <label class="cf-field">
              <span class="cf-field-label">${t("裁剪比例预设（基于图层主体中心）", "Crop Preset (centered on subject)")}</span>
              <select id="sel-crop-ratio" class="cf-select" style="height:26px;">
                <option value="tight" ${state.cropRatio === "tight" ? "selected" : ""}>${t("紧致裁切透明边 (Tight ContentBox)", "Trim Alpha Bounds (Tight)")}</option>
                <option value="1:1" ${state.cropRatio === "1:1" ? "selected" : ""}>${t("1:1 居中正方形", "1:1 Square")}</option>
                <option value="16:9" ${state.cropRatio === "16:9" ? "selected" : ""}>${t("16:9 宽屏裁剪", "16:9 Widescreen")}</option>
                <option value="4:3" ${state.cropRatio === "4:3" ? "selected" : ""}>${t("4:3 经典比例", "4:3 Classic")}</option>
                <option value="9:16" ${state.cropRatio === "9:16" ? "selected" : ""}>${t("9:16 竖屏裁剪", "9:16 Portrait")}</option>
              </select>
            </label>
            <button class="cf-btn cf-btn-primary" id="btn-layer-crop-run" style="height:26px;">${t("应用裁剪（可撤销）", "Apply Crop (Undoable)")}</button>
          </div>
        `
            : ""
        }
      </div>

      <div class="cf-insp-section">
        <div class="cf-insp-label"><span>${t("排列与变换", "Arrange & Transform")}</span></div>
        <div class="cf-arrange-row">
          <button class="cf-arrange-btn" id="btn-arr-up" title="${t("上移一层", "Bring forward")}">↑</button>
          <button class="cf-arrange-btn" id="btn-arr-down" title="${t("下移一层", "Send backward")}">↓</button>
          <button class="cf-arrange-btn" id="btn-arr-fliph" title="${t("水平镜像", "Flip horizontal")}">⇄</button>
          <button class="cf-arrange-btn" id="btn-arr-flipv" title="${t("垂直镜像", "Flip vertical")}">⇅</button>
          <button class="cf-arrange-btn" id="btn-arr-reset" title="${t("重置位置缩放", "Reset transform")}">${ICONS.reset}</button>
        </div>
        <div class="cf-grid-2">
          <label class="cf-field">
            <span class="cf-field-label">Position X (px)</span>
            <input type="number" class="cf-input mono" id="inp-x" value="${Math.round(layer.x)}" />
          </label>
          <label class="cf-field">
            <span class="cf-field-label">Position Y (px)</span>
            <input type="number" class="cf-input mono" id="inp-y" value="${Math.round(layer.y)}" />
          </label>
        </div>
        ${renderSlider("scale", "Scale", Math.round(layer.scale * 100), 10, 300, 1, "%")}
        ${renderSlider("rotation", "Rotation", Math.round(layer.rotation), -180, 180, 1, "°")}
        ${renderSlider("opacity", "Opacity", Math.round(layer.opacity * 100), 0, 100, 1, "%")}
        ${renderSlider("feather", t("Feather 羽化", "Feather"), Math.round(layer.feather), 0, 40, 1, "px")}
      </div>

      <div class="cf-insp-section">
        <div class="cf-insp-label"><span>${t("色彩与滤镜", "Color & Filters")}</span></div>
        ${renderSlider("brightness", "Brightness", Math.round(layer.brightness * 100), 20, 200, 1, "%")}
        ${renderSlider("contrast", "Contrast", Math.round(layer.contrast * 100), 20, 200, 1, "%")}
        ${renderSlider("saturation", "Saturation", Math.round(layer.saturation * 100), 0, 200, 1, "%")}
        ${renderSlider("blur", "Blur", Math.round(layer.blur), 0, 20, 1, "px")}
      </div>

      <div class="cf-insp-section">
        <div class="cf-insp-label"><span>${t("画布背景", "Canvas Backdrop")}</span></div>
        <div class="cf-color-row">
          <input type="color" id="inp-canvas-bg" class="cf-color-swatch" value="${proj.canvasBg === "transparent" ? "#0d0e12" : esc(proj.canvasBg)}" />
          <input type="text" id="inp-canvas-hex" class="cf-input mono" value="${esc(proj.canvasBg)}" />
          <button class="cf-chip ${proj.canvasBg === "transparent" ? "is-active" : ""}" id="btn-canvas-trans">${t("透明", "Alpha")}</button>
        </div>
      </div>
    `
      : `<div style="padding:20px;color:var(--cf-text-3);text-align:center;">${t("点击左侧图层查看属性", "Select a layer on the left to inspect properties")}</div>`;

    return `
      <aside class="cf-sidebar-right ${openCls}">
        <div class="cf-panel-head">
          <span class="cf-panel-title">Inspector</span>
          ${layer && !layer.isBackground ? `<button class="cf-icon-btn" id="btn-del-layer" title="${t("删除当前图层", "Delete selected layer")}">${ICONS.trash}</button>` : ""}
        </div>
        <div class="cf-insp-scroll">${body}</div>
        <div class="cf-insp-footer">
          <button class="cf-btn cf-btn-amber" id="btn-polish" title="${t("用 Nano Banana 3 统一光影与阴影融合", "Harmonize ambient lighting & contact shadows with Nano Banana 3")}">${ICONS.spark} Polish</button>
          <button class="cf-btn cf-btn-primary" id="btn-open-export">${ICONS.download} Export</button>
        </div>
      </aside>
    `;
  }

  // SVG Inspector
  const selEl = getSelectedSvgElement();
  let svgBody = `<div style="padding:24px 12px;color:var(--cf-text-3);text-align:center;">${t("单击画布上的任意文字、图形或图层组进行编辑；双击文字可直接改字。", "Click any text, shape, or group on the canvas to edit; double-click text to edit inline.")}</div>`;

  if (selEl) {
    const tag = svgLocalName(selEl);
    const isText = tag === "text";
    const tf = getSvgNodeTransform(selEl);
    const opacity = Math.round((parseFloat(selEl.getAttribute("opacity") || selEl.style.opacity || "1") || 1) * 100);
    const blend = selEl.style.mixBlendMode || "normal";
    const fillAttr = selEl.getAttribute("fill") || "#1f1c1a";
    const fillHex = /^#[0-9a-fA-F]{6}$/.test(fillAttr) ? fillAttr : "#1f1c1a";

    const fontSize = parseFloat(selEl.getAttribute("font-size") || "32") || 32;
    const fontWeight = selEl.getAttribute("font-weight") || "700";
    const letterSpacing = parseFloat(selEl.getAttribute("letter-spacing") || "0") || 0;
    const fontFamily = selEl.getAttribute("font-family") || "sans-serif";
    const hasEmbeddedImage = tag === "image" || findSvgElementsByLocal(selEl, "image").some((el) => !isInsideDefsEl(el));
    const fBright = Number(selEl.getAttribute("data-cf-f-bright") || "100");
    const fContrast = Number(selEl.getAttribute("data-cf-f-contrast") || "100");
    const fSat = Number(selEl.getAttribute("data-cf-f-sat") || "100");
    const fBlur = Number(selEl.getAttribute("data-cf-f-blur") || "0");

    svgBody = `
      ${
        hasEmbeddedImage
          ? `
        <div class="cf-insp-section">
          <div class="cf-insp-label"><span>${t("内嵌图片层 AI 精修 (NB3)", "Embedded Image AI Edit (NB3)")}</span></div>
          <div class="cf-ai-prompt-box">
            <textarea id="inp-svg-img-prompt" class="cf-ai-textarea" placeholder="${t("仅重绘/调光此 SVG 内嵌底图，文字与矢量节点保持不动…", "Restyle or relight only this embedded image while keeping all vector text intact…")}">${esc(state.svgImgPrompt)}</textarea>
            <div class="cf-chip-row">
              <button class="cf-btn cf-btn-primary" id="btn-svg-img-edit" style="flex:1;height:26px;">${ICONS.spark} ${t("Prompt 精修", "AI Edit")}</button>
              <button class="cf-chip" id="btn-svg-img-cutout">${t("抠图 Cutout", "Cutout")}</button>
              <button class="cf-chip" id="btn-svg-img-outpaint">${t("扩图 Outpaint", "Outpaint")}</button>
            </div>
          </div>
        </div>
      `
          : ""
      }
      ${
        isText
          ? `
        <div class="cf-insp-section">
          <div class="cf-insp-label"><span>${t("实时文字内容 (&lt;text&gt;)", "Live Text Content (&lt;text&gt;)")}</span></div>
          <textarea id="inp-svg-text" class="cf-ai-textarea" style="min-height:58px;">${esc(selEl.textContent || "")}</textarea>
          <div class="cf-grid-2">
            <label class="cf-field">
              <span class="cf-field-label">${t("字号 (px)", "Font Size (px)")}</span>
              <input type="number" class="cf-input mono" id="inp-svg-fsize" value="${fontSize}" min="6" max="300" />
            </label>
            <label class="cf-field">
              <span class="cf-field-label">${t("字重", "Weight")}</span>
              <select class="cf-select" id="sel-svg-fweight" style="height:30px;">
                ${["400", "500", "600", "700", "800", "900"]
                  .map((w) => `<option value="${w}" ${String(fontWeight) === w ? "selected" : ""}>${w}</option>`)
                  .join("")}
              </select>
            </label>
          </div>
          <div class="cf-grid-2">
            <label class="cf-field">
              <span class="cf-field-label">${t("字距 (px)", "Tracking (px)")}</span>
              <input type="number" step="0.5" class="cf-input mono" id="inp-svg-ls" value="${letterSpacing}" />
            </label>
            <label class="cf-field">
              <span class="cf-field-label">${t("文字颜色", "Fill Color")}</span>
              <div class="cf-color-row">
                <input type="color" id="inp-svg-fill" class="cf-color-swatch" value="${esc(fillHex)}" />
                <input type="text" id="inp-svg-fill-hex" class="cf-input mono" value="${esc(fillAttr)}" />
              </div>
            </label>
          </div>
          <label class="cf-field">
            <span class="cf-field-label">${t("字体 Font Family", "Font Family")}</span>
            <input type="text" class="cf-input" id="inp-svg-ffam" value="${esc(fontFamily)}" />
          </label>
        </div>
      `
          : `
        <div class="cf-insp-section">
          <div class="cf-insp-label"><span>${t("外观样式", "Appearance")} (&lt;${esc(tag)}&gt;)</span></div>
          ${
            tag !== "image" && tag !== "g"
              ? `
            <div class="cf-color-row">
              <input type="color" id="inp-svg-fill" class="cf-color-swatch" value="${esc(fillHex)}" />
              <input type="text" id="inp-svg-fill-hex" class="cf-input mono" value="${esc(fillAttr)}" />
            </div>
          `
              : ""
          }
          <label class="cf-field">
            <span class="cf-field-label">${t("混合模式 Blend Mode", "Blend Mode")}</span>
            <select class="cf-select" id="sel-svg-blend" style="height:30px;">
              ${["normal", "multiply", "screen", "overlay", "darken", "lighten"]
                .map((m) => `<option value="${m}" ${blend === m ? "selected" : ""}>${m}</option>`)
                .join("")}
            </select>
          </label>
        </div>
      `
      }

      <div class="cf-insp-section">
        <div class="cf-insp-label">
          <span>${t("节点变换", "Node Transform")}</span>
          <button class="cf-icon-btn" id="btn-svg-reset-tf" title="${t("重置变换", "Reset transform")}">${ICONS.reset}</button>
        </div>
        <div class="cf-grid-2">
          <label class="cf-field">
            <span class="cf-field-label">Offset X</span>
            <input type="number" class="cf-input mono" id="inp-svg-tx" value="${Math.round(tf.tx)}" />
          </label>
          <label class="cf-field">
            <span class="cf-field-label">Offset Y</span>
            <input type="number" class="cf-input mono" id="inp-svg-ty" value="${Math.round(tf.ty)}" />
          </label>
        </div>
        ${renderSvgSlider("svg-scale", "Scale", Math.round(tf.scale * 100), 15, 250, "%")}
        ${renderSvgSlider("svg-rot", "Rotation", Math.round(tf.rotate), -180, 180, "°")}
        ${renderSvgSlider("svg-opacity", "Opacity", opacity, 0, 100, "%")}
      </div>

      <div class="cf-insp-section">
        <div class="cf-insp-label"><span>${t("滤镜与色彩 (CSS Filter)", "Color & Filters (CSS)")}</span></div>
        ${renderSvgSlider("svg-fbright", "Brightness", fBright, 20, 200, "%")}
        ${renderSvgSlider("svg-fcontrast", "Contrast", fContrast, 20, 200, "%")}
        ${renderSvgSlider("svg-fsat", "Saturation", fSat, 0, 200, "%")}
        ${renderSvgSlider("svg-fblur", "Blur", fBlur, 0, 16, "px")}
      </div>
    `;
  }

  return `
    <aside class="cf-sidebar-right ${openCls}">
      <div class="cf-panel-head">
        <span class="cf-panel-title">SVG Inspector</span>
        ${selEl ? `<button class="cf-icon-btn" id="btn-svg-del" title="${t("删除选中元素", "Delete selected element")}">${ICONS.trash}</button>` : ""}
      </div>
      <div class="cf-insp-scroll">${svgBody}</div>
      <div class="cf-insp-footer">
        <button class="cf-btn cf-btn-amber" id="btn-polish">${ICONS.spark} Polish</button>
        <button class="cf-btn cf-btn-primary" id="btn-open-export">${ICONS.download} Export</button>
      </div>
    </aside>
  `;
}

function renderSlider(key: string, label: string, val: number, min: number, max: number, step: number, unit: string): string {
  return `
    <div class="cf-slider-row">
      <div class="cf-slider-head">
        <span>${label}</span>
        <span class="cf-slider-val" id="val-${key}">${val}${unit}</span>
      </div>
      <input type="range" data-layer-slider="${key}" data-unit="${unit}" min="${min}" max="${max}" step="${step}" value="${val}" />
    </div>
  `;
}

function renderSvgSlider(id: string, label: string, val: number, min: number, max: number, unit: string): string {
  return `
    <div class="cf-slider-row">
      <div class="cf-slider-head">
        <span>${label}</span>
        <span class="cf-slider-val" id="val-${id}">${val}${unit}</span>
      </div>
      <input type="range" id="rng-${id}" min="${min}" max="${max}" value="${val}" />
    </div>
  `;
}

function renderProgressHud(): string {
  if (!state.busy) return "";
  const audioModel = state.busy.title.match(/Lyria (?:4|3\.5)|Flow Music|Gemini 3\.8 Flash TTS/i)?.[0];
  return `
    <div class="cf-progress-hud">
      <div class="cf-progress-card">
        <div class="cf-progress-top">
          <span class="cf-model-pill">${esc(state.busy.label || audioModel || (/\bFlow\b/.test(state.busy.title) ? "Google Flow" : state.apiStatus.model))}</span>
          <span class="mono" id="cf-hud-elapsed" style="font-size:12px;color:var(--cf-amber);">${formatTimer(Date.now() - state.busy.startedAt)}</span>
        </div>
        <div class="cf-progress-title">${esc(state.busy.title)}</div>
        <div class="cf-progress-sub" id="cf-hud-sub">${esc(state.busy.subtitle)}</div>
        <div class="cf-progress-bar"></div>
        <div style="display:flex;justify-content:flex-end;margin-top:4px;">
          <button class="cf-btn cf-btn-ghost" id="btn-hud-cancel" style="height:26px;font-size:11px;">${t("取消等待", "Cancel")}</button>
        </div>
      </div>
    </div>
  `;
}

// ============================================================================
// Modals (Settings, Export, Roadmap, Quick Intake)
// ============================================================================

function renderModal() {
  const host = document.getElementById("modal-root");
  if (!host) return;
  if (!state.modal) {
    updates.dismiss();
    host.innerHTML = "";
    return;
  }

  let content = "";

  if (state.modal.kind === "flowStudio") {
    content = studio.modal(ICONS.close);
  } else if (state.modal.kind === "flowTasks") {
    content = taskModal(state.modal.data, !!state.modal.failed, esc, ICONS.close);
  } else if (state.modal.kind === "account") {
    content = google.modal(ICONS.close);
  } else if (state.modal.kind === "settings") {
    const rh = state.runtimeHealth;
    const depBlock = rh
      ? `
        <div style="border-top:1px solid var(--cf-line);padding-top:10px;display:flex;flex-direction:column;gap:5px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span style="font-size:11px;font-weight:600;color:var(--cf-text-2);">${t("本机媒体运行环境探测", "Local Media Runtime Health")}</span>
            <button class="cf-chip" id="btn-refresh-runtime" style="height:22px;padding:0 8px;font-size:10.5px;">${t("重新检测", "Re-check")}</button>
          </div>
          <div class="mono" style="font-size:10.5px;color:var(--cf-text-2);line-height:1.65;">
            Node.js: <strong>v${esc(rh.nodeVersion)}</strong>${rh.nodeSupported ? "" : rh.platform === "linux" ? t(" (需 ≥22 且支持 WebSocket)", " (need ≥22 with WebSocket)") : t(" (需 ≥20)", " (need ≥20)")} ·
            Python/Pillow: <strong>${rh.pillowSupported ? `v${esc(rh.pillowVersion)}` : rh.hasPillow ? `v${esc(rh.pillowVersion)}${t(" (需 ≥9.1)", " (need ≥9.1)")}` : t("缺失", "Missing")}</strong><br/>
            FFmpeg: <strong>${rh.ffmpegPath ? t("已就绪", "Ready") : t("未检测到", "Not found")}</strong> ·
            ${t("Chrome (SVG 栅格)", "Chrome (SVG Raster)")}: <strong>${rh.chromePath ? t("已就绪", "Ready") : t("未检测到", "Not found")}</strong>
          </div>
        </div>
      `
      : "";
    const vtx = state.apiStatus.vertex || {
      ready: false,
      hasAdcFile: false,
      hasUsableCredential: false,
      credentialType: "",
      accountHint: "",
      projectId: "",
      location: "global",
      gcloudAvailable: false,
      warning: "",
    };
    const curAuthMode = state.apiStatus.authMode || "auto";
    content = `
      <div class="cf-modal" style="width:min(560px,100%);">
        <div class="cf-modal-head">
          <h3 class="cf-modal-title">${t("设置", "Settings")}</h3>
          <button class="cf-icon-btn" id="btn-close-modal">${ICONS.close}</button>
        </div>
        <section id="cf-update" class="cf-update" aria-live="polite">${updates.body()}</section>
        <section class="cf-update" id="cf-diagnostics">
          <div>${t("复制上次检测的环境和连接状态。不会上传账号、路径、提示词或密钥。","Copy the last environment and connection checks. Account details, paths, prompts and keys are excluded. Nothing is uploaded.")}</div>
          <button type="button" class="cf-chip" id="btn-cf-diagnostics">${t("复制诊断信息","Copy diagnostics")}</button>
          <span role="status"></span><textarea readonly hidden class="mono" rows="8" aria-label="${t("诊断信息","Diagnostics")}"></textarea>
        </section>
        <section id="cf-settings-api" style="display:flex;flex-direction:column;gap:10px;">
        <strong>${t("AI 生成服务", "AI generation settings")}</strong>
        <div style="font-size:12px;color:var(--cf-text-2);">
          ${t("当前生效通道", "Active Channel")}: <strong>${state.apiStatus.effectiveAuthMode === "vertex_adc" ? "Vertex AI (ADC)" : "Gemini API Key"}</strong> (${state.apiStatus.configured ? t("已就绪", "Ready") : (state.apiStatus as any).baseUrlInvalid ? t("已暂停（Base URL 无效）", "Paused (Invalid Base URL)") : t("未配置", "Unconfigured")} · ${t("来源", "Source")}: <span class="mono">${esc(state.apiStatus.source)}</span>)<br/>
          ${t("原生视频", "Native Video")}: <strong>${esc(state.apiStatus.omniVideoModel || "gemini-omni-1.2-flash")}</strong> ·
          Veo: <strong>${(state.apiStatus as any).veoConfigured ? esc(state.apiStatus.veoModel) : t("未配置", "Unconfigured")}</strong><br/>
          ${t("使用会员积分时，点顶栏的 Google Flow 即可。这里的 API 服务单独计费。", "Use Google Flow in the header for membership credits. The APIs here are billed separately.")}
        </div>
        <label class="cf-field">
          <span class="cf-field-label">${t("生成服务", "Generation service")}</span>
          <select id="sel-cfg-auth-mode" class="cf-select">
            <option value="auto" ${curAuthMode === "auto" ? "selected" : ""}>${t("自动（优先 Gemini API Key，其次 Vertex AI）", "Auto (Gemini API key, then Vertex AI)")}</option>
            <option value="api_key" ${curAuthMode === "api_key" ? "selected" : ""}>${t("Gemini API Key（AI Studio / 自定义兼容网关）", "Gemini API Key (AI Studio / Custom Compatible Gateway)")}</option>
            <option value="vertex_adc" ${curAuthMode === "vertex_adc" ? "selected" : ""}>${t("Vertex AI（Google Cloud ADC）", "Vertex AI (Google Cloud ADC)")}</option>
          </select>
        </label>
        <div style="padding:10px 12px;border-radius:10px;background:var(--cf-raised);border:1px solid var(--cf-line-strong);display:flex;flex-direction:column;gap:8px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div style="font-size:11.5px;font-weight:600;color:var(--cf-text-1);">
              Vertex AI (ADC) ·
              <span style="color:${vtx.ready ? "var(--cf-amber)" : "var(--cf-text-3)"};">${vtx.ready ? `${t("已就绪", "Ready")}${vtx.accountHint ? ` (${esc(vtx.accountHint)})` : ""}` : vtx.hasUsableCredential ? t("已检测到 ADC，待填 Project ID", "ADC found — enter Project ID") : t("未检测到本机 ADC", "No local ADC found")}</span>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button class="cf-chip" id="btn-cfg-vertex-login" ${!vtx.gcloudAvailable ? `title="${t("未检测到 gcloud CLI", "gcloud CLI not detected")}"` : ""}>${t("连接 Vertex AI (ADC)", "Connect Vertex AI (ADC)")}</button>
              <button class="cf-chip" id="btn-cfg-vertex-refresh">${t("刷新状态", "Refresh")}</button>
            </div>
          </div>
          ${
            vtx.warning
              ? `<div style="font-size:11px;color:var(--cf-text-2);">${esc(vtx.warning)}</div>`
              : `<div style="font-size:11px;color:var(--cf-text-3);">${t(
                  `走官方 Google Cloud OAuth2（<span class="mono">gcloud auth application-default login</span>），免贴 API Key，可直接消费 GCP 账单/赠金并原生解锁 Vertex <strong>Veo 3.1 GA</strong>（<span class="mono">veo-3.1-generate-001</span>）。`,
                  `Uses official Google Cloud OAuth2 (<span class="mono">gcloud auth application-default login</span>) with zero API key needed, billing directly to GCP and unlocking Vertex <strong>Veo 3.1 GA</strong> (<span class="mono">veo-3.1-generate-001</span>).`
                )}</div>`
          }
          <div class="cf-grid-2">
            <label class="cf-field">
              <span class="cf-field-label">${t("Vertex Project ID（留空自动读取本机 ADC/gcloud 默认项目）", "Vertex Project ID (blank = auto from ADC/gcloud)")}</span>
              <input type="text" id="inp-cfg-vertex-project" class="cf-input mono" value="${esc(vtx.projectId || "")}" placeholder="my-gcp-project-id" />
            </label>
            <label class="cf-field">
              <span class="cf-field-label">${t("Vertex Location（NB3/Omni 推荐 global；Veo 自动走区域）", "Vertex Location (global for NB3/Omni; regional for Veo)")}</span>
              <select id="sel-cfg-vertex-location" class="cf-select">
                <option value="global" ${(vtx.location || "global") === "global" ? "selected" : ""}>${t("global（推荐 · 全模型）", "global (Recommended · All models)")}</option>
                <option value="us-central1" ${vtx.location === "us-central1" ? "selected" : ""}>${t("us-central1（美中）", "us-central1 (US Central)")}</option>
                <option value="europe-west4" ${vtx.location === "europe-west4" ? "selected" : ""}>${t("europe-west4（欧洲）", "europe-west4 (Europe)")}</option>
                <option value="asia-northeast1" ${vtx.location === "asia-northeast1" ? "selected" : ""}>${t("asia-northeast1（东京）", "asia-northeast1 (Tokyo)")}</option>
              </select>
            </label>
          </div>
        </div>
        ${
          (state.apiStatus as any).baseUrlWarning
            ? `<div class="cf-trust-gate" style="border-color:rgba(232,84,50,0.75);font-size:11.5px;color:var(--cf-text-1);">
                 <strong style="color:var(--cf-accent-hover);">${t("⚠️ 旧版 Base URL 配置已被安全拦截", "⚠️ Legacy Base URL blocked for safety")}</strong>
                 <div style="margin-top:3px;color:var(--cf-text-2);">${esc((state.apiStatus as any).baseUrlWarning)}</div>
                 <label style="display:flex;align-items:center;gap:6px;margin-top:6px;cursor:pointer;font-size:11px;color:var(--cf-text-1);">
                   <input type="checkbox" id="chk-cfg-reset-google" />
                   <span>${t("我明确确认放弃旧网关并切回 Google 官方地址（请确认当前密钥可用于 Google）", "Confirm discarding the legacy gateway and switching back to Google's official endpoint")}</span>
                 </label>
               </div>`
            : ""
        }
        <label class="cf-field">
          <span class="cf-field-label">${t("自定义 GEMINI_API_KEY（一键驱动 NB3 / Omni 1.2 Flash 视频 / Lyria 4 & 3.5 / TTS）", "Custom GEMINI_API_KEY (powers NB3 / Omni 1.2 Flash / Lyria 4 & 3.5 / TTS)")}</span>
          <input type="password" id="inp-cfg-key" class="cf-input mono" placeholder="${t("留空沿用环境变量 / ~/.baoyu-skills/.env", "Leave blank to inherit from env / .env")}" />
        </label>
        <div class="cf-grid-2">
          <label class="cf-field">
            <span class="cf-field-label">${t("Base URL（非本机需 HTTPS）", "Base URL (HTTPS required for remote)")}</span>
            <input type="text" id="inp-cfg-base" class="cf-input mono" value="${esc(state.apiStatus.baseUrl)}" placeholder="${(state.apiStatus as any).baseUrlInvalid ? t("输入新的 HTTPS 网关（留空将继续保持安全阻断）", "Enter valid HTTPS URL (blank keeps block)") : t("默认官方 Google 端点", "Official Google endpoint (default)")}" />
          </label>
          <label class="cf-field">
            <span class="cf-field-label">NB3 Model ID</span>
            <input type="text" id="inp-cfg-model" class="cf-input mono" value="${esc(state.apiStatus.model)}" />
          </label>
        </div>
        <div style="border-top:1px solid var(--cf-line);padding-top:10px;display:flex;flex-direction:column;gap:8px;">
          <div style="font-size:11px;font-weight:600;color:var(--cf-text-2);">${t("可选：Veo Model ID（Vertex OAuth 模式默认直连 veo-3.1-generate-001；API Key 模式留空则走内置 Omni 1.2 Flash）", "Optional: Veo Model ID (Vertex OAuth defaults to veo-3.1-generate-001; blank uses Omni 1.2 Flash)")}</div>
          <div class="cf-grid-2">
            <label class="cf-field">
              <span class="cf-field-label">${t("Veo API Key（可选独立 Key）", "Veo API Key (optional separate key)")}</span>
              <input type="password" id="inp-cfg-veo-key" class="cf-input mono" placeholder="${state.apiStatus.hasCustomVeoKey ? t("已保存自定义 Veo Key", "Custom Veo Key saved") : t("留空复用 Gemini Key / OAuth", "Leave blank to reuse Gemini Key / OAuth")}" />
            </label>
            <label class="cf-field">
              <span class="cf-field-label">Veo Model ID</span>
              <input type="text" id="inp-cfg-veo-model" class="cf-input mono" value="${esc(state.apiStatus.veoModel || "")}" placeholder="${state.apiStatus.effectiveAuthMode === "vertex_adc" ? "veo-3.1-generate-001" : t("留空默认走 Gemini Omni 1.2 Flash", "Blank defaults to Gemini Omni 1.2 Flash")}" />
            </label>
          </div>
        </div>
        ${setupStatus(state.flowSetup)}
        </section>
        ${depBlock}
        ${google.settings()}
        <div class="cf-modal-foot">
          <button class="cf-btn cf-btn-ghost" id="btn-cfg-clear">${t("清除所有自定义 Key", "Clear Saved Keys")}</button>
          <button class="cf-btn cf-btn-primary" id="btn-cfg-save">${t("保存设置", "Save Settings")}</button>
        </div>
      </div>
    `;
  } else if (state.modal.kind === "export") {
    const p = state.project;
    const hasLayers = Boolean(p?.layers?.length);
    const hasSvg = Boolean(p?.svgPath || state.svgDocEl);
    const hasStickers = Boolean(p?.stickers?.length);
    const hasVideo = Boolean(p?.timeline?.renderedPath || p?.videoClips?.length || p?.parallaxVideos?.length);
    const hasAudio = Boolean(p?.audioTracks?.length);

    content = `
      <div class="cf-modal">
        <div class="cf-modal-head">
          <h3 class="cf-modal-title">${t("导出成品到本地工作区", "Export Deliverables to Local Disk")}</h3>
          <button class="cf-icon-btn" id="btn-close-modal">${ICONS.close}</button>
        </div>
        <label class="cf-field">
          <span class="cf-field-label">${t("导出目标目录", "Output Directory")}</span>
          <input type="text" id="inp-exp-dir" class="cf-input mono" value="${esc(state.exportDirInput || state.exportsDir)}" />
        </label>
        <label class="cf-field">
          <span class="cf-field-label">${t("文件名前缀", "Filename Prefix")}</span>
          <input type="text" id="inp-exp-name" class="cf-input mono" value="${esc(state.exportFilenameInput || slugify(p?.title || "craft-flow"))}" />
        </label>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${hasLayers ? `<button class="cf-btn cf-btn-primary" id="btn-exp-comp" style="height:34px;">${ICONS.download} ${t("导出当前合成图 (.png)", "Export Composite Image (.png)")}</button>` : ""}
          ${hasLayers ? `<button class="cf-btn" id="btn-exp-layers" style="height:34px;">${ICONS.download} ${t("导出全套独立 RGBA 图层文件夹 + manifest.json", "Export All RGBA Layers Folder + manifest.json")}</button>` : ""}
          ${hasSvg ? `<button class="cf-btn ${!hasLayers ? "cf-btn-primary" : ""}" id="btn-exp-svg" style="height:34px;">${ICONS.download} ${t("导出可编辑分层 .svg 文件", "Export Editable Layered .svg")}</button>` : ""}
          ${hasSvg ? `<button class="cf-btn" id="btn-exp-svg-png" style="height:34px;">${ICONS.download} ${t("导出 SVG 高清栅格 .png", "Export Rasterized SVG (.png)")}</button>` : ""}
          ${hasStickers ? `<button class="cf-btn" id="btn-exp-stickers" style="height:34px;">${ICONS.download} ${t(`导出全套裁切透明贴纸目录 (${p!.stickers!.length} 张 PNG)`, `Export Sliced RGBA Sticker Pack (${p!.stickers!.length} PNGs)`)}</button>` : ""}
          ${hasVideo ? `<button class="cf-btn cf-btn-amber" id="btn-exp-video" style="height:34px;">${ICONS.download} ${t("导出最新成片 / 视差视频 (.mp4)", "Export Latest Video / Parallax (.mp4)")}</button>` : ""}
          ${hasAudio ? `<button class="cf-btn" id="btn-exp-audio" style="height:34px;">${ICONS.download} ${t("导出最新配乐 / 旁白音频", "Export Latest Audio Track")}</button>` : ""}
        </div>
      </div>
    `;
  } else if (state.modal.kind === "roadmap") {
    const mod = state.modules.find((m) => m.id === state.modal!.kind && false) ||
      state.modules.find((m) => m.id === (state.modal as any).moduleId);
    const planned = state.modules.filter((m) => m.status === "planned");
    content = `
      <div class="cf-modal">
        <div class="cf-modal-head">
          <h3 class="cf-modal-title">${esc(mod ? pickModTitle(mod) : t("扩展模块路线图", "Studio Roadmap"))} · ${esc(mod?.phase || "Roadmap")}</h3>
          <button class="cf-icon-btn" id="btn-close-modal">${ICONS.close}</button>
        </div>
        <div style="font-size:12px;color:var(--cf-text-2);">
          ${t(
            "Craft Flow 采用模块化创意工坊架构：你在 <strong>Extract</strong> 拆出的 RGBA 图层与 <strong>SVG Editor</strong> 改好的封面，将直接作为以下后续阶段的原生输入源：",
            "Craft Flow uses a modular studio architecture: RGBA layers from <strong>Extract</strong> and covers from <strong>SVG Editor</strong> feed directly into upcoming modules:"
          )}
        </div>
        ${planned
          .map(
            (m) => `
          <div class="cf-roadmap-card" style="${m.id === mod?.id ? "border-color:rgba(232,84,50,0.45);" : ""}">
            <div style="display:flex;align-items:center;justify-content:space-between;">
              <strong>${esc(pickModLabel(m))} · ${esc(pickModTitle(m))}</strong>
              <span class="cf-layer-badge mono">${esc(m.phase || "Soon")}</span>
            </div>
            <div class="mono" style="font-size:10.5px;color:var(--cf-amber);">${esc(pickModEngine(m))}</div>
            <div style="font-size:11.5px;color:var(--cf-text-2);">${esc(pickModSummary(m))}</div>
          </div>
        `
          )
          .join("")}
        <div class="cf-modal-foot">
          <button class="cf-btn cf-btn-primary" id="btn-close-modal-ok">${t("返回当前工作台", "Back to Studio")}</button>
        </div>
      </div>
    `;
  } else if (state.modal.kind === "intake") {
    content = `
      <div class="cf-modal" style="width:min(640px,100%);padding:0;overflow:hidden;">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--cf-line);">
          <strong>${t("载入新素材 / 新建生成", "Load Media / New Generation")}</strong>
          <button class="cf-icon-btn" id="btn-close-modal">${ICONS.close}</button>
        </div>
        <div style="max-height:78vh;overflow-y:auto;">${renderEmptyStage()}</div>
      </div>
    `;
  } else if (state.modal.kind === "flow_source") {
    const src = state.modal.data || {};
    const files: any[] = Array.isArray(src.files) && src.files.length > 0
      ? src.files
      : [
          { relPath: "flow.json", sizeBytes: (src.manifestText || "").length, isBinary: false, content: src.manifestText || "" },
          ...(src.scriptSource ? [{ relPath: src.scriptFilename || "run.py", sizeBytes: src.scriptSource.length, isBinary: false, content: src.scriptSource }] : []),
        ];
    const wantsTrust = src.runtime === "script" && src.installed && src.source !== "builtin" && !src.trusted && Boolean(src.packSha256);
    const hasTruncated = Boolean(src.hasTruncatedFiles || files.some((f) => f.truncated));
    const hasBinary = Boolean(src.hasBinaryFiles || files.some((f) => f.isBinary));
    const canApproveTrust = wantsTrust && !hasTruncated && !hasBinary;

    content = `
      <div class="cf-modal" style="width:min(720px,100%);max-height:86vh;overflow-y:auto;">
        <div class="cf-modal-head">
          <div style="min-width:0;">
            <h3 class="cf-modal-title">${t("源码审计与信任确认", "Source Audit & Trust Gate")} · ${esc(pickPackTitle(src))}</h3>
            <div class="mono" style="font-size:11.5px;color:var(--cf-text-2);margin-top:4px;word-break:break-all;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span>${t("来源", "Source")}: ${esc(src.source || "local")} · v${esc(src.version || "1.0.0")} · ${t(`共 ${files.length} 个文件`, `${files.length} files`)} · ${t("整包 SHA-256", "Tree SHA-256")}: <strong style="color:var(--cf-text-1);">${esc(src.packSha256 || "—")}</strong></span>
              ${src.packSha256 ? `<button class="cf-chip" id="btn-copy-audit-sha" data-sha="${esc(src.packSha256)}" style="height:22px;font-size:10.5px;">${t("复制摘要", "Copy SHA")}</button>` : ""}
            </div>
          </div>
          <button class="cf-icon-btn" id="btn-close-modal">${ICONS.close}</button>
        </div>
        ${
          src.shaChangedDuringAudit
            ? `<div class="cf-trust-gate" style="border-color:rgba(232,84,50,0.75);">
                 <strong style="color:var(--cf-accent-hover);font-size:12px;">${t("⚠️ 审阅期间文件发生变动（摘要已更新）", "⚠️ Pack files changed during review (SHA updated)")}</strong>
                 <div style="font-size:11px;color:var(--cf-text-2);">${t(
                   `加载完整源码期间，本地目录摘要从 <span class="mono">${esc(String(src.prevSha || "").slice(0, 16))}…</span> 变为 <span class="mono">${esc(String(src.packSha256 || "").slice(0, 16))}…</span>。以下展示的是最新完整内容，请重新逐行核对后再决定是否授信。`,
                   `The directory digest changed from <span class="mono">${esc(String(src.prevSha || "").slice(0, 16))}…</span> to <span class="mono">${esc(String(src.packSha256 || "").slice(0, 16))}…</span> while loading full text. Re-audit the updated source below before trusting.`
                 )}</div>
               </div>`
            : ""
        }
        ${
          hasBinary
            ? `<div class="cf-trust-gate" style="border-color:rgba(232,84,50,0.65);">
                 <strong style="color:var(--cf-accent-hover);font-size:12px;">${t("🚫 包含不可审阅的非文本/二进制文件（已禁止直接授信）", "🚫 Unauditable binary file detected (trust blocked)")}</strong>
                 <div style="font-size:11px;color:var(--cf-text-2);">${t(
                   "外部 Level 2 脚本包内若包含二进制文件（如 .pyc / .so / 非 UTF-8 文件），无法在弹窗中完整审阅，安全策略禁止直接授信运行。",
                   "External Level 2 script packs containing binary files (.pyc / .so / non-UTF-8) cannot be audited in text and are blocked from trust approval."
                 )}</div>
               </div>`
            : ""
        }
        ${
          hasTruncated
            ? `<div class="cf-trust-gate" style="border-color:rgba(227,160,72,0.65);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                 <div style="font-size:11.5px;color:var(--cf-text-1);">${t("⚠️ 部分文本文件超过 48 KB 已截断预览——请先加载全部完整源码后再确认信任。", "⚠️ Text files over 48 KB are truncated — load full source before approving trust.")}</div>
                 <button class="cf-btn cf-btn-amber" id="btn-audit-load-full" data-wf-id="${esc(src.id)}" data-prev-sha="${esc(src.packSha256 || "")}" style="height:28px;font-size:11px;">${t("加载全部完整源码", "Load Full Source")}</button>
               </div>`
            : ""
        }
        ${
          src.runtime === "script" && src.source !== "builtin"
            ? `<div style="font-size:11px;color:var(--cf-text-2);background:var(--cf-raised);border:1px solid var(--cf-line);border-radius:var(--cf-r-sm);padding:8px 10px;line-height:1.5;">
                 ${t(
                   "安全提示：Level 2 脚本会以<strong>当前系统用户权限</strong>在经摘要校验的独立副本中运行（剥离 API 密钥环境变量，但仍不构成操作系统级沙箱）。目录内任何文件改动都会导致 SHA-256 变化并自动撤销信任。",
                   "Security notice: Level 2 scripts run with your <strong>local OS user permissions</strong> from a SHA-256 verified read-only run copy (API keys stripped, not an OS sandbox). Any file change alters the tree digest and automatically revokes trust."
                 )}
               </div>`
            : ""
        }
        ${files
          .map(
            (f) => `
          <div style="display:flex;align-items:center;justify-content:space-between;margin-top:6px;">
            <div class="mono" style="font-size:11.5px;font-weight:600;color:${f.relPath === "flow.json" ? "var(--cf-text-2)" : "var(--cf-amber)"};">
              ${esc(f.relPath)}${f.truncated ? ` <span style="color:var(--cf-accent-hover);">${t("[已截断]", "[truncated]")}</span>` : ""}
            </div>
            <span class="mono" style="font-size:10px;color:var(--cf-text-3);">${f.sizeBytes || 0} B${f.sha256 ? ` · ${esc(f.sha256.slice(0, 10))}` : ""}</span>
          </div>
          <pre class="cf-code-preview">${esc(f.isBinary ? t("[二进制文件 — 无法直接显示文本内容]", "[Binary file — cannot display as plain text]") : f.content || "")}</pre>
        `
          )
          .join("")}
        <div class="cf-modal-foot">
          <button class="cf-btn cf-btn-ghost" id="btn-close-modal-ok">${t("关闭", "Close")}</button>
          ${
            wantsTrust
              ? canApproveTrust
                ? `<button class="cf-btn cf-btn-primary" id="btn-audit-trust" data-trust-id="${esc(src.id)}" data-trust-sha="${esc(src.packSha256)}" data-full-loaded="${src.fullTextLoaded ? "1" : "0"}">${t("已审阅全部完整文件 · 确认信任此版本", "Audited All Files · Trust This Digest")}</button>`
                : `<button class="cf-btn" disabled title="${t("需完整加载且无二进制文件才可授信", "Load full text with zero binary files to approve")}">${hasBinary ? t("含不可审阅二进制 · 禁止授信", "Binary Blocked · Cannot Trust") : t("请先加载全部完整源码", "Load Full Source First")}</button>`
              : ""
          }
        </div>
      </div>
    `;
  } else if (state.modal.kind === "confirm") {
    const cm = state.modal;
    content = `
      <div class="cf-modal" style="width:min(420px,100%);">
        <div class="cf-modal-head">
          <h3 class="cf-modal-title">${esc(cm.title)}</h3>
          <button class="cf-icon-btn" id="btn-close-modal">${ICONS.close}</button>
        </div>
        <div style="font-size:12.5px;color:var(--cf-text-1);line-height:1.6;">
          ${esc(cm.message)}
        </div>
        <div class="cf-modal-foot">
          <button class="cf-btn cf-btn-ghost" id="btn-close-modal-ok">${t("取消", "Cancel")}</button>
          <button class="cf-btn cf-btn-primary" id="btn-confirm-modal-go">${esc(cm.confirmLabel || t("确认", "Confirm"))}</button>
        </div>
      </div>
    `;
  }

  host.innerHTML = `<div class="cf-modal-backdrop" id="cf-modal-backdrop">${content}</div>`;
  applySettingsModalScroll(state.modal, document);
}

// ============================================================================
// Event Binding & 60fps Direct Manipulation
// ============================================================================

function bindFlowLaunchers() {
  bindGoogleFlow({
    open: () => callTool("studio_google_flow", { action: "open" }),
    launch: (mode, draft) => {
      if (state.busy) return;
      state.modal = { kind: "flowStudio" };
      studio.begin(mode, draft);
    },
    notify: showToast,
    importFile: importFlowDownload,
  });
}

function bindEvents() {
  bindFlowLaunchers();
  document.getElementById("btn-proj-picker")?.addEventListener("click", (e) => {
    e.stopPropagation();
    state.projectMenuOpen = !state.projectMenuOpen;
    render();
  });

  document.getElementById("btn-new-proj")?.addEventListener("click", async () => {
    state.projectMenuOpen = false;
    const saved = await flushPendingSave();
    if (!saved) {
      showToast(t("当前工程有未解决的保存失败或冲突，请先在顶栏处理后再新建工程。", "Resolve save errors or conflicts in the top bar before creating a new project."), "error");
      return;
    }
    try {
      const res = await callTool<{ project: Project; recentProjects: ProjectSummary[] }>("studio_create_project", {
        mode: state.activeModule,
        title: t("Craft Flow 新工程", "Craft Flow Project"),
      });
      // Do NOT clear svgDocEl/svgDocProjectId BEFORE hydrateFromPayload checks hasUnsavedDraft,
      // otherwise edits made while waiting for studio_create_project would be silently dropped!
      hydrateFromPayload({ ...res, requestedMode: state.activeModule });
      if (res?.project?.id && state.project?.id === res.project.id) {
        state.stagedImagePath = null;
        state.stagedImageName = null;
        state.intakePrompt = "";
      }
      render();
    } catch (err: any) {
      showToast(err?.message || t("新建工程失败", "Failed to create project"), "error");
    }
  });

  document.querySelectorAll<HTMLElement>("[data-open-proj]").forEach((el) => {
    el.addEventListener("click", async () => {
      const id = el.dataset.openProj!;
      state.projectMenuOpen = false;
      const saved = await flushPendingSave();
      if (!saved) {
        showToast(t("当前工程有未解决的保存失败或冲突，请先处理后再切换工程。", "Resolve save errors or conflicts before switching projects."), "error");
        return;
      }
      try {
        const res = await callTool("studio_open_project", { projectId: id });
        hydrateFromPayload(res);
        render();
      } catch (err: any) {
        showToast(err?.message || t("切换工程失败", "Failed to switch project"), "error");
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-del-proj]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = el.dataset.delProj!;
      const targetProj = state.recentProjects.find((p) => p.id === id);
      state.modal = {
        kind: "confirm",
        title: t("永久删除工程", "Delete Project"),
        message: t(
          `确定要永久删除工程「${targetProj?.title || id}」及其所有图层文件吗？此操作不可撤销。`,
          `Permanently delete project "${targetProj?.title || id}" and all its layer files? This cannot be undone.`
        ),
        confirmLabel: t("确认删除", "Delete"),
        onConfirm: async () => {
          try {
            const deletingCurrent = state.project?.id === id;
            if (deletingCurrent) {
              if (saveTimer) {
                window.clearTimeout(saveTimer);
                saveTimer = null;
              }
              savedSeq = editSeq;
              dirtySvgSeq = 0;
              state.dirty = false;
              state.conflictServerProject = null;
            }
            const res = await callTool<any>("studio_delete_project", { projectId: id });
            state.projectMenuOpen = false;
            if (deletingCurrent) {
              state.project = null;
              state.svgDocEl = null;
              state.svgDocProjectId = null;
              state.svgDocRev = null;
              hydrateFromPayload(res, { allowOverwriteDirty: true });
            } else if (Array.isArray(res?.recentProjects)) {
              // Deleting a different project MUST NOT wipe or disturb the currently open project's unsaved draft!
              state.recentProjects = res.recentProjects;
            }
            showToast(t("已删除工程", "Project deleted"), "info");
            render();
          } catch (err: any) {
            showToast(err?.message || t("删除工程失败", "Failed to delete project"), "error");
          }
        },
      };
      renderModal();
      bindModalEvents();
    });
  });

  document.getElementById("btn-retry-save")?.addEventListener("click", async () => {
    const ok = await persistProjectNow(Boolean(state.svgDocEl));
    if (ok) {
      showToast(t("工程已重新保存", "Project saved"), "accent");
      render();
    }
  });

  document.getElementById("btn-conflict-keep-mine")?.addEventListener("click", async () => {
    const ok = await persistProjectNow(Boolean(state.svgDocEl), true);
    if (ok) {
      showToast(t("已用你的本地草稿覆盖服务端版本", "Overwrote server version with your local draft"), "accent");
      render();
    }
  });

  document.getElementById("btn-conflict-use-server")?.addEventListener("click", () => {
    if (!state.conflictServerProject) return;
    const srv = state.conflictServerProject;
    state.conflictServerProject = null;
    savedSeq = editSeq;
    dirtySvgSeq = 0;
    hydrateFromPayload({ activeProject: srv, forceRefresh: true }, { preserveMode: true, allowOverwriteDirty: true });
    showToast(t("已同步采用服务端最新版本", "Loaded latest server version"), "info");
    render();
  });

  document.getElementById("btn-hud-cancel")?.addEventListener("click", () => {
    cancelActiveBusy();
  });

  document.getElementById("btn-flow-tasks")?.addEventListener("click", showTasks);
  document.getElementById("btn-sync-studio")?.addEventListener("click", async () => {
    try {
      const bootData = await callTool("studio_bootstrap", {
        projectId: state.project?.id,
      });
      hydrateFromPayload({ ...bootData, forceRefresh: true });
      showToast(t("已同步最新工程状态", "Synced latest project state"), "info");
      render();
    } catch (err: any) {
      showToast(err?.message || t("同步失败", "Sync failed"), "error");
    }
  });

  document.getElementById("btn-lang-toggle")?.addEventListener("click", async () => {
    const nextLang: "en" | "zh" = getLang() === "en" ? "zh" : "en";
    setUserLocalePref(nextLang);
    render();
    try {
      const res = await callTool<{ apiStatus: ApiStatus }>("studio_save_config", { uiLocale: nextLang });
      if (res?.apiStatus) state.apiStatus = res.apiStatus;
    } catch {
      // UI language already applied immediately in memory even if disk save fails
    }
  });

  bindSettingsHeaderControls({
    doc: document,
    openSettings: openSettingsModal,
  });

  document.getElementById("btn-header-export")?.addEventListener("click", () => {
    state.modal = { kind: "export" };
    renderModal();
    bindModalEvents();
  });

  document.getElementById("btn-attach-agent")?.addEventListener("click", attachContextToAgent);
  document.getElementById("btn-send-agent")?.addEventListener("click", sendToAgentNow);

  document.getElementById("btn-toggle-left")?.addEventListener("click", () => {
    state.leftDrawerOpen = !state.leftDrawerOpen;
    if (state.leftDrawerOpen) state.rightDrawerOpen = false;
    render();
  });

  document.getElementById("btn-toggle-right")?.addEventListener("click", () => {
    state.rightDrawerOpen = !state.rightDrawerOpen;
    if (state.rightDrawerOpen) state.leftDrawerOpen = false;
    render();
  });

  // Left modular rail & mode switchers (All 12 modules active!)
  bindModuleSwitches();
  function bindModuleSwitches() {
    document.querySelectorAll<HTMLElement>("[data-module]").forEach((el) => {
      el.onclick = () => {
        const modId = el.dataset.module!;
        if (state.modal?.kind === "intake" && state.activeModule !== modId) state.modal = null;
        const mod = state.modules.find((m) => m.id === modId);
        if (mod?.status === "planned") {
          state.modal = { kind: "roadmap", moduleId: modId };
          renderModal();
          bindModalEvents();
          return;
        }
        if (state.activeModule !== modId) {
          stopModuleAnimations();
          state.activeModule = modId;
          if (state.project && (modId === "extract" || modId === "svg")) {
            state.project.mode = modId;
            scheduleAutoSave(false);
          }
          render();
        }
      };
    });
  }

  // Pinned custom Flow Packs on the left rail
  document.querySelectorAll<HTMLElement>("[data-pinned-wf]").forEach((el) => {
    el.addEventListener("click", () => {
      stopModuleAnimations();
      state.activeModule = "flows";
      state.flowsTab = "installed";
      state.selectedWorkflowId = el.dataset.pinnedWf!;
      render();
    });
  });

  // Instant floating hover explanation tooltip for every left-rail item
  bindRailTooltips();

  // Specialized modules (11 non-core modules incl. Flows Hub)
  if (state.activeModule !== "extract" && state.activeModule !== "svg") {
    bindSpecializedModule(state.activeModule, getPanelHost());
    bindModalEvents();
    return;
  }

  // Empty / Intake controls
  bindIntakeEvents();

  // Left sidebar controls
  document.getElementById("btn-open-intake")?.addEventListener("click", () => {
    state.modal = { kind: "intake" };
    renderModal();
    bindModalEvents();
    bindIntakeEvents();
    bindModuleSwitches();
    bindFlowLaunchers();
  });

  document.querySelectorAll<HTMLElement>("[data-sel-layer]").forEach((el) => {
    el.addEventListener("click", () => {
      if (!state.project) return;
      state.project.selectedLayerId = el.dataset.selLayer!;
      scheduleAutoSave(false);
      render();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-rename-trigger]").forEach((el) => {
    el.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      state.renamingLayerId = el.dataset.renameTrigger!;
      render();
      const inp = document.querySelector<HTMLInputElement>(`[data-rename-input="${state.renamingLayerId}"]`);
      inp?.focus();
      inp?.select();
    });
  });

  document.querySelectorAll<HTMLInputElement>("[data-rename-input]").forEach((inp) => {
    const commit = () => {
      const id = inp.dataset.renameInput!;
      const layer = state.project?.layers.find((l) => l.id === id);
      if (layer && inp.value.trim()) {
        layer.name = inp.value.trim();
        scheduleAutoSave(false);
      }
      state.renamingLayerId = null;
      render();
    };
    inp.addEventListener("blur", commit);
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") commit();
      if (e.key === "Escape") {
        state.renamingLayerId = null;
        render();
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-toggle-vis]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const l = state.project?.layers.find((x) => x.id === el.dataset.toggleVis);
      if (l) {
        l.visible = !l.visible;
        scheduleAutoSave(false);
        render();
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-toggle-lock]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const l = state.project?.layers.find((x) => x.id === el.dataset.toggleLock);
      if (l) {
        l.locked = !l.locked;
        scheduleAutoSave(false);
        render();
      }
    });
  });

  document.getElementById("btn-add-layer")?.addEventListener("click", () => {
    document.getElementById("cf-add-layer-input")?.click();
  });
  document.getElementById("cf-add-layer-input")?.addEventListener("change", (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) handleFileUpload(f, "add_layer");
  });

  // Zoom & compare toggles
  document.getElementById("btn-zoom-in")?.addEventListener("click", () => {
    state.fitMode = false;
    state.zoom = clamp(computeDisplayScale() * 1.2, 0.2, 3);
    render();
  });
  document.getElementById("btn-zoom-out")?.addEventListener("click", () => {
    state.fitMode = false;
    state.zoom = clamp(computeDisplayScale() / 1.2, 0.2, 3);
    render();
  });
  document.getElementById("btn-zoom-fit")?.addEventListener("click", () => {
    state.fitMode = true;
    state.panX = 0;
    state.panY = 0;
    render();
  });

  document.querySelectorAll<HTMLElement>("[data-cmp]").forEach((el) => {
    el.addEventListener("click", () => {
      state.svgExplode = false;
      state.compareMode = el.dataset.cmp as CompareMode;
      render();
    });
  });

  // Extract Explode / 2D Toggle & Depth Slider (60fps direct style update!)
  document.getElementById("btn-mode-explode")?.addEventListener("click", () => {
    if (!state.project) return;
    state.project.explodeMode = true;
    state.maskMode = false;
    scheduleAutoSave(false);
    render();
  });
  document.getElementById("btn-mode-2d")?.addEventListener("click", () => {
    if (!state.project) return;
    state.project.explodeMode = false;
    scheduleAutoSave(false);
    render();
  });
  document.getElementById("btn-reset-orbit")?.addEventListener("click", () => {
    state.orbitX = 12;
    state.orbitY = -34;
    const stack = document.getElementById("cf-explode-stack");
    if (stack) stack.style.transform = `rotateX(${state.orbitX}deg) rotateY(${state.orbitY}deg)`;
  });
  document.getElementById("rng-explode-depth")?.addEventListener("input", (e) => {
    if (!state.project) return;
    const val = Number((e.target as HTMLInputElement).value);
    state.project.explodeDepth = val;
    const readout = document.getElementById("val-explode-depth");
    if (readout) readout.textContent = `${val}px`;
    const slabs = Array.from(document.querySelectorAll<HTMLElement>(".cf-explode-slab"));
    const mid = (slabs.length - 1) / 2;
    slabs.forEach((slab, idx) => {
      slab.style.transform = `translateZ(${(idx - mid) * val}px)`;
    });
    scheduleAutoSave(false);
  });

  // 3D Explode orbit drag (Extract + SVG)
  const explodeScene = document.getElementById("cf-explode-scene");
  if (explodeScene) {
    explodeScene.addEventListener("pointerdown", (e) => {
      if ((e.target as HTMLElement).closest(".cf-explode-tag")) return;
      const startX = e.clientX;
      const startY = e.clientY;
      const initOX = state.orbitX;
      const initOY = state.orbitY;
      let moved = false;

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
        state.orbitY = clamp(initOY + dx * 0.35, -80, 80);
        state.orbitX = clamp(initOX - dy * 0.28, -55, 55);
        const stack = document.getElementById("cf-explode-stack");
        if (stack) stack.style.transform = `rotateX(${state.orbitX}deg) rotateY(${state.orbitY}deg)`;
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        if (moved) {
          // suppress accidental click after drag
        }
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
  }

  // Split Before/After curtain drag
  const splitDivider = document.getElementById("cf-split-divider");
  const splitWrap = document.getElementById("cf-split-wrap");
  if (splitDivider && splitWrap) {
    splitDivider.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const onMove = (ev: PointerEvent) => {
        const rect = splitWrap.getBoundingClientRect();
        const r = clamp((ev.clientX - rect.left) / rect.width, 0.02, 0.98);
        state.splitRatio = r;
        const pct = Math.round(r * 100);
        splitDivider.style.left = `${pct}%`;
        const after = document.getElementById("cf-split-after");
        if (after) after.style.clipPath = `inset(0 0 0 ${pct}%)`;
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
  }

  // Tight 2D Selection Box Direct Manipulation (Move / Corner Scale / Rotate at 60fps!)
  bindSelectionBoxDrag();

  // Mask brush painting
  bindMaskBrushEvents();

  // Right Inspector (Extract)
  bindExtractInspectorEvents();

  // SVG Editor events
  bindSvgEditorEvents();

  // Modal events
  bindModalEvents();
}

function bindIntakeEvents() {
  document.querySelectorAll<HTMLButtonElement>("[data-flow-output]").forEach(button => {
    button.onclick = () => {
      const output = button.dataset.flowOutput === "video" ? "video" : "image";
      if (state.flowOutput === output) return;
      state.flowOutput = output;
      render();
      document.querySelector<HTMLButtonElement>(`[data-flow-output="${output}"]`)?.focus();
    };
  });
  const localPicker = document.getElementById("cf-local-picker") as HTMLDetailsElement | null;
  if (localPicker) localPicker.ontoggle = () => { state.localPickerOpen = localPicker.open; };
  const dropzone = document.getElementById("cf-dropzone");
  const fileInput = document.getElementById("cf-file-input") as HTMLInputElement | null;
  if (dropzone && fileInput) {
    dropzone.addEventListener("click", () => fileInput.click());
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("is-dragover");
    });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("is-dragover"));
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("is-dragover");
      const file = e.dataTransfer?.files?.[0];
      if (file) handleFileUpload(file, "stage");
    });
    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (file) handleFileUpload(file, "stage");
    });
  }

  document.getElementById("btn-clear-staged")?.addEventListener("click", () => {
    state.stagedImagePath = null;
    state.stagedImageName = null;
    render();
  });

  document.getElementById("cf-intake-prompt")?.addEventListener("input", (e) => {
    const field = e.target as HTMLTextAreaElement;
    const mode = field.dataset.flowCompose;
    if (mode === "image" || mode === "video") state.flowDrafts[mode] = field.value;
    else state.intakePrompt = field.value;
  });

  document.getElementById("sel-extract-count")?.addEventListener("change", (e) => {
    state.extractLayerCount = Number((e.target as HTMLSelectElement).value);
  });
  document.getElementById("sel-extract-size")?.addEventListener("change", (e) => {
    state.extractImageSize = (e.target as HTMLSelectElement).value as "1K" | "2K";
  });
  document.getElementById("sel-svg-ar")?.addEventListener("change", (e) => {
    state.svgAspectRatio = (e.target as HTMLSelectElement).value;
  });
  document.getElementById("sel-svg-size")?.addEventListener("change", (e) => {
    state.svgImageSize = (e.target as HTMLSelectElement).value as "1K" | "2K";
  });

  document.getElementById("btn-run-intake")?.addEventListener("click", () => {
    if (state.activeModule === "svg") runSvgAction(false);
    else runExtractAction();
  });

  document.querySelectorAll<HTMLElement>("[data-scan-dir]").forEach((el) => {
    el.addEventListener("click", async () => {
      const dir = el.dataset.scanDir!;
      state.scanDirInput = dir;
      try {
        const res = await callTool<{ items: LocalImage[]; quickDirs: QuickDir[] }>("studio_scan_images", {
          directory: dir,
          maxFiles: 24,
        });
        state.quickImages = res.items;
        state.quickDirs = res.quickDirs;
        render();
        for (const img of res.items.slice(0, 12)) {
          ensureImageLoaded(img.path).then(() => render());
        }
      } catch (err: any) {
        showToast(err?.message || t("扫描失败", "Scan failed"), "error");
      }
    });
  });

  const runScanPath = async () => {
    const inp = document.getElementById("cf-scan-input") as HTMLInputElement | null;
    const dir = inp?.value.trim() || "";
    if (!dir) return;
    state.scanDirInput = dir;
    try {
      const res = await callTool<{ items: LocalImage[]; quickDirs: QuickDir[] }>("studio_scan_images", {
        directory: dir,
        maxFiles: 24,
      });
      state.quickImages = res.items;
      state.quickDirs = res.quickDirs;
      render();
      for (const img of res.items.slice(0, 12)) {
        ensureImageLoaded(img.path).then(() => render());
      }
    } catch (err: any) {
      showToast(err?.message || t("路径扫描失败", "Path scan failed"), "error");
    }
  };

  document.getElementById("btn-scan-path")?.addEventListener("click", runScanPath);
  document.getElementById("cf-scan-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") runScanPath();
  });

  document.querySelectorAll<HTMLElement>("[data-pick-img]").forEach((el) => {
    el.addEventListener("click", async () => {
      const imgPath = el.dataset.pickImg!;
      const imgName = el.dataset.pickName || basename(imgPath);
      if (imgPath.toLowerCase().endsWith(".svg")) {
        const res = await callTool("studio_load_local_svg", { svgPath: imgPath });
        state.activeModule = "svg";
        state.modal = null;
        hydrateFromPayload(res);
        showToast(t(`已打开本地 SVG：${imgName}`, `Opened local SVG: ${imgName}`), "accent");
        render();
        return;
      }
      if (localPicker) {
        if (state.busy) return;
        const projectId = state.project?.id;
        if (state.modal?.kind === "intake") state.modal = null;
        setBusy(t("添加图层", "Add layer"), imgName);
        try {
          const res = await callTool("studio_add_layer", { projectId, imagePath: imgPath, name: imgName });
          if (state.project?.id === projectId) hydrateFromPayload({ ...res, requestedMode: "extract" });
        } catch (err: any) {
          showToast(err.message || t("导入失败", "Import failed"), "error");
        } finally {
          clearBusy();
        }
        return;
      }
      state.stagedImagePath = imgPath;
      state.stagedImageName = imgName;
      if (state.activeModule === "svg") state.svgUseSourceImage = true;
      await ensureImageLoaded(imgPath);
      render();
    });
  });
}

function bindSelectionBoxDrag() {
  const selBox = document.getElementById("cf-selection-box");
  const proj = state.project;
  const layer = getSelectedLayer();
  if (!selBox || !proj || !layer || layer.locked) return;

  const displayScale = computeDisplayScale();

  const applyLiveDom = () => {
    const node = document.querySelector<HTMLElement>(`[data-canvas-layer="${CSS.escape(layer.id)}"]`);
    if (node) {
      const sx = layer.scale * (layer.flipX ? -1 : 1);
      const sy = layer.scale * (layer.flipY ? -1 : 1);
      node.style.transform = `translate(${layer.x * displayScale}px, ${layer.y * displayScale}px) rotate(${layer.rotation}deg) scale(${sx}, ${sy})`;
    }
    const box = resolveContentBox(layer, proj);
    selBox.style.left = `${(box.x + layer.x) * displayScale}px`;
    selBox.style.top = `${(box.y + layer.y) * displayScale}px`;
    selBox.style.transform = `rotate(${layer.rotation}deg) scale(${layer.scale})`;
    const pill = document.getElementById("cf-dim-pill");
    if (pill) {
      pill.textContent = `${Math.round(box.w * layer.scale)} × ${Math.round(box.h * layer.scale)} · ${Math.round(layer.scale * 100)}%`;
    }
    const inpX = document.getElementById("inp-x") as HTMLInputElement | null;
    const inpY = document.getElementById("inp-y") as HTMLInputElement | null;
    const valScale = document.getElementById("val-scale");
    const valRot = document.getElementById("val-rotation");
    if (inpX) inpX.value = String(Math.round(layer.x));
    if (inpY) inpY.value = String(Math.round(layer.y));
    if (valScale) valScale.textContent = `${Math.round(layer.scale * 100)}%`;
    if (valRot) valRot.textContent = `${Math.round(layer.rotation)}°`;
  };

  selBox.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const target = e.target as HTMLElement;
    const handle = target.dataset.handle || "move";
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const initX = layer.x;
    const initY = layer.y;
    const initScale = layer.scale;
    const initRot = layer.rotation;
    isPointerEditing = true;
    let moved = false;

    const rect = selBox.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const initDist = Math.max(12, Math.hypot(startClientX - centerX, startClientY - centerY));
    const initAngle = Math.atan2(startClientY - centerY, startClientX - centerX);

    const onMove = (ev: PointerEvent) => {
      if (!moved) {
        moved = true;
        // Mark draft dirty on the FIRST pointermove so a mid-drag passive ontoolresult NEVER resets layer position!
        editSeq++;
        editProjectId = proj.id;
        state.dirty = true;
      }
      if (handle === "move") {
        layer.x = initX + (ev.clientX - startClientX) / displayScale;
        layer.y = initY + (ev.clientY - startClientY) / displayScale;
      } else if (handle === "rotate") {
        const curAngle = Math.atan2(ev.clientY - centerY, ev.clientX - centerX);
        let deg = initRot + ((curAngle - initAngle) * 180) / Math.PI;
        if (deg > 180) deg -= 360;
        if (deg < -180) deg += 360;
        layer.rotation = Math.round(deg);
      } else {
        const curDist = Math.max(8, Math.hypot(ev.clientX - centerX, ev.clientY - centerY));
        layer.scale = clamp(Math.round((initScale * (curDist / initDist)) * 100) / 100, 0.1, 3);
      }
      applyLiveDom();
    };

    const onEnd = () => {
      isPointerEditing = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      if (moved) scheduleAutoSave(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  });
}

function bindMaskBrushEvents() {
  const canvas = document.getElementById("cf-mask-canvas") as HTMLCanvasElement | null;
  if (!canvas) return;
  maskCanvasRef = canvas;
  const ctx = canvas.getContext("2d")!;

  let drawing = false;
  const drawAt = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
    ctx.fillStyle = "rgba(232, 84, 50, 0.58)";
    ctx.beginPath();
    ctx.arc(x, y, state.maskBrushSize / 2, 0, Math.PI * 2);
    ctx.fill();
    state.maskDirty = true;
  };

  const sig = renderAbortController?.signal;
  canvas.addEventListener("pointerdown", (e) => {
    drawing = true;
    drawAt(e);
  });
  window.addEventListener(
    "pointermove",
    (e) => {
      if (drawing) drawAt(e);
    },
    { signal: sig }
  );
  window.addEventListener(
    "pointerup",
    () => {
      drawing = false;
    },
    { signal: sig }
  );

  document.getElementById("rng-mask-brush")?.addEventListener("input", (e) => {
    state.maskBrushSize = Number((e.target as HTMLInputElement).value);
    // Update slider readout in-place without destroying drawn mask canvas!
    const valEl = (e.target as HTMLElement).previousElementSibling;
    if (valEl) valEl.textContent = t(`笔刷 ${state.maskBrushSize}px`, `Brush ${state.maskBrushSize}px`);
  });
  document.getElementById("inp-mask-prompt")?.addEventListener("input", (e) => {
    state.maskPrompt = (e.target as HTMLInputElement).value;
  });
  document.getElementById("btn-mask-clear")?.addEventListener("click", () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    state.maskDirty = false;
  });
  document.getElementById("btn-mask-apply")?.addEventListener("click", () => {
    runSingleLayerAi("inpaint", { prompt: state.maskPrompt });
  });
  document.getElementById("btn-mask-exit")?.addEventListener("click", () => {
    state.maskMode = false;
    state.maskDirty = false;
    render();
  });
}

function bindExtractInspectorEvents() {
  const proj = state.project;
  const layer = getSelectedLayer();
  if (!proj || !layer || state.activeModule !== "extract") return;

  document.getElementById("inp-layer-prompt")?.addEventListener("input", (e) => {
    state.layerEditPrompt = (e.target as HTMLTextAreaElement).value;
  });
  document.getElementById("btn-layer-prompt-edit")?.addEventListener("click", () => {
    if (!state.layerEditPrompt.trim()) {
      showToast(t("请先输入针对当前图层的修改指令", "Enter an edit instruction for the selected layer first"), "error");
      return;
    }
    runSingleLayerAi("prompt_edit");
  });
  document.getElementById("btn-layer-upscale-2k")?.addEventListener("click", () =>
    runSingleLayerAi("upscale", { targetSize: "2K" })
  );
  document.getElementById("btn-layer-upscale-4k")?.addEventListener("click", () =>
    runSingleLayerAi("upscale", { targetSize: "4K" })
  );
  document.getElementById("btn-layer-upscale-8k")?.addEventListener("click", () =>
    runSingleLayerAi("upscale", { targetSize: "8K" })
  );
  document.getElementById("btn-layer-cutout")?.addEventListener("click", () =>
    runSingleLayerAi("cutout")
  );
  document.getElementById("btn-layer-mask")?.addEventListener("click", () => {
    proj.explodeMode = false;
    state.maskMode = !state.maskMode;
    state.maskDirty = false;
    maskStrokeLayerId = layer.id;
    render();
  });
  document.getElementById("btn-layer-outpaint-toggle")?.addEventListener("click", () => {
    state.showOutpaintPanel = !state.showOutpaintPanel;
    if (state.showOutpaintPanel) state.showCropPanel = false;
    render();
  });
  document.getElementById("sel-outpaint-ar")?.addEventListener("change", (e) => {
    state.outpaintAr = (e.target as HTMLSelectElement).value;
  });
  document.getElementById("sel-outpaint-dir")?.addEventListener("change", (e) => {
    state.outpaintDir = (e.target as HTMLSelectElement).value as any;
  });
  document.getElementById("btn-layer-outpaint-run")?.addEventListener("click", () =>
    runSingleLayerAi("outpaint", { aspectRatio: state.outpaintAr, direction: state.outpaintDir })
  );
  document.getElementById("btn-layer-crop-toggle")?.addEventListener("click", () => {
    state.showCropPanel = !state.showCropPanel;
    if (state.showCropPanel) state.showOutpaintPanel = false;
    render();
  });
  document.getElementById("sel-crop-ratio")?.addEventListener("change", (e) => {
    state.cropRatio = (e.target as HTMLSelectElement).value as any;
  });
  document.getElementById("btn-layer-crop-run")?.addEventListener("click", () => {
    let cropBox = { ...layer.contentBox };
    if (state.cropRatio !== "tight") {
      const [rw, rh] = state.cropRatio.split(":").map(Number);
      const targetR = rw / rh;
      const lw = layer.width || proj.canvasWidth;
      const lh = layer.height || proj.canvasHeight;
      let cw = lw;
      let ch = Math.round(cw / targetR);
      if (ch > lh) {
        ch = lh;
        cw = Math.round(ch * targetR);
      }
      const cx = layer.contentBox ? layer.contentBox.x + layer.contentBox.w / 2 : lw / 2;
      const cy = layer.contentBox ? layer.contentBox.y + layer.contentBox.h / 2 : lh / 2;
      const x = clamp(Math.round(cx - cw / 2), 0, Math.max(0, lw - cw));
      const y = clamp(Math.round(cy - ch / 2), 0, Math.max(0, lh - ch));
      cropBox = { x, y, w: cw, h: ch };
    }
    runSingleLayerAi("crop", { cropBox });
  });
  document.getElementById("btn-layer-replace")?.addEventListener("click", () => {
    document.getElementById("cf-replace-layer-input")?.click();
  });
  document.getElementById("cf-replace-layer-input")?.addEventListener("change", (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) handleFileUpload(f, "replace_layer");
  });
  document.getElementById("btn-layer-revert")?.addEventListener("click", () =>
    runSingleLayerAi("revert")
  );

  // Arrange
  const moveIdx = (delta: number) => {
    const idx = proj.layers.findIndex((l) => l.id === layer.id);
    const next = idx + delta;
    if (idx < 0 || next < 0 || next >= proj.layers.length) return;
    const [item] = proj.layers.splice(idx, 1);
    proj.layers.splice(next, 0, item);
    scheduleAutoSave(false);
    render();
  };
  document.getElementById("btn-arr-up")?.addEventListener("click", () => moveIdx(1));
  document.getElementById("btn-arr-down")?.addEventListener("click", () => moveIdx(-1));
  document.getElementById("btn-arr-fliph")?.addEventListener("click", () => {
    layer.flipX = !layer.flipX;
    scheduleAutoSave(false);
    render();
  });
  document.getElementById("btn-arr-flipv")?.addEventListener("click", () => {
    layer.flipY = !layer.flipY;
    scheduleAutoSave(false);
    render();
  });
  document.getElementById("btn-arr-reset")?.addEventListener("click", () => {
    layer.x = 0;
    layer.y = 0;
    layer.scale = 1;
    layer.rotation = 0;
    layer.opacity = 1;
    layer.feather = 0;
    layer.brightness = 1;
    layer.contrast = 1;
    layer.saturation = 1;
    layer.blur = 0;
    layer.flipX = false;
    layer.flipY = false;
    scheduleAutoSave(false);
    render();
  });

  document.getElementById("btn-del-layer")?.addEventListener("click", () => {
    if (proj.layers.length <= 1) return;
    proj.layers = proj.layers.filter((l) => l.id !== layer.id);
    proj.selectedLayerId = proj.layers[proj.layers.length - 1]?.id || null;
    scheduleAutoSave(false);
    render();
  });

  // Numeric X/Y
  const displayScale = computeDisplayScale();
  const updateLiveLayerStyle = () => {
    const node = document.querySelector<HTMLElement>(`[data-canvas-layer="${CSS.escape(layer.id)}"]`);
    if (node) {
      const sx = layer.scale * (layer.flipX ? -1 : 1);
      const sy = layer.scale * (layer.flipY ? -1 : 1);
      node.style.opacity = String(layer.opacity);
      node.style.transform = `translate(${layer.x * displayScale}px, ${layer.y * displayScale}px) rotate(${layer.rotation}deg) scale(${sx}, ${sy})`;
      node.style.filter = layerFilterCss(layer);
    }
    const selBox = document.getElementById("cf-selection-box");
    if (selBox) {
      const box = layer.contentBox || { x: 0, y: 0, w: state.project?.canvasWidth || 1, h: state.project?.canvasHeight || 1 };
      selBox.style.left = `${(box.x + layer.x) * displayScale}px`;
      selBox.style.top = `${(box.y + layer.y) * displayScale}px`;
      selBox.style.transform = `rotate(${layer.rotation}deg) scale(${layer.scale})`;
      const pill = document.getElementById("cf-dim-pill");
      if (pill) {
        pill.textContent = `${Math.round(box.w * layer.scale)} × ${Math.round(box.h * layer.scale)} · ${Math.round(layer.scale * 100)}%`;
      }
    }
  };

  document.getElementById("inp-x")?.addEventListener("input", (e) => {
    layer.x = Number((e.target as HTMLInputElement).value) || 0;
    updateLiveLayerStyle();
    scheduleAutoSave(false);
  });
  document.getElementById("inp-y")?.addEventListener("input", (e) => {
    layer.y = Number((e.target as HTMLInputElement).value) || 0;
    updateLiveLayerStyle();
    scheduleAutoSave(false);
  });

  // Sliders (60fps direct DOM update!)
  document.querySelectorAll<HTMLInputElement>("[data-layer-slider]").forEach((slider) => {
    slider.addEventListener("input", () => {
      const key = slider.dataset.layerSlider!;
      const unit = slider.dataset.unit || "";
      const raw = Number(slider.value);
      const readout = document.getElementById(`val-${key}`);
      if (readout) readout.textContent = `${raw}${unit}`;

      if (key === "scale") layer.scale = raw / 100;
      else if (key === "rotation") layer.rotation = raw;
      else if (key === "opacity") layer.opacity = raw / 100;
      else if (key === "feather") layer.feather = raw;
      else if (key === "brightness") layer.brightness = raw / 100;
      else if (key === "contrast") layer.contrast = raw / 100;
      else if (key === "saturation") layer.saturation = raw / 100;
      else if (key === "blur") layer.blur = raw;

      updateLiveLayerStyle();
      scheduleAutoSave(false);
    });
  });

  // Canvas bg color
  document.getElementById("inp-canvas-bg")?.addEventListener("input", (e) => {
    proj.canvasBg = (e.target as HTMLInputElement).value;
    scheduleAutoSave(false);
    render();
  });
  document.getElementById("inp-canvas-hex")?.addEventListener("change", (e) => {
    proj.canvasBg = (e.target as HTMLInputElement).value.trim() || "#0d0e12";
    scheduleAutoSave(false);
    render();
  });
  document.getElementById("btn-canvas-trans")?.addEventListener("click", () => {
    proj.canvasBg = proj.canvasBg === "transparent" ? "#0d0e12" : "transparent";
    scheduleAutoSave(false);
    render();
  });

  // Polish & Export
  document.getElementById("btn-polish")?.addEventListener("click", runPolishAction);
  document.getElementById("btn-open-export")?.addEventListener("click", () => {
    state.modal = { kind: "export" };
    renderModal();
    bindModalEvents();
  });
}

function bindSvgEditorEvents() {
  if (state.activeModule !== "svg") return;

  // Tree select & visibility
  document.querySelectorAll<HTMLElement>("[data-sel-svg]").forEach((el) => {
    el.addEventListener("click", () => {
      state.svgSelectedId = el.dataset.selSvg!;
      render();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-svg-vis]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = el.dataset.svgVis!;
      const node = state.svgDocEl?.querySelector(`[data-cf-node="${CSS.escape(id)}"]`) as SVGElement | null;
      if (node) {
        const hidden = node.style.display === "none" || node.getAttribute("display") === "none";
        node.style.display = hidden ? "" : "none";
        if (hidden) node.removeAttribute("display");
        state.svgTree = buildSvgTree(state.svgDocEl!);
        scheduleAutoSave(true);
        render();
      }
    });
  });

  document.getElementById("btn-svg-2d")?.addEventListener("click", () => {
    state.svgExplode = false;
    state.compareMode = "layers";
    render();
  });
  document.getElementById("btn-svg-explode")?.addEventListener("click", () => {
    state.svgExplode = true;
    render();
  });
  document.getElementById("rng-svg-depth")?.addEventListener("input", (e) => {
    const val = Number((e.target as HTMLInputElement).value);
    state.svgExplodeDepth = val;
    const slabs = Array.from(document.querySelectorAll<HTMLElement>(".cf-explode-slab"));
    const mid = (slabs.length - 1) / 2;
    slabs.forEach((slab, idx) => {
      slab.style.transform = `translateZ(${(idx - mid) * val}px)`;
    });
  });

  // Add Text / Add Image to SVG
  document.getElementById("btn-svg-add-text")?.addEventListener("click", () => {
    if (!state.svgDocEl || !state.project) return;
    const g = document.createElementNS(SVG_NS, "g");
    g.setAttribute("id", `text-layer-${Date.now().toString(36)}`);
    const textEl = document.createElementNS(SVG_NS, "text");
    textEl.setAttribute("x", String(Math.round(state.project.canvasWidth * 0.14)));
    textEl.setAttribute("y", String(Math.round(state.project.canvasHeight * 0.5)));
    textEl.setAttribute("font-size", "52");
    textEl.setAttribute("font-weight", "700");
    textEl.setAttribute("fill", "#e85432");
    textEl.setAttribute("font-family", "sans-serif");
    textEl.textContent = t("双击编辑标题", "Double-click to edit");
    g.appendChild(textEl);
    state.svgDocEl.appendChild(g);
    state.svgTree = buildSvgTree(state.svgDocEl);
    state.svgSelectedId = textEl.getAttribute("data-cf-node");
    scheduleAutoSave(true);
    render();
  });

  document.getElementById("btn-svg-add-img")?.addEventListener("click", () => {
    document.getElementById("cf-svg-img-input")?.click();
  });
  document.getElementById("cf-svg-img-input")?.addEventListener("change", (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) handleFileUpload(f, "svg_add_img");
  });

  // Interactive click, drag, and double-click text edit on live SVG host
  const svgHost = document.getElementById("cf-svg-host");
  if (svgHost && state.svgDocEl && state.project) {
    const displayScale = computeDisplayScale();

    svgHost.addEventListener("pointerdown", (e) => {
      const target = (e.target as Element).closest("[data-cf-node]") as SVGElement | null;
      if (!target || isInsideDefsEl(target)) return;
      const cfId = target.getAttribute("data-cf-node")!;
      const changed = state.svgSelectedId !== cfId;
      state.svgSelectedId = cfId;
      updateSvgSelectionOverlay();

      const startX = e.clientX;
      const startY = e.clientY;
      const initTf = getSvgNodeTransform(target);
      let dragged = false;
      isPointerEditing = true;

      const onMove = (ev: PointerEvent) => {
        const dx = (ev.clientX - startX) / displayScale;
        const dy = (ev.clientY - startY) / displayScale;
        if (!dragged && Math.abs(dx) + Math.abs(dy) > 2) {
          dragged = true;
          if (state.project) {
            editSeq++;
            editProjectId = state.project.id;
            dirtySvgSeq = editSeq;
            state.dirty = true;
          }
        }
        if (!dragged) return;
        applySvgNodeTransform(target, { ...initTf, tx: initTf.tx + dx, ty: initTf.ty + dy });
        updateSvgSelectionOverlay();
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        isPointerEditing = false;
        let mountedDeferred = false;
        if (deferredSvgLoad) {
          const pending = deferredSvgLoad;
          deferredSvgLoad = null;
          if (dragged || editSeq > savedSeq) {
            if (typeof pending.targetRev === "number" && typeof state.svgDocRev === "number" && pending.targetRev > state.svgDocRev) {
              state.conflictServerProject = state.project;
              state.dirty = true;
              state.saveError = true;
              state.saveErrorMsg = t("Agent 已更新工程 SVG，存在版本冲突", "Agent updated the project SVG (revision conflict)");
            }
          } else if (
            (pending.expectedSeq === undefined || pending.expectedSeq === hydrateSeq) &&
            (!pending.ownerId || state.project?.id === pending.ownerId)
          ) {
            mountSvgFromString(pending.svgText, pending.ownerId, pending.targetRev);
            if (cfId && state.svgDocEl?.querySelector(`[data-cf-node="${CSS.escape(cfId)}"]`)) {
              state.svgSelectedId = cfId;
            }
            mountedDeferred = true;
          }
        }
        if (dragged && !state.conflictServerProject) {
          scheduleAutoSave(true);
        }
        if (changed || dragged || mountedDeferred || state.conflictServerProject) {
          render();
        }
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });

    svgHost.addEventListener("dblclick", (e) => {
      const cand = (e.target as Element).closest("[data-cf-node]") as SVGTextElement | null;
      const textEl = cand && svgLocalName(cand) === "text" ? cand : null;
      if (!textEl || isInsideDefsEl(textEl)) return;
      const artboard = document.getElementById("cf-svg-artboard");
      if (!artboard) return;
      const rect = textEl.getBoundingClientRect();
      const abRect = artboard.getBoundingClientRect();

      // Remove any existing inline editor
      artboard.querySelector(".cf-inline-text-editor")?.remove();

      const ta = document.createElement("textarea");
      ta.className = "cf-inline-text-editor";
      const origTextVal = textEl.textContent || "";
      ta.value = origTextVal;
      ta.style.left = `${Math.max(4, rect.left - abRect.left - 4)}px`;
      ta.style.top = `${Math.max(4, rect.top - abRect.top - 4)}px`;
      ta.style.width = `${Math.max(180, rect.width + 28)}px`;
      ta.style.height = `${Math.max(40, rect.height + 16)}px`;
      artboard.appendChild(ta);
      ta.focus();
      ta.select();

      isPointerEditing = true;
      let committedInline = false;
      let inlineModified = false;
      const commit = () => {
        if (committedInline) return;
        committedInline = true;
        isPointerEditing = false;
        if (ta.value !== origTextVal) inlineModified = true;
        textEl.textContent = ta.value;
        ta.remove();
        if (state.svgDocEl) state.svgTree = buildSvgTree(state.svgDocEl);
        if (deferredSvgLoad) {
          const pending = deferredSvgLoad;
          deferredSvgLoad = null;
          if (inlineModified || editSeq > savedSeq) {
            if (typeof pending.targetRev === "number" && typeof state.svgDocRev === "number" && pending.targetRev > state.svgDocRev) {
              state.conflictServerProject = state.project;
              state.dirty = true;
              state.saveError = true;
              state.saveErrorMsg = t("Agent 已更新工程 SVG，存在版本冲突", "Agent updated the project SVG (revision conflict)");
            }
          } else if (
            (pending.expectedSeq === undefined || pending.expectedSeq === hydrateSeq) &&
            (!pending.ownerId || state.project?.id === pending.ownerId)
          ) {
            mountSvgFromString(pending.svgText, pending.ownerId, pending.targetRev);
          }
        }
        if (inlineModified && !state.conflictServerProject) {
          scheduleAutoSave(true);
        }
        render();
      };
      ta.addEventListener("input", () => {
        inlineModified = true;
        textEl.textContent = ta.value;
        if (state.project) {
          editSeq++;
          editProjectId = state.project.id;
          dirtySvgSeq = editSeq;
          state.dirty = true;
        }
        updateSvgSelectionOverlay();
      });
      ta.addEventListener("blur", commit);
      ta.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape" || (ev.key === "Enter" && !ev.shiftKey)) {
          ev.preventDefault();
          commit();
        }
      });
    });
  }

  // Right SVG Inspector bindings
  const selEl = getSelectedSvgElement();
  if (selEl) {
    document.getElementById("inp-svg-text")?.addEventListener("input", (e) => {
      const nextVal = (e.target as HTMLTextAreaElement).value;
      selEl.textContent = nextVal;
      state.svgTree = buildSvgTree(state.svgDocEl!);
      const cfId = selEl.getAttribute("data-cf-node");
      if (cfId) {
        const treeName = document.querySelector(`[data-sel-svg="${CSS.escape(cfId)}"] .cf-layer-name`);
        if (treeName) treeName.textContent = nextVal.trim().slice(0, 28) || "Text";
      }
      updateSvgSelectionOverlay();
      scheduleAutoSave(true);
    });
    document.getElementById("inp-svg-fsize")?.addEventListener("input", (e) => {
      selEl.setAttribute("font-size", (e.target as HTMLInputElement).value);
      updateSvgSelectionOverlay();
      scheduleAutoSave(true);
    });
    document.getElementById("sel-svg-fweight")?.addEventListener("change", (e) => {
      selEl.setAttribute("font-weight", (e.target as HTMLSelectElement).value);
      scheduleAutoSave(true);
    });
    document.getElementById("inp-svg-ls")?.addEventListener("input", (e) => {
      selEl.setAttribute("letter-spacing", (e.target as HTMLInputElement).value);
      updateSvgSelectionOverlay();
      scheduleAutoSave(true);
    });
    document.getElementById("inp-svg-ffam")?.addEventListener("change", (e) => {
      selEl.setAttribute("font-family", (e.target as HTMLInputElement).value);
      updateSvgSelectionOverlay();
      scheduleAutoSave(true);
    });
    document.getElementById("inp-svg-fill")?.addEventListener("input", (e) => {
      const val = (e.target as HTMLInputElement).value;
      selEl.setAttribute("fill", val);
      const hex = document.getElementById("inp-svg-fill-hex") as HTMLInputElement | null;
      if (hex) hex.value = val;
      scheduleAutoSave(true);
    });
    document.getElementById("inp-svg-fill-hex")?.addEventListener("change", (e) => {
      selEl.setAttribute("fill", (e.target as HTMLInputElement).value.trim());
      scheduleAutoSave(true);
    });
    document.getElementById("sel-svg-blend")?.addEventListener("change", (e) => {
      selEl.style.mixBlendMode = (e.target as HTMLSelectElement).value;
      scheduleAutoSave(true);
    });

    const updateTf = (patch: Partial<SvgNodeTransform>) => {
      const cur = getSvgNodeTransform(selEl);
      applySvgNodeTransform(selEl, { ...cur, ...patch });
      updateSvgSelectionOverlay();
      scheduleAutoSave(true);
    };

    document.getElementById("inp-svg-tx")?.addEventListener("input", (e) =>
      updateTf({ tx: Number((e.target as HTMLInputElement).value) || 0 })
    );
    document.getElementById("inp-svg-ty")?.addEventListener("input", (e) =>
      updateTf({ ty: Number((e.target as HTMLInputElement).value) || 0 })
    );
    document.getElementById("rng-svg-scale")?.addEventListener("input", (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      const r = document.getElementById("val-svg-scale");
      if (r) r.textContent = `${v}%`;
      updateTf({ scale: v / 100 });
    });
    document.getElementById("rng-svg-rot")?.addEventListener("input", (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      const r = document.getElementById("val-svg-rot");
      if (r) r.textContent = `${v}°`;
      updateTf({ rotate: v });
    });
    document.getElementById("rng-svg-opacity")?.addEventListener("input", (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      const r = document.getElementById("val-svg-opacity");
      if (r) r.textContent = `${v}%`;
      selEl.setAttribute("opacity", String(v / 100));
      scheduleAutoSave(true);
    });
    document.getElementById("btn-svg-reset-tf")?.addEventListener("click", () => {
      updateTf({ tx: 0, ty: 0, scale: 1, rotate: 0 });
      render();
    });
    document.getElementById("btn-svg-del")?.addEventListener("click", () => {
      selEl.remove();
      state.svgSelectedId = null;
      state.svgTree = buildSvgTree(state.svgDocEl!);
      scheduleAutoSave(true);
      render();
    });

    // SVG node CSS filters
    const applySvgFilters = () => {
      const b = Number(selEl.getAttribute("data-cf-f-bright") || "100");
      const c = Number(selEl.getAttribute("data-cf-f-contrast") || "100");
      const s = Number(selEl.getAttribute("data-cf-f-sat") || "100");
      const bl = Number(selEl.getAttribute("data-cf-f-blur") || "0");
      const parts: string[] = [];
      if (b !== 100) parts.push(`brightness(${(b / 100).toFixed(2)})`);
      if (c !== 100) parts.push(`contrast(${(c / 100).toFixed(2)})`);
      if (s !== 100) parts.push(`saturate(${(s / 100).toFixed(2)})`);
      if (bl > 0) parts.push(`blur(${bl}px)`);
      selEl.style.filter = parts.length ? parts.join(" ") : "";
      scheduleAutoSave(true);
    };
    const wireFilterSlider = (id: string, attr: string, unit: string) => {
      document.getElementById(`rng-${id}`)?.addEventListener("input", (e) => {
        const v = Number((e.target as HTMLInputElement).value);
        const r = document.getElementById(`val-${id}`);
        if (r) r.textContent = `${v}${unit}`;
        selEl.setAttribute(attr, String(v));
        applySvgFilters();
      });
    };
    wireFilterSlider("svg-fbright", "data-cf-f-bright", "%");
    wireFilterSlider("svg-fcontrast", "data-cf-f-contrast", "%");
    wireFilterSlider("svg-fsat", "data-cf-f-sat", "%");
    wireFilterSlider("svg-fblur", "data-cf-f-blur", "px");

    // Embedded SVG <image> AI edits
    document.getElementById("inp-svg-img-prompt")?.addEventListener("input", (e) => {
      state.svgImgPrompt = (e.target as HTMLTextAreaElement).value;
    });
    document.getElementById("btn-svg-img-edit")?.addEventListener("click", () => {
      if (!state.svgImgPrompt.trim()) {
        showToast(t("请输入针对此内嵌图片的精修指令", "Enter an edit prompt for this embedded image"), "error");
        return;
      }
      runSvgEmbeddedImageAi("prompt_edit");
    });
    document.getElementById("btn-svg-img-cutout")?.addEventListener("click", () => runSvgEmbeddedImageAi("cutout"));
    document.getElementById("btn-svg-img-outpaint")?.addEventListener("click", () => runSvgEmbeddedImageAi("outpaint"));
  }

  // Bottom SVG prompt dock
  document.getElementById("cf-svg-prompt")?.addEventListener("input", (e) => {
    state.svgPromptInput = (e.target as HTMLTextAreaElement).value;
  });
  document.getElementById("btn-svg-mode-text")?.addEventListener("click", () => {
    state.svgUseSourceImage = false;
    render();
  });
  document.getElementById("btn-svg-mode-img")?.addEventListener("click", () => {
    state.svgUseSourceImage = true;
    render();
  });
  document.getElementById("sel-dock-ar")?.addEventListener("change", (e) => {
    state.svgAspectRatio = (e.target as HTMLSelectElement).value;
  });
  document.getElementById("sel-dock-size")?.addEventListener("change", (e) => {
    state.svgImageSize = (e.target as HTMLSelectElement).value as "1K" | "2K";
  });
  document.getElementById("btn-svg-create")?.addEventListener("click", () => runSvgAction(true));
  document.getElementById("btn-polish")?.addEventListener("click", runPolishAction);
  document.getElementById("btn-open-export")?.addEventListener("click", () => {
    state.modal = { kind: "export" };
    renderModal();
    bindModalEvents();
  });
}

async function showTasks() {
  if (state.busy || (state.modal?.kind === "flowTasks" && state.modal.opening)) return;
  const panel: Extract<NonNullable<typeof state.modal>,{kind:"flowTasks"}> = {kind:"flowTasks"};
  state.modal=panel;
  renderModal();
  bindModalEvents();
  try {
    const data=await callTool<TaskList>("studio_flow_tasks");
    if (!Array.isArray(data?.pending) || !Array.isArray(data?.recent)) throw new Error();
    panel.data=data;
  } catch { panel.failed=true; }
  if (state.modal===panel) { renderModal(); bindModalEvents(); }
}

async function openTask(key:string) {
  const panel=state.modal;
  if (panel?.kind!=="flowTasks" || panel.opening || state.busy || !panel.data) return;
  const pending=key[0]==="p";
  const row=(pending?panel.data.pending:panel.data.recent)[Number(key.slice(1))];
  if (!row?.projectId) return;
  panel.opening=true;
  try {
    if (!(await flushPendingSave())) throw new Error(t("请先解决工程保存冲突。","Resolve save conflicts first."));
    if (pending) {
      const current=await callTool<TaskList>("studio_flow_tasks");
      if(!current.pending.some(item=>item.projectId===row.projectId && item.mode===row.mode && item.time===row.time &&
        item.state===row.state)) {
        if (state.modal===panel) { panel.data=current; renderModal(); bindModalEvents(); }
        return;
      }
    }
    if (state.modal!==panel || state.busy) return;
    const res=await callTool("studio_open_project",{projectId:row.projectId});
    if (state.modal!==panel || state.busy) return;
    if (res?.project?.id!==row.projectId) throw new Error(t("请刷新任务列表。","Refresh the task list."));
    hydrateFromPayload(res);
    state.modal=null;
    if (row.mode==="music") showFlowMusic(state);
    else if (!pending && row.state==="saved") state.activeModule=row.mode==="image"?"extract":"video";
    render();
    if (pending && row.mode!=="music") {
      state.modal={kind:"flowStudio"};
      studio.begin(row.mode,undefined,true);
    } else if (pending) showToast(t("选中原音乐对话，连接后检查作品。","Select the original music chat, connect and check for the track."),"info");
  } catch (error:any) {
    showToast(error?.message || t("请刷新任务列表。","Refresh the task list."),"error");
  } finally { panel.opening=false; }
}

function bindModalEvents() {
  document.getElementById("btn-tasks-refresh")?.addEventListener("click",showTasks);
  document.querySelectorAll<HTMLButtonElement>("[data-task-row]").forEach(button=>{
    button.onclick=()=>void openTask(button.dataset.taskRow!);
  });
  updates.bind();
  document.getElementById("btn-cf-diagnostics")?.addEventListener("click", async () => {
    const box = document.querySelector<HTMLTextAreaElement>("#cf-diagnostics textarea")!;
    const label = document.querySelector<HTMLElement>("#cf-diagnostics [role=status]")!;
    box.value = diagnosticText(appInfo.version, state.runtimeHealth, studio.diagnostics());
    box.hidden = false;
    try {
      await navigator.clipboard.writeText(box.value);
      label.textContent = t("已复制，请检查后再分享。","Copied. Review before sharing.");
    } catch {
      box.select();
      label.textContent = t("请手动复制选中的文字。","Copy the selected text manually.");
    }
  });
  document.getElementById("cf-update")?.closest(".cf-modal")?.querySelectorAll("input:not([type=file]), select").forEach(field => {
    field.addEventListener("input", () => field.setAttribute("data-edited", "1"), {once:true});
  });
  if (state.modal?.kind === "flowStudio") { studio.bind(); bindFlowLaunchers(); }
  google.bindHeader();
  google.bindModal();
  const close = () => {
    if (state.modal?.kind === "account") google.close();
    if (state.modal?.kind === "flowStudio") studio.close();
    state.modal = null;
    renderModal();
  };
  document.getElementById("btn-close-modal")?.addEventListener("click", close);
  document.getElementById("btn-close-modal-ok")?.addEventListener("click", close);
  document.getElementById("cf-modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) close();
  });

  // Settings
  document.getElementById("btn-cfg-vertex-login")?.addEventListener("click", async () => {
    setBusy(
      t("正在连接 Vertex AI", "Connecting Vertex AI"),
      t("请在系统浏览器中完成 gcloud ADC 授权，授权后自动同步状态", "Complete gcloud ADC sign-in in your browser — status syncs automatically")
    );
    try {
      const res = await callTool<{ apiStatus: ApiStatus }>("studio_vertex_login", {});
      if (res?.apiStatus) state.apiStatus = res.apiStatus;
      showToast(t("Vertex AI 凭据已刷新", "Vertex AI credentials refreshed"), "accent");
      renderModal();
      bindModalEvents();
      render();
    } catch (err: any) {
      showToast(err?.message || t("连接 Vertex AI 失败", "Could not connect Vertex AI"), "error");
    } finally {
      clearBusy();
    }
  });
  document.getElementById("btn-cfg-vertex-refresh")?.addEventListener("click", async () => {
    try {
      const res = await callTool<{ apiStatus: ApiStatus }>("studio_bootstrap", { refreshRuntime: true });
      if (res?.apiStatus) state.apiStatus = res.apiStatus;
      showToast(t("已刷新本机 OAuth 与运行环境状态", "Refreshed local OAuth & runtime status"), "info");
      renderModal();
      bindModalEvents();
      render();
    } catch (err: any) {
      showToast(err?.message || t("刷新失败", "Refresh failed"), "error");
    }
  });
  document.getElementById("btn-cfg-save")?.addEventListener("click", async () => {
    const authMode = (document.getElementById("sel-cfg-auth-mode") as HTMLSelectElement)?.value || "auto";
    const vertexProject = (document.getElementById("inp-cfg-vertex-project") as HTMLInputElement)?.value || "";
    const vertexLocation = (document.getElementById("sel-cfg-vertex-location") as HTMLSelectElement)?.value || "global";
    const apiKey = (document.getElementById("inp-cfg-key") as HTMLInputElement)?.value || "";
    const baseUrlRaw = (document.getElementById("inp-cfg-base") as HTMLInputElement)?.value || "";
    const baseUrlTrimmed = baseUrlRaw.trim();
    const model = (document.getElementById("inp-cfg-model") as HTMLInputElement)?.value || "";
    const veoApiKey = (document.getElementById("inp-cfg-veo-key") as HTMLInputElement)?.value || "";
    const veoModel = (document.getElementById("inp-cfg-veo-model") as HTMLInputElement)?.value || "";
    const confirmResetBaseUrlToDefault = Boolean(
      (document.getElementById("chk-cfg-reset-google") as HTMLInputElement | null)?.checked
    );
    const wasBaseInvalid = Boolean((state.apiStatus as any)?.baseUrlInvalid);
    const initialBase = String(state.apiStatus?.baseUrl || "").trim();
    const expectedConfigRev =
      typeof (state.apiStatus as any)?.configRev === "number"
        ? (state.apiStatus as any).configRev
        : undefined;
    const payload: Record<string, unknown> = {
      authMode,
      vertexProject: vertexProject.trim(),
      vertexLocation: vertexLocation.trim(),
      apiKey: apiKey.trim() || undefined,
      model: model.trim(),
      veoApiKey: veoApiKey.trim() || undefined,
      veoModel: veoModel.trim(),
      expectedConfigRev,
      expectedBaseUrl: wasBaseInvalid ? "" : initialBase,
    };
    if (wasBaseInvalid) {
      // Distinguish "left blank while editing model/key" from "explicitly typed HTTPS gateway" or "explicitly confirmed Google reset"!
      if (baseUrlTrimmed) {
        payload.baseUrl = baseUrlTrimmed;
      } else if (confirmResetBaseUrlToDefault) {
        payload.baseUrl = "";
        payload.confirmResetBaseUrlToDefault = true;
      }
    } else if (baseUrlTrimmed !== initialBase) {
      payload.baseUrl = baseUrlTrimmed;
      if (!baseUrlTrimmed) {
        // User explicitly cleared a previously configured/inherited custom gateway URL to return to Google default
        payload.confirmResetBaseUrlToDefault = true;
      }
    }
    try {
      const res = await callTool<{ apiStatus: ApiStatus }>("studio_save_config", payload);
      state.apiStatus = res.apiStatus;
      close();
      showToast(
        (res.apiStatus as any)?.baseUrlInvalid
          ? t("模型设置已保存（旧版无效 Base URL 仍处于安全阻断状态）", "Model settings saved (legacy invalid Base URL remains blocked)")
          : t("API 设置已保存", "API settings saved"),
        (res.apiStatus as any)?.baseUrlInvalid ? "info" : "accent"
      );
      render();
    } catch (err: any) {
      showToast(err?.message || t("保存失败", "Save failed"), "error");
    }
  });
  document.getElementById("btn-cfg-clear")?.addEventListener("click", async () => {
    const expectedConfigRev =
      typeof (state.apiStatus as any)?.configRev === "number"
        ? (state.apiStatus as any).configRev
        : undefined;
    try {
      const res = await callTool<{ apiStatus: ApiStatus }>("studio_save_config", {
        clearKey: true,
        expectedConfigRev,
      });
      state.apiStatus = res.apiStatus;
      close();
      showToast(t("已清除自定义 Key，恢复默认检测路径", "Cleared saved keys — restored default detection"), "info");
      render();
    } catch (err: any) {
      showToast(err?.message || t("清除失败", "Clear failed"), "error");
    }
  });

  // Export
  document.getElementById("inp-exp-dir")?.addEventListener("input", (e) => {
    state.exportDirInput = (e.target as HTMLInputElement).value;
  });
  document.getElementById("inp-exp-name")?.addEventListener("input", (e) => {
    state.exportFilenameInput = (e.target as HTMLInputElement).value;
  });
  document.getElementById("btn-exp-comp")?.addEventListener("click", () => runExportAction("composite_png"));
  document.getElementById("btn-exp-layers")?.addEventListener("click", () => runExportAction("all_layers"));
  document.getElementById("btn-exp-svg")?.addEventListener("click", () => runExportAction("svg"));
  document.getElementById("btn-exp-svg-png")?.addEventListener("click", () => runExportAction("svg_png"));
  document.getElementById("btn-exp-stickers")?.addEventListener("click", () => runExportAction("stickers_dir"));
  document.getElementById("btn-exp-video")?.addEventListener("click", () => runExportAction("video_mp4"));
  document.getElementById("btn-exp-audio")?.addEventListener("click", () => runExportAction("audio"));

  document.getElementById("btn-refresh-runtime")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    btn.disabled = true;
    btn.textContent = t("检测中…", "Checking…");
    try {
      const res = await callTool("studio_bootstrap", { projectId: state.project?.id, refreshRuntime: true });
      if (res?.runtimeHealth) state.runtimeHealth = res.runtimeHealth;
      if (res?.flowSetup) state.flowSetup = res.flowSetup;
      showToast(t("本机媒体运行环境已重新探测", "Local media runtime re-checked"), "info");
      renderModal();
      bindModalEvents();
    } catch (err: any) {
      btn.disabled = false;
      btn.textContent = t("重新检测", "Re-check");
      showToast(err?.message || t("重新检测失败", "Re-check failed"), "error");
    }
  });

  document.getElementById("btn-confirm-modal-go")?.addEventListener("click", async () => {
    const modal = state.modal;
    if (!modal || modal.kind !== "confirm") return;
    close();
    await modal.onConfirm();
  });

  // Copy pack SHA-256 digest from Source Audit Modal
  document.getElementById("btn-copy-audit-sha")?.addEventListener("click", async (e) => {
    const sha = (e.currentTarget as HTMLElement).dataset.sha || "";
    if (!sha) return;
    try {
      await navigator.clipboard.writeText(sha);
      showToast(t("已复制整包 SHA-256 摘要", "Copied pack tree SHA-256 digest"), "info");
    } catch {
      showToast(t("复制失败，请手动选中摘要复制", "Copy failed — select digest manually"), "error");
    }
  });

  // Load full un-truncated text and detect any SHA-256 drift during audit before approving large scripts!
  document.getElementById("btn-audit-load-full")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    const workflowId = btn.dataset.wfId || "";
    const prevSha = btn.dataset.prevSha || "";
    if (!workflowId) return;
    btn.disabled = true;
    btn.textContent = t("加载完整源码中…", "Loading full source…");
    try {
      const res = await callTool("studio_manage_flow_packs", {
        action: "inspect_source",
        workflowId,
        fullText: true,
      });
      if (res?.source) {
        const changed = Boolean(prevSha && res.source.packSha256 && res.source.packSha256 !== prevSha);
        state.modal = {
          kind: "flow_source",
          data: {
            ...res.source,
            ...(changed ? { shaChangedDuringAudit: true, prevSha } : {}),
          },
        };
        if (changed) {
          showToast(t("警告：工作流源码在加载全文期间发生了变更，已刷新为最新完整内容，请重新核对！", "Warning: pack source changed while loading full text — re-audit before trusting!"), "accent");
        }
        renderModal();
        bindModalEvents();
      }
    } catch (err: any) {
      btn.disabled = false;
      btn.textContent = t("加载全部完整源码", "Load Full Source");
      showToast(err?.message || t("加载完整源码失败", "Failed to load full source"), "error");
    }
  });

  // Trust confirmation strictly inside the Source Audit Modal (bound to reviewed tree SHA-256!)
  document.getElementById("btn-audit-trust")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    const workflowId = btn.dataset.trustId || "";
    const expectedSha = btn.dataset.trustSha || "";
    const reviewedFullText = btn.dataset.fullLoaded === "1";
    if (!workflowId || !expectedSha) return;
    btn.disabled = true;
    try {
      const res = await callTool("studio_manage_flow_packs", {
        action: "trust",
        workflowId,
        expectedSha,
        reviewedFullText,
      });
      if (Array.isArray(res.workflows)) state.workflows = res.workflows;
      if (res.plaza) state.plaza = res.plaza;
      close();
      showToast(t("已确认信任此版本本地脚本，现在可以安全运行！", "Trusted this verified pack digest — ready to run!"), "accent");
      render();
    } catch (err: any) {
      btn.disabled = false;
      showToast(err?.message || t("信任授权失败", "Trust approval failed"), "error");
    }
  });
}

// Global paste & click-outside dismiss
window.addEventListener("paste", (e) => {
  if (isTypingInField()) return;
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of Array.from(items)) {
    if (item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) {
        if (document.querySelector("[data-flow-pick]") && (!state.modal || state.modal.kind === "intake" || state.modal.kind === "flowStudio") && item.type !== "image/svg+xml") {
          void importFlowDownload(file);
        } else handleFileUpload(file, "stage");
        break;
      }
    }
  }
});

window.addEventListener("click", (e) => {
  if (state.projectMenuOpen && !(e.target as HTMLElement).closest(".cf-project-picker")) {
    state.projectMenuOpen = false;
    render();
  }
});

window.addEventListener("resize", () => {
  if (state.fitMode && state.project) {
    render();
  }
});

// ============================================================================
// Bootstrap
// ============================================================================

function syncGoogleAccount() {
  const sync = () => {
    if (document.visibilityState === "visible" && state.modal?.kind !== "account") void google.refresh();
  };
  void google.refresh();
  window.addEventListener("focus", sync);
  document.addEventListener("visibilitychange", sync);
  window.setInterval(sync, 60_000);
}

async function boot() {
  if (mockBridge) {
    initLocale(mockBridge.locale);
    document.documentElement.setAttribute("data-theme", mockBridge.theme || "dark");
    state.canMessage = Boolean(mockBridge.capabilities?.message);
    state.canUpdateContext = Boolean(mockBridge.capabilities?.updateModelContext);
    const data = await callTool("studio_bootstrap", {flowSetup:true});
    hydrateFromPayload(data);
    state.ready = true;
    render();
    syncGoogleAccount();
    return;
  }

  initLocale();
  if (!mcpApp) return;

  mcpApp.ontoolinput = ({ arguments: args }: any) => {
    hasReceivedInitialToolInput = true;
    if (typeof args?.mode === "string" && args.mode) {
      state.activeModule = args.mode;
    }
    if (typeof args?.workflowId === "string" && args.workflowId) {
      state.selectedWorkflowId = args.workflowId;
      if (!args?.mode) state.activeModule = "flows";
    }
    if (["layers", "polished", "split"].includes(args?.compareMode)) {
      state.compareMode = args.compareMode;
    }
  };

  mcpApp.ontoolresult = (result: any) => {
    if (result?.structuredContent) {
      hasReceivedInitialToolInput = true;
      hydrateFromPayload(result.structuredContent);
      if (!isPointerEditing) render();
    }
  };

  mcpApp.onhostcontextchanged = (ctx: any) => {
    if (ctx?.theme) {
      applyDocumentTheme(ctx.theme);
      document.documentElement.setAttribute("data-theme", ctx.theme);
    }
    if (ctx?.styles?.variables) {
      applyHostStyleVariables(ctx.styles.variables);
    }
    if (ctx?.locale && setHostLocale(ctx.locale)) {
      if (state.ready && !isPointerEditing) render();
    }
  };

  try {
    await mcpApp.connect();
    const ctx: any = mcpApp.getHostContext();
    if (ctx?.locale) {
      initLocale(ctx.locale);
    }
    if (ctx?.theme) {
      applyDocumentTheme(ctx.theme);
      document.documentElement.setAttribute("data-theme", ctx.theme);
    }
    if (ctx?.styles?.variables) {
      applyHostStyleVariables(ctx.styles.variables);
    }

    const caps: any = mcpApp.getHostCapabilities() || {};
    state.canMessage = Boolean(caps.message);
    state.canUpdateContext = Boolean(caps.updateModelContext);

    const bootData = await callTool("studio_bootstrap", {flowSetup:true});
    hydrateFromPayload(bootData, { preserveMode: hasReceivedInitialToolInput });
  } catch (err: any) {
    showToast(err?.message || t("宿主连接初始化失败", "Host connection initialization failed"), "error");
  }
  state.ready = true;
  render();
  syncGoogleAccount();
  void updates.auto();

  // Lightweight 2.5s revision poll while visible & idle so headless Agent edits sync automatically!
  if (revPollTimer) window.clearInterval(revPollTimer);
  revPollTimer = window.setInterval(async () => {
    if (
      document.visibilityState !== "visible" ||
      state.busy ||
      editSeq > savedSeq ||
      state.dirty ||
      saveInFlightPromise ||
      state.conflictServerProject ||
      state.modal ||
      isTypingInField() ||
      !state.project?.id
    ) {
      return;
    }
    const polledId = state.project.id;
    const musicPoll = pendingMusicPoll(state);
    try {
      const res = await callTool<{ changed?: boolean; musicChoice?: unknown; deleted?: boolean; activeProject?: Project | null; recentProjects?: ProjectSummary[]; ingredients?: any[]; workflows?: any[] }>(
        "studio_check_rev",
        { projectId: polledId, knownRev: (state.project as any).rev || 0, ...(musicPoll ? {musicPendingId:musicPoll.pendingId} : {}) }
      );
      if (editSeq > savedSeq || saveInFlightPromise || state.conflictServerProject || state.project?.id !== polledId) {
        return;
      }
      if (res?.deleted) {
        state.project = null;
        savedSeq = editSeq;
        dirtySvgSeq = 0;
        if (res.activeProject) {
          hydrateFromPayload({ ...res, forceRefresh: true }, { preserveMode: true, allowOverwriteDirty: true });
        } else if (Array.isArray(res.recentProjects)) {
          state.recentProjects = res.recentProjects;
        }
        showToast(t("当前工程已在另一端被删除", "This project was deleted elsewhere"), "info");
        safeAsyncRender();
      } else if (res?.changed && res.activeProject) {
        hydrateFromPayload({ ...res, forceRefresh: true }, { preserveMode: true });
        safeAsyncRender();
      } else if (res?.musicChoice && !state.modal && !isTypingInField() && !isPointerEditing && musicPoll?.apply(res.musicChoice)) {
        safeAsyncRender();
      }
    } catch {}
  }, 2500);
}

boot();
