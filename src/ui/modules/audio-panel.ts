import type { PanelHost } from "./studio-panels";
import { t, isEn } from "../i18n";

const VOICE_EN_LABELS: Record<string, string> = {
  Kore: "Kore · Calm & Articulate",
  Puck: "Puck · Bright & Natural",
  Charon: "Charon · Deep & Resonant",
  Aoede: "Aoede · Warm Narrator",
  Fenrir: "Fenrir · Cinematic Trailer",
  Zephyr: "Zephyr · Crisp & Airy",
  Leda: "Leda · Soft & Relaxed",
  Orus: "Orus · Sharp Broadcast",
};

const MiB = 1024 * 1024;
type MusicModel = "lyria-4" | "lyria-3.5";
type AudioSource = "flow" | "music" | "tts";
type SessionAction = "inspect" | "draft" | "confirmSend" | "collect" | "forget" | "reviewExisting" | "collectExisting";
const MUSIC_CHECK_DELAYS = [12_000, 18_000, 25_000, 35_000];
interface MusicCheck {
  attempt: number;
  deadline: number;
  timer?: ReturnType<typeof setTimeout>;
}
interface MusicConnection {
  connectionId: string;
  profile: string;
  model: string | null;
  credits: number | null;
  plan: string | null;
  grantPending: boolean;
}
interface AudioDraft {
  projectId?: string;
  source: AudioSource;
  model: MusicModel;
  instrumental: boolean;
  reference?: File;
  editTrackId?: string;
  editPrompt?: string;
  flowConnection?: MusicConnection;
  flowPrompt?: string;
  flowPromptProfile?: string;
  flowApproval?: { id: string; expiresAt: number; prompt: string };
  flowPending?: string;
  song?: {
    selectionId: string;
    profile: string;
    title?: string;
    durationSec?: number;
    candidates?: Array<{ id: string; title: string; durationSec: number }>;
  };
  flowCandidates?: Array<{ id: string; title: string; durationSec: number }>;
  backgroundUntil?:number;
  flowNote?: string;
  flowCheck?: MusicCheck;
}

function hasGeminiKey(state: any) {
  const api = state.apiStatus;
  return api?.configured && api.effectiveAuthMode !== "vertex_adc" && api.hasApiKey !== false;
}

// A Vertex user can choose the already configured Google key on this one
// request. Never route a key from a custom gateway to the official service.
function canChooseKeyOnce(state: any) {
  const api = state.apiStatus;
  return api?.effectiveAuthMode === "vertex_adc" && api.hasApiKey === true &&
    api.baseUrl === "https://generativelanguage.googleapis.com";
}

function draftFor(state: any): AudioDraft {
  // A file selection, editing context or prompt must never follow the user to another project.
  if (!state.audDraft || state.audDraft.projectId !== state.project?.id) {
    if (state.audDraft) {
      stopMusicChecks(state.audDraft);
      state.audMusicPrompt = state.audTtsText = "";
    }
    state.audDraft = {
      projectId: state.project?.id,
      source: state.audioTab === "tts" ? "tts" : hasGeminiKey(state) ? "music" : "flow",
      model: "lyria-4",
      instrumental: true,
    };
  }
  const draft=state.audDraft;
  if (draft.flowPending && draft.backgroundUntil) {
    const saved=state.project?.audioTracks?.find((track:any)=>track.musicJobId===draft.flowPending);
    if (saved) {
      disconnectMusic(draft);
      draft.flowPending=draft.flowPrompt=draft.flowPromptProfile=draft.backgroundUntil=undefined;
      draft.flowNote=state.project.timeline?.bgmPath===saved.path ?
        t("配乐已保存并加入时间线。","Track saved and added to the timeline.") :
        t("新配乐已保存到工程音轨，保留了原配乐。","Track saved. Existing timeline music was kept.");
    }
  }
  return draft;
}

export function showFlowMusic(state:any) {
  state.activeModule="audio";
  draftFor(state).source="flow";
}

function editable(track: any) {
  return track?.kind === "music" && track.model === "lyria-4" && track.canEdit === true;
}

function validCandidates(list: unknown): list is Array<{ id: string; title: string; durationSec: number }> {
  return Array.isArray(list) && list.length >= 2 && list.length <= 4 &&
    list.every((c: any) =>
      typeof c?.id === "string" && c.id.length > 0 &&
      typeof c?.title === "string" && c.title.length > 0 &&
      Number.isSafeInteger(c?.durationSec) && c.durationSec > 0
    );
}

// A late poll must never resurrect a stale picker after a manual check, an
// account switch, navigation or a completed import.
export function pendingMusicPoll(state: any) {
  const draft: AudioDraft = state.audDraft;
  if (!draft?.flowPending || !draft.backgroundUntil || draft.backgroundUntil <= Date.now() || !musicPanelActive(state, draft)) return;
  const { flowPending, backgroundUntil, flowConnection } = draft;
  return {
    pendingId: flowPending,
    apply(choice: any) {
      if (state.busy || !musicPanelActive(state, draft) || draft.flowPending !== flowPending ||
          draft.backgroundUntil !== backgroundUntil || draft.flowConnection !== flowConnection ||
          choice?.pendingId !== flowPending || !Number.isSafeInteger(choice.expiresAt) ||
          choice.expiresAt <= Date.now() || !validCandidates(choice.candidates)) return false;
      draft.flowCandidates = choice.candidates;
      draft.backgroundUntil = undefined;
      draft.flowNote = t("本次回复生成了多首候选曲目，请选择要取回的一首。", "Multiple tracks are ready. Choose one to import.");
      return true;
    },
  };
}

function renderMusicSession({ esc }: PanelHost, draft: AudioDraft) {
  const { flowConnection: page, flowPending, flowApproval } = draft;
  const balance = page?.credits == null ? t("未知", "unknown") : String(page.credits);
  const promptLabel = t("配乐描述", "Music description");
  return `
    <div class="cf-aud-actions">
      <button type="button" class="cf-btn ${page || flowPending ? "" : "cf-btn-primary"}" id="btn-music-connect">${t("连接当前音乐对话", "Connect current music chat")}</button>
      ${!flowPending && !flowApproval ? `<button type="button" class="cf-chip" id="btn-music-existing">${t("查找对话里的成曲","Find existing track")}</button>` : ""}
      ${page || flowPending || draft.song ? "" : `<span class="cf-card-sub">${t("浏览器已显示音乐对话时，直接连接即可。若停在首页，点「打开 Flow Music」进入工作室，按官网提示登录。", "If your chat is already open in the browser, connect here. From the homepage, choose Open Flow Music to enter the studio. Sign in only if prompted.")}</span>`}
    </div>
    ${draft.song ? `<div class="cf-aud-actions">
      ${draft.song.candidates?.length
        ? `<strong>@${esc(draft.song.profile)} · ${t("请选择一首候选曲目", "Choose a track to import")}</strong>
           ${draft.song.candidates.map((c) => `<button type="button" class="cf-btn cf-btn-primary" data-music-receive-id="${esc(c.id)}">${esc(c.title)} · ${esc(String(c.durationSec))}s</button>`).join("")}`
        : `<strong>@${esc(draft.song.profile)} · ${esc(draft.song.title || "")} · ${draft.song.durationSec}s</strong>
           <button type="button" id="btn-music-receive" class="cf-btn cf-btn-primary">${t("取回这首 MP3","Import this MP3")}</button>`}
      <p class="cf-card-sub">${t("只取回当前对话最后一条请求对应的歌曲。请在两分钟内确认，最多等待下载 60 秒。不发送新请求。","Check the last song in this chat and confirm within two minutes. Download waits up to 60 seconds. No new generation.")}</p>
    </div>` : ""}
    ${page ? `<div>
      <p class="cf-card-title">@${esc(page.profile)} · ${esc(page.model || t("未识别模型", "Model unknown"))}${page.plan ? " · " + esc(page.plan) : ""}</p>
      <p class="cf-card-sub">${t("音乐积分余额", "Music credit balance")} ${esc(balance)} · ${t("单次扣点未知，余额可能延迟更新。与图片、视频分开计算。", "Cost per request unknown. Balance updates may be delayed. Music credits are separate from images and videos.")}</p>
      ${page.grantPending ? `<p class="cf-card-sub">${t("官网提示尚未授权 Google One 会员权益。需要使用会员权益时，请在官网授权后重新连接。", "Google One access is pending. To use your benefits, grant access on the site and reconnect.")}</p>` : ""}
    </div>` : ""}
    ${draft.flowNote ? `<p class="cf-card-sub" role="status">${esc(draft.flowNote)}</p>` : ""}
    ${flowApproval || flowPending ? `<p class="cf-card-sub">${t("只下载唯一匹配的 MP3，最多 60 秒内只识别本次下载。时间线没有配乐时自动加入，已有配乐时仅保存到工程音轨。", "Only a unique MP3 match is downloaded. Craft Flow watches for that download alone for up to 60 seconds. If the timeline already has music, the new track stays in Project tracks. Otherwise it goes straight to the timeline.")}</p>` : ""}
    ${flowPending ? `
      <p class="cf-card-sub">${draft.flowCandidates?.length
        ? t("请选择要取回的版本。列表过期时会重新核对。", "Choose a track to import. Expired choices will be rechecked.")
        : draft.backgroundUntil && Date.now()<draft.backgroundUntil
        ? t("可切换面板。插件将在 30 分钟内尝试查收，保留浏览器原对话。手动检查将接管本次查收。","You can switch panels. Keep the original browser chat selected for checks over the next 30 minutes. A manual check takes over.")
        : draft.flowCheck
        ? t("正在等待自动取回。请保持本面板打开，并在浏览器选中原对话。手动检查会停止自动查收。", "Waiting to retrieve your music automatically. Keep this panel open and the original browser chat selected. Checking manually stops automatic checks.")
        : t("请选中原对话，点击「检查作品」取回配乐，也可手动导入。", "Select the original chat and check for your track, or import it manually.")}</p>
      <div class="cf-aud-actions">
        ${draft.flowCandidates?.length
          ? draft.flowCandidates.map((c) => `<button type="button" class="cf-btn cf-btn-primary" data-music-collect-id="${esc(c.id)}">${esc(c.title)} · ${esc(String(c.durationSec))}s</button>`).join("")
          : `<button type="button" class="cf-btn cf-btn-primary" id="btn-music-collect">${t("检查作品", "Check track")}</button>`}
        <button type="button" class="cf-chip" id="btn-music-forget">${t("结束本机跟踪", "Stop tracking locally")}</button>
      </div>
      <p class="cf-card-sub">${t("结束跟踪后无法再自动取回，不会取消官网创作。", "Stopping tracking prevents retrieval here. Creation on the site will continue.")}</p>`
      : page?.model ? `
      <textarea id="inp-music-prompt" class="cf-prompt-textarea" rows="3" maxlength="4000" aria-label="${promptLabel}"
        placeholder="${t("描述配乐，例如轻柔的钢琴独奏，无人声", "Describe the music, e.g. soft solo piano without vocals")}">${esc(draft.flowPrompt || "")}</textarea>
      ${flowApproval ? `<p class="cf-card-sub">${t("草稿已写入官网，尚未发送。请核对账号和描述。发送可能消耗音乐积分，随后会自动取回配乐。", "Draft ready on the site. Check your account and description. Sending may spend music credits and starts automatic retrieval.")}</p>
        <div class="cf-aud-actions"><button type="button" class="cf-btn cf-btn-primary" id="btn-music-send">${t("发送一次 · 扣点未知", "Send once · cost unknown")}</button></div>`
        : `<div class="cf-aud-actions">
          <button type="button" class="cf-btn" id="btn-music-draft">${t("准备官网草稿", "Prepare draft")}</button>
          <span class="cf-card-sub">${t("仅写入官网输入框，不发送。", "Fills the website composer without sending.")}</span>
        </div>`}`
      : page ? `<p class="cf-card-sub">${t("请在官网选择 Lyria 4 后重新连接。", "Choose Lyria 4 on the site and reconnect.")}</p>` : ""}`;
}

function renderFlowMusic(host: PanelHost, draft: AudioDraft) {
  const enabled = host.state.runtimeHealth?.musicSession === true;
  return `
    <div>
      <h3 class="cf-card-title">Google Flow Music · ${t("免 Key", "No API key")}</h3>
      ${enabled ? "" : `<p class="cf-card-sub">${t(
        "在官网选择 Lyria 4，生成并下载音乐，再导入这里。可按需授权 Google One 会员权益。音乐积分与图片、视频积分分开计算。",
        "Choose Lyria 4 on the site, generate and download your track, then import it here. Google One access is optional. Music credits are separate from image and video credits."
      )}</p>`}
    </div>
    ${enabled ? renderMusicSession(host, draft) : ""}
    <div class="cf-aud-actions">
      <button class="cf-btn" id="btn-aud-open">${t("打开 Flow Music ↗", "Open Flow Music ↗")}</button>
      <button class="cf-btn ${enabled ? "" : "cf-btn-primary"}" id="btn-aud-import">${t("导入本地音乐", "Import audio")}</button>
      <input type="file" id="inp-aud-import" accept=".mp3,.wav" hidden />
    </div>
    <p class="cf-card-sub">${t("MP3 或 WAV，最大 64 MiB。导入只在本机处理。", "MP3 or WAV up to 64 MiB. Imports stay on this device.")}</p>`;
}

function renderMusicApi({ state, esc, icons }: PanelHost, draft: AudioDraft) {
  const v4 = draft.model === "lyria-4";
  const oneTimeKey = v4 && canChooseKeyOnce(state);
  const ready = v4 ? hasGeminiKey(state) || oneTimeKey : state.apiStatus?.configured;
  const gateway = state.apiStatus?.baseUrl && state.apiStatus.baseUrl !== "https://generativelanguage.googleapis.com" &&
    state.apiStatus.effectiveAuthMode !== "vertex_adc";
  const billing = gateway
    ? t("当前使用自定义网关，实际费用以网关为准。", "Your custom gateway sets the actual price.")
    : v4
    ? t("Gemini API 每次生成或修改 $0.10，不使用会员积分。", "Gemini API charges $0.10 per generation or edit. Membership credits do not apply.")
    : state.apiStatus?.effectiveAuthMode === "vertex_adc"
    ? t("Vertex AI 单独计费，不使用会员积分。", "Vertex AI bills separately from membership credits.")
    : t("Gemini API 每次生成 $0.08，不使用会员积分。", "Gemini API charges $0.08 per generation. Membership credits do not apply.");
  const edit = state.project?.audioTracks?.find((tr: any) => tr.id === draft.editTrackId && editable(tr));
  const editing = Boolean(draft.editTrackId);
  const placeholder = editing
    ? t("例如把第 20–30 秒的鼓点换成轻打击乐，保留旋律", "Change the drums at 0:20–0:30 to light percussion. Keep the melody.")
    : t("描述配乐风格，例如温暖的合成器铺底，鼓点由慢到快", "Describe the sound, e.g. warm synth pads and a gradually building beat");
  return `
    <div class="cf-prompt-controls">
      <select class="cf-select" id="sel-aud-model" aria-label="${t("配乐模型", "Music model")}" ${editing ? "disabled" : ""}>
        <option value="lyria-4" ${v4 ? "selected" : ""}>Lyria 4</option>
        <option value="lyria-3.5" ${v4 ? "" : "selected"}>Lyria 3.5</option>
      </select>
      <span class="cf-card-sub">${v4 ? t("约 45 秒至 5 分钟 · 48 kHz", "~45 sec to 5 min · 48 kHz") : t("最长约 3 分钟 · 44.1 kHz", "Up to ~3 min · 44.1 kHz")}</span>
    </div>
    ${editing ? `<div class="cf-aud-actions">
      <span class="cf-aud-name">${edit ? t("修改", "Edit") + " · " + esc(edit.title) : t("原音轨不可用，请退出修改", "Original track unavailable. Exit editing.")}</span>
      <button class="cf-chip" id="btn-aud-cancel-edit">${t("退出修改", "Exit edit")}</button>
    </div>` : ""}
    <textarea id="inp-aud-prompt" class="cf-prompt-textarea" rows="3" aria-label="${editing ? t("修改指令", "Edit instructions") : t("配乐描述", "Music description")}"
      placeholder="${esc(placeholder)}">${esc((editing ? draft.editPrompt : state.audMusicPrompt) || "")}</textarea>
    ${editing ? "" : `
    <div class="cf-aud-actions">
      <input id="inp-aud-mood" class="cf-input" value="${esc(state.audMood || "")}" placeholder="${t("情绪（可选）", "Mood (optional)")}" aria-label="${t("情绪", "Mood")}" />
      <label class="cf-aud-inline"><input id="inp-aud-bpm" class="cf-input mono" type="number" min="1" value="${esc(String(state.audBpm ?? ""))}" /> BPM</label>
      <label class="cf-aud-inline"><input type="checkbox" id="inp-aud-instrumental" ${draft.instrumental ? "checked" : ""} />${t("纯音乐", "Instrumental")}</label>
    </div>
    ${v4 ? `<div class="cf-aud-actions">
      <input type="file" id="inp-aud-ref" accept=".mp3,.wav" hidden />
      ${draft.reference
        ? `<span class="cf-aud-name">${esc(draft.reference.name)}</span><button class="cf-chip" id="btn-aud-remove-ref">${t("移除参考", "Remove reference")}</button>`
        : `<button class="cf-chip" id="btn-aud-ref">${t("＋ 添加器乐参考", "+ Instrumental reference")}</button>`}
      <span class="cf-card-sub">${draft.reference
        ? t("点击生成才会将此文件发送到所配置的 API。", "The file is sent to your configured API only when you generate.")
        : t("仅限纯器乐，建议 3–30 秒 · MP3 / WAV ≤ 6 MiB", "No vocals. 3–30 sec recommended · MP3 / WAV ≤ 6 MiB")}</span>
    </div>` : ""}`}
    <div class="cf-prompt-controls cf-aud-submit">
      <span class="cf-card-sub">${oneTimeKey ? t("本次使用已配置的 Gemini Key，其他工具仍用 Vertex。", "Uses your Gemini key for this request only. Other tools stay on Vertex. ") : ""}${billing}${!ready && v4 ? t(" 需使用已开通付费的 Gemini API Key。", " Requires a paid Gemini API key.") : ""}</span>
      ${ready
        ? `<button class="cf-btn cf-btn-primary" id="btn-aud-run" ${editing && !edit ? "disabled" : ""}>${icons.spark} ${oneTimeKey ? t("用 Gemini Key 生成", "Generate with Gemini key") : editing ? t("生成新版本", "Create revision") : t("生成配乐", "Generate music")}</button>`
        : `<button class="cf-btn" id="btn-aud-settings">${t("打开 API 设置", "API settings")}</button>`}
    </div>`;
}

function renderVoice({ state, esc, icons }: PanelHost) {
  const voices = state.ttsVoices?.length ? state.ttsVoices : Object.keys(VOICE_EN_LABELS).map(id => ({ id, label: id }));
  return `
    <p class="cf-card-sub">${t("Gemini 3.8 Flash TTS · WAV 旁白，API 单独计费。", "Gemini 3.8 Flash TTS · WAV voiceover, billed through the API.")}</p>
    <textarea id="inp-aud-tts" class="cf-prompt-textarea" rows="3" aria-label="${t("旁白文稿", "Voiceover script")}"
      placeholder="${t("输入中文或英文旁白文稿…", "Enter a voiceover script in Chinese or English…")}">${esc(state.audTtsText || "")}</textarea>
    <div class="cf-prompt-controls">
      <select id="sel-aud-voice" class="cf-select" aria-label="${t("旁白音色", "Voice")}">
        ${voices.map((v: any) => `<option value="${esc(v.id)}" ${(state.audVoice || "Kore") === v.id ? "selected" : ""}>${esc(isEn() ? v.enLabel || VOICE_EN_LABELS[v.id] || v.label || v.id : v.label)}</option>`).join("")}
      </select>
      ${state.apiStatus?.configured
        ? `<button class="cf-btn cf-btn-primary" id="btn-aud-run">${icons.spark} ${t("生成 WAV 旁白", "Generate voiceover")}</button>`
        : `<button class="cf-btn" id="btn-aud-settings">${t("打开 API 设置", "API settings")}</button>`}
    </div>`;
}

function renderTrack({ state, esc }: PanelHost, track: any) {
  const src = state.imageCache.get(track.path);
  const field = track.kind === "music" ? "bgmPath" : "voicePath";
  const assigned = state.project?.timeline?.[field] === track.path;
  const label = track.musicJobId ? "Flow Music" : track.kind === "tts" ? t("旁白", "Voice")
    : track.model === "lyria-4" ? "Lyria 4"
    : track.model === "lyria-3.5" ? "Lyria 3.5"
    : track.operation === "import" ? t("本地", "Local") : t("配乐", "Music");
  const seconds = Math.round(track.durationSec);
  const duration = Number.isFinite(seconds) && seconds > 0
    ? Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0") : "";
  return `<div class="cf-media-row">
    <div class="cf-aud-track">
      <span class="cf-role-pill">${label}</span>
      <strong class="cf-aud-name" title="${esc(track.path)}">${esc(track.title)}</strong>
      <span class="mono">${duration}</span>
    </div>
    ${src ? `<audio controls preload="metadata" aria-label="${esc(track.title)}" src="${esc(src)}"></audio>` : ""}
    <div class="cf-aud-actions">
      ${src ? "" : `<button class="cf-chip" data-aud-load="${esc(track.path)}">${state.assetErrors?.has(track.path) ? t("重试试听", "Retry preview") : t("试听", "Listen")}</button>`}
      ${editable(track) ? `<button class="cf-chip" data-aud-edit="${esc(track.id)}">${t("修改 · API", "Edit · API")}</button>` : ""}
      <button class="cf-chip" data-aud-assign="${esc(track.id)}" ${assigned ? "disabled" : ""}>${assigned ? t("已挂入时间线", "On timeline") : t("挂入时间线", "Add to timeline")}</button>
    </div>
  </div>`;
}

export function renderAudioView(host: PanelHost): string {
  const draft = draftFor(host.state);
  const tracks = host.state.project?.audioTracks || [];
  const sources = [["flow", "Flow Music"], ["music", "Lyria API"], ["tts", t("旁白", "Voice")]];
  return `<div class="cf-module-shell cf-aud-studio">
    <div class="cf-module-main">
      <section class="cf-card">
        <div class="cf-card-head">
          <h3 class="cf-card-title">${t("音轨工坊", "Audio Studio")}</h3>
          <div class="cf-seg" role="group" aria-label="${t("音频来源", "Audio source")}">
            ${sources.map(([id, label]) => `<button class="cf-seg-btn ${draft.source === id ? "is-active" : ""}" id="btn-aud-${id}" aria-pressed="${draft.source === id}">${label}</button>`).join("")}
          </div>
        </div>
        ${draft.source === "flow" ? renderFlowMusic(host, draft) : draft.source === "music" ? renderMusicApi(host, draft) : renderVoice(host)}
      </section>
      <section class="cf-card">
        <h3 class="cf-card-title">${t("工程音轨", "Project tracks")} · ${tracks.length}</h3>
        <div class="cf-media-list">
          ${tracks.length ? [...tracks].reverse().map(track => renderTrack(host, track)).join("")
            : `<p class="cf-card-sub">${t("导入或生成音轨后，可在这里试听并挂入时间线。", "Import or generate a track to preview it and add it to the timeline.")}</p>`}
        </div>
      </section>
    </div>
  </div>`;
}

function validateAudio(file: File, maxMiB: number) {
  if (!/\.(mp3|wav)$/i.test(file.name) || !file.size || file.size > maxMiB * MiB)
    throw new Error(t(`请选择非空的 MP3 或 WAV 文件，最大 ${maxMiB} MiB。`, `Choose a non-empty MP3 or WAV up to ${maxMiB} MiB.`));
}

function readAudio(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(t("无法读取音频文件。", "Could not read the audio file.")));
    reader.readAsDataURL(blob);
  });
}

function requireCurrent(state: any, draft: AudioDraft, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (state.project?.id !== draft.projectId || state.audDraft !== draft)
    throw new Error(t("工程已切换，操作已停止。", "The project changed. Operation stopped."));
}

// Bounded frames keep large WAV files out of a single MCP message.
async function importMusic(host: PanelHost, draft: AudioDraft, file: File, signal?: AbortSignal) {
  const partSize = 3 * MiB;
  const { callTool, state } = host;
  const projectId = draft.projectId;
  let transferId: string | undefined;
  try {
    for (let offset = 0; offset < file.size; offset += partSize) {
      requireCurrent(state, draft, signal);
      const part = await readAudio(file.slice(offset, offset + partSize));
      requireCurrent(state, draft, signal);
      const res = await callTool("studio_flow_music", {
        action: "import", projectId, name: file.name, total: file.size, offset, transferId, chunk: part.split(",")[1],
      });
      if (res.audio && offset + partSize >= file.size) return res;
      transferId = res.transferId || transferId;
      if (!transferId || res.offset !== offset + partSize)
        throw new Error(t("导入进度不一致，请重新选择文件。", "Import interrupted. Choose your file again."));
    }
    throw new Error(t("音频导入未完成。", "Audio import incomplete."));
  } catch (error) {
    if (transferId) await callTool("studio_flow_music", { action: "cancel", transferId }).catch(() => {});
    throw error;
  }
}

async function generateTrack(host: PanelHost, draft: AudioDraft, signal?: AbortSignal) {
  const { state, callTool } = host;
  const { projectId, source, model, reference, editTrackId } = draft;
  requireCurrent(state, draft, signal);
  if (source === "tts") {
    return callTool("generate_audio", {
      projectId, kind: "tts", prompt: state.audTtsText.trim(), voiceName: state.audVoice || "Kore",
    });
  }
  const oneTimeKey = model === "lyria-4" && canChooseKeyOnce(state);
  if (source !== "music" || (!oneTimeKey && (!state.apiStatus?.configured || (model === "lyria-4" && !hasGeminiKey(state)))))
    throw new Error(t("请先检查 API 设置。", "Check API settings first."));
  const args: Record<string, unknown> = { projectId, kind: "music", model };
  if (oneTimeKey) args.useGeminiKey = true;
  if (editTrackId) {
    if (model !== "lyria-4" || !state.project?.audioTracks?.some((tr: any) => tr.id === editTrackId && editable(tr)))
      throw new Error(t("原音轨不可用，无法修改。", "The original track is unavailable for editing."));
    args.prompt = draft.editPrompt?.trim();
    args.editTrackId = editTrackId;
  } else {
    args.prompt = state.audMusicPrompt.trim();
    args.mood = state.audMood?.trim() || undefined;
    args.bpm = state.audBpm || undefined;
    args.instrumental = draft.instrumental;
    if (model === "lyria-4" && reference) {
      const mime = /\.mp3$/i.test(reference.name) ? "audio/mpeg" : "audio/wav";
      args.referenceDataUrl = await readAudio(reference.slice(0, reference.size, mime));
      requireCurrent(state, draft, signal);
    }
  }
  return callTool("generate_audio", args);
}

async function runAudio(host: PanelHost, draft: AudioDraft, file?: File) {
  const { state, setBusy, getBusySignal, clearBusy, toast, ensureAsset, hydrate } = host;
  if (state.busy || state.audDraft !== draft || draft.projectId !== state.project?.id) return;
  const voice = draft.source === "tts";
  if (file) {
    if (draft.source !== "flow") return;
    try { validateAudio(file, 64); } catch (e: any) { return toast(e.message, "error"); }
  } else {
    if (draft.source === "flow") return;
    const prompt = voice ? state.audTtsText : draft.editTrackId ? draft.editPrompt : state.audMusicPrompt;
    if (!prompt?.trim()) return toast(voice ? t("请输入旁白文稿。", "Enter a voiceover script.") :
      draft.editTrackId ? t("请输入修改指令。", "Enter edit instructions.") : t("请输入配乐描述。", "Describe the music."), "error");
  }

  const model = draft.model === "lyria-4" ? "Lyria 4" : "Lyria 3.5";
  if (file) setBusy(t("Flow Music · 正在导入本地音乐", "Flow Music · Importing local music"), file.name);
  else if (voice) setBusy(t("Gemini 3.8 Flash TTS 正在合成旁白", "Generating voiceover with Gemini 3.8 Flash TTS"), "WAV");
  else setBusy(t(`${model} 正在创作配乐`, `Composing with ${model}`), t("生成可能需要几分钟，请勿重复提交。", "This can take a few minutes. Please submit only once."));
  const signal = getBusySignal?.();
  try {
    const result = file ? await importMusic(host, draft, file, signal) : await generateTrack(host, draft, signal);
    if (!result?.audio?.path || !result.project) throw new Error(t("未收到音轨，请检查原工程。", "No track returned. Check the original project."));
    if (state.project?.id !== draft.projectId || (draft.projectId && result.project.id !== draft.projectId) || state.audDraft !== draft)
      return toast(t("音轨已保存，请回原工程查看。", "Track saved. Return to the original project to view it."), "info");
    draft.editTrackId = draft.editPrompt = undefined;
    draft.reference = undefined;
    hydrate(file ? { ...result, audioPreviewFile: file } : result);
    const preview = await ensureAsset(result.audio.path);
    if (state.project?.id !== result.project.id) return;
    if (!preview) toast(t("音轨已保存，暂时无法试听。可稍后重试试听。", "Track saved. Preview is unavailable. Try listening again later."), "info");
    else toast(file ? t("已导入本地音乐。", "Local track imported.") : t("已保存新音轨。", "New track saved."), "accent");
  } catch (err: any) {
    if (!signal?.aborted) toast(err?.message || t("音频处理失败。", "Audio operation failed."), "error");
  } finally {
    clearBusy();
  }
}

function stopMusicChecks(draft: AudioDraft) {
  if (draft.flowCheck?.timer != null) clearTimeout(draft.flowCheck.timer);
  draft.flowCheck = undefined;
}

function musicPanelActive(state: any, draft: AudioDraft) {
  return state.audDraft === draft && state.project?.id === draft.projectId &&
    state.activeModule === "audio" && draft.source === "flow" && state.runtimeHealth?.musicSession === true;
}

// Only a successful send starts this bounded chain. A restored pendingId is
// for manual recovery and never implicitly grants another download attempt.
function scheduleMusicCheck(host: PanelHost, draft: AudioDraft, check: MusicCheck) {
  if (draft.flowCheck !== check) return;
  const pendingId = draft.flowPending;
  const delay = MUSIC_CHECK_DELAYS[check.attempt++];
  if (!pendingId || !musicPanelActive(host.state, draft) || !delay || Date.now() + delay > check.deadline) {
    stopMusicChecks(draft);
    return;
  }
  check.timer = setTimeout(() => {
    if (draft.flowCheck !== check) return;
    check.timer = undefined;
    const active = musicPanelActive(host.state, draft) && draft.flowPending === pendingId &&
      document.getElementById("btn-music-collect");
    if (!active || host.state.busy || Date.now() > check.deadline) {
      stopMusicChecks(draft);
      if (active) host.render();
      return;
    }
    return runMusicSession(host, draft, "collect", check);
  }, delay);
}

function disconnectMusic(draft: AudioDraft) {
  stopMusicChecks(draft);
  draft.song = draft.flowCandidates = draft.flowConnection = draft.flowApproval = draft.flowNote = undefined;
}

async function runMusicSession(host: PanelHost, draft: AudioDraft, action: SessionAction, auto?: MusicCheck, candidateId?: string) {
  const { state, callTool, toast } = host;
  if (state.busy || state.runtimeHealth?.musicSession !== true || draft.source !== "flow" ||
      state.audDraft !== draft || state.project?.id !== draft.projectId) return;
  const { flowConnection: page, flowApproval: approval, flowPending: pendingId } = draft;
  const prompt = page && page.profile === draft.flowPromptProfile ? draft.flowPrompt?.trim() || "" : "";
  const args: Record<string, unknown> = { action };
  if (action === "reviewExisting" || action === "collectExisting") {
    if (pendingId || approval) return;
    if (action === "collectExisting") {
      if (!draft.song || !draft.projectId) return;
      args.selectionId = draft.song.selectionId;
      if (candidateId) args.candidateId = candidateId;
    }
    disconnectMusic(draft);
  } else if (action === "collect" || action === "forget") {
    if (!pendingId) return;
    args.pendingId = pendingId;
    draft.backgroundUntil = undefined;
    if (action === "collect" && candidateId) args.candidateId = candidateId;
  } else if (action === "draft" || action === "confirmSend") {
    if (pendingId || !page?.connectionId || !page.model) return;
    if (!prompt) return toast(t("请输入配乐描述。", "Describe the music."), "error");
    args.prompt = prompt;
    if (action === "draft") {
      if (approval) return;
      args.connectionId = page.connectionId;
    } else {
      if (!approval) return;
      if (approval.prompt !== prompt || approval.expiresAt <= Date.now()) {
        disconnectMusic(draft);
        draft.flowNote = t("确认已失效。请检查官网草稿，清空后重新连接。", "Confirmation expired. Review and clear the draft on the site, then reconnect.");
        return host.render();
      }
      args.approvalId = approval.id;
      args.acceptUnpriced = true;
      if (state.runtimeHealth.backgroundMusic===true) args.background=true;
    }
  }
  // Consume the local confirmation before any await, including a cancelled or uncertain send.
  if (!auto) stopMusicChecks(draft);
  if (action === "inspect" || action === "confirmSend") {
    draft.backgroundUntil = undefined;
    disconnectMusic(draft);
  }
  const check = action === "confirmSend"
    ? (draft.flowCheck = { attempt: 0, deadline: Date.now() + 120_000 })
    : auto;
  const busy = {
    reviewExisting: t("核对当前音乐对话","Checking current chat"),
    collectExisting: t("取回已有歌曲","Importing track"),
    inspect: t("连接音乐对话", "Connecting to music chat"),
    draft: t("准备官网草稿", "Preparing draft"),
    confirmSend: t("发送一次，请勿重复提交", "Sending once. Do not resubmit."),
    collect: t("检查作品及本次下载", "Checking track and download"),
    forget: t("结束本机跟踪", "Stopping local tracking"),
  };
  host.setBusy("Flow Music", busy[action]);
  const signal = host.getBusySignal?.();
  try {
    requireCurrent(state, draft, signal);
    if (!draft.projectId && (action === "inspect" || action === "reviewExisting")) {
      const fresh = await callTool("studio_create_project", { mode: "audio", title: t("Flow Music 配乐", "Flow Music soundtrack") });
      requireCurrent(state, draft, signal);
      if (!fresh?.project?.id) throw new Error(t("未能创建本地工程。", "Could not create a local project."));
      draft.projectId = fresh.project.id;
      host.hydrate({ ...fresh, requestedMode: "audio" });
      requireCurrent(state, draft, signal);
    }
    if (!draft.projectId) return;
    const result = await callTool("studio_flow_music", { ...args, projectId: draft.projectId });
    requireCurrent(state, draft, signal);
    if (draft.source !== "flow" || state.runtimeHealth?.musicSession !== true) {
      stopMusicChecks(draft);
      return;
    }
    const invalid = t("无法核对音乐任务，请重新连接。", "Could not verify this music request. Reconnect to check.");
    if (result?.pending && (result.pending !== true || typeof result.pendingId !== "string" || !result.pendingId))
      throw new Error(invalid);
    draft.backgroundUntil=Number.isSafeInteger(result?.backgroundUntil) ? result.backgroundUntil : undefined;
    if (action === "reviewExisting") {
      const hasSingle = Boolean(result?.selectionId && result.profile && result.title && Number.isSafeInteger(result.durationSec));
      const hasMulti = Boolean(result?.selectionId && result.profile && validCandidates(result.candidates));
      if (!hasSingle && !hasMulti) throw new Error(invalid);
      draft.song = result;
    } else if (action === "inspect" || action === "draft") {
      if (!result?.connectionId || !result.profile || (action === "draft" &&
          (page?.profile !== result.profile || page?.model !== result.model || prompt !== draft.flowPrompt?.trim()))) throw new Error(invalid);
      const { connectionId, profile, model, credits, plan, grantPending } = result;
      if (draft.flowPromptProfile !== profile) {
        draft.flowPrompt = draft.flowPromptProfile = draft.flowApproval = undefined;
      }
      draft.flowConnection = { connectionId, profile, model, credits, plan, grantPending };
      draft.flowPending = result.pending ? result.pendingId : undefined;
      draft.flowCandidates = result.pending && result.needsChoice === true && validCandidates(result.candidates)
        ? result.candidates : undefined;
      if (draft.flowCandidates) draft.backgroundUntil = undefined;
      draft.flowNote = draft.flowCandidates
        ? t(result.message || "本次回复生成了多首候选曲目，请选择要取回的一首。", "Multiple tracks are ready. Choose one to import.")
        : undefined;
      if (action === "draft" && !draft.flowPending) {
        if (result.approvalId && Number.isSafeInteger(result.expiresAt) && result.expiresAt > Date.now() &&
            Number.isSafeInteger(credits) && credits > 0) {
          draft.flowApproval = { id: result.approvalId, expiresAt: result.expiresAt, prompt };
        } else {
          disconnectMusic(draft);
          draft.flowNote = t("草稿已写入，尚未发送。当前只能在官网核对并发送，再手动导入作品。", "Draft prepared, not sent. Review and send on the site, then import the track manually.");
        }
      }
    } else if (action === "forget") {
      if (!result?.forgotten) throw new Error(invalid);
      disconnectMusic(draft);
      draft.flowPending = undefined;
      draft.flowNote = t("已结束本机跟踪，官网创作不受影响。", "Local tracking stopped. Creation on the site is unaffected.");
    } else if (result?.pending) {
      if (pendingId && result.pendingId !== pendingId) throw new Error(invalid);
      draft.flowPending = result.pendingId;
      draft.flowCandidates = validCandidates(result.candidates) ? result.candidates : undefined;
      if (draft.flowCandidates) draft.backgroundUntil = undefined;
      const retryable = result.retryable === true && !result.downloadAttempted && !draft.flowCandidates;
      if (!draft.backgroundUntil && check && (action === "confirmSend" || retryable)) scheduleMusicCheck(host, draft, check);
      else stopMusicChecks(draft);
      draft.flowNote = action === "confirmSend"
        ? t("已发送一次，请勿重复发送。", "Sent once. Do not send again.")
        : draft.flowCandidates
        ? t(result.message || "本次回复生成了多首候选曲目，请选择要取回的一首。", "Multiple tracks are ready. Choose one to import.")
        : draft.flowCheck ? t("尚未匹配到作品，请勿重复发送。", "No matching track yet. Do not resend.")
        : t(result.message || "未能取回配乐。请先核对原对话和下载，避免重复操作。",
            retryable ? "No unique match yet. Check later or import manually. Do not resend."
                      : "Check the original chat and your downloads before trying again.");
    } else {
      if ((action !== "collect" && action !== "collectExisting") || !result?.audio?.path || result.project?.id !== draft.projectId) throw new Error(invalid);
      disconnectMusic(draft);
      draft.flowPending = draft.flowPrompt = draft.flowPromptProfile = undefined;
      const bgm = result.project.timeline?.bgmPath;
      draft.flowNote = bgm && bgm !== result.audio.path
        ? t("配乐已保存，时间线保留原配乐。可在工程音轨中切换。", "Track saved. Your existing timeline music was kept. Switch it in Project tracks.")
        : bgm ? t("配乐已保存并加入时间线。", "Track saved and added to the timeline.")
        : t("配乐已保存，可从工程音轨加入时间线。", "Track saved. Add it to the timeline from Project tracks.");
      host.hydrate(result);
      const preview = await host.ensureAsset(result.audio.path).catch(() => null);
      requireCurrent(state, draft, signal);
      if (!preview) toast(t("配乐已保存，暂时无法试听。", "Track saved. Preview unavailable."), "info");
    }
  } catch (err: any) {
    stopMusicChecks(draft);
    if (state.audDraft !== draft || state.project?.id !== draft.projectId) return;
    if (auto && draft.flowPending) {
      draft.flowNote = t("自动查收已停止。请先核对原对话和下载，避免重复操作。", "Automatic checks stopped. Check the original chat and your downloads before trying again.");
    }
    if (action === "confirmSend" || action === "draft") {
      disconnectMusic(draft);
      draft.flowNote = action === "confirmSend"
        ? t("发送状态未确认。请重新连接并核对原对话，避免重复发送。", "Send status uncertain. Reconnect and check the original chat before sending again.")
        : t("请检查官网输入框，确认草稿后重新连接。", "Check the draft on the site, then reconnect.");
    }
    if (!signal?.aborted) toast(err?.message || t("音乐操作失败。", "Music operation failed."), "error");
  } finally {
    host.clearBusy();
  }
}

export function bindAudioEvents(host: PanelHost) {
  const { state, render, callTool, ensureAsset, scheduleSave, toast } = host;
  const draft = draftFor(state);
  const el = (id: string) => document.getElementById(id);
  const current = () => !state.busy && state.project?.id === draft.projectId && state.audDraft === draft;
  // Busy indicators and asset previews also rerender the whole panel. Keep
  // the outstanding timer across those renders, but never across navigation.
  if (host.renderSignal) {
    host.renderSignal.addEventListener("abort", () => {
      if (!musicPanelActive(state, draft)) stopMusicChecks(draft);
    }, { once: true });
    window.addEventListener("pagehide", () => stopMusicChecks(draft), { once: true, signal: host.renderSignal });
  }
  function select(source: AudioSource, editTrackId?: string) {
    if (!current() || (source === draft.source && !editTrackId)) return;
    state.audioTab = source === "tts" ? "tts" : "music";
    disconnectMusic(draft);
    draft.source = source;
    draft.reference = draft.editPrompt = undefined;
    draft.editTrackId = editTrackId;
    if (editTrackId) draft.model = "lyria-4";
    render();
    if (editTrackId) el("inp-aud-prompt")?.focus();
  }
  for (const source of ["flow", "music", "tts"] as const) {
    el(`btn-aud-${source}`)?.addEventListener("click", () => select(source));
  }
  el("btn-aud-settings")?.addEventListener("click", () => host.openSettingsModal?.("api"));
  const { flowApproval, flowPending, flowConnection, song, flowCandidates } = draft;
  for (const [name, action] of [["connect", "inspect"], ["draft", "draft"], ["send", "confirmSend"],
    ["existing","reviewExisting"], ["receive","collectExisting"], ["collect", "collect"], ["forget", "forget"]] as const) {
    el(`btn-music-${name}`)?.addEventListener("click", (event) => {
      if (event.detail > 1 || draft.flowApproval !== flowApproval || draft.flowPending !== flowPending ||
          draft.song !== song || draft.flowCandidates !== flowCandidates) return;
      return runMusicSession(host, draft, action);
    });
  }
  document.querySelectorAll<HTMLElement>("[data-music-receive-id]").forEach((button) => {
    button.addEventListener("click", (event) => {
      if (event.detail > 1 || draft.flowApproval !== flowApproval || draft.flowPending !== flowPending ||
          draft.song !== song || draft.flowCandidates !== flowCandidates) return;
      return runMusicSession(host, draft, "collectExisting", undefined, button.dataset.musicReceiveId);
    });
  });
  document.querySelectorAll<HTMLElement>("[data-music-collect-id]").forEach((button) => {
    button.addEventListener("click", (event) => {
      if (event.detail > 1 || draft.flowApproval !== flowApproval || draft.flowPending !== flowPending ||
          draft.song !== song || draft.flowCandidates !== flowCandidates) return;
      return runMusicSession(host, draft, "collect", undefined, button.dataset.musicCollectId);
    });
  });
  el("inp-music-prompt")?.addEventListener("input", (event) => {
    if (!current() || draft.source !== "flow" || !flowConnection || draft.flowConnection !== flowConnection) return;
    const input = event.target as HTMLTextAreaElement;
    draft.flowPromptProfile = flowConnection.profile;
    draft.flowPrompt = input.value;
    if (draft.flowApproval) {
      draft.flowApproval = undefined;
      draft.flowNote = t("描述已改动。请清空官网旧草稿后重新准备。", "Description changed. Clear the previous draft on the site before preparing again.");
      render();
      const next = el("inp-music-prompt") as HTMLTextAreaElement | null;
      next?.focus();
      next?.setSelectionRange?.(input.selectionStart, input.selectionEnd);
    }
  });
  el("btn-aud-open")?.addEventListener("click", async (event) => {
    if (!current() || draft.source !== "flow" || event.detail > 1) return;
    if (draft.flowConnection || draft.flowCheck) {
      disconnectMusic(draft);
      render();
    }
    try {
      const result = await callTool("studio_flow_music", { action: "open" });
      if (current() && result?.reused) toast(t("Flow Music 已在 Ego-lite 的 Craft Flow 工作区打开。选好对话后，点「连接当前音乐对话」。", "Flow Music is already open in the Craft Flow space in Ego-lite. Select your chat and choose Connect current music chat."), "info");
    }
    catch (err: any) { toast(err?.message || t("无法打开 Flow Music。", "Could not open Flow Music."), "error"); }
  });
  el("btn-aud-import")?.addEventListener("click", () => {
    if (!current()) return;
    if (draft.flowCheck) {
      stopMusicChecks(draft);
      render();
    }
    el("inp-aud-import")?.click();
  });
  el("inp-aud-import")?.addEventListener("change", (event) => {
    const file = (event.target as HTMLInputElement).files?.[0];
    (event.target as HTMLInputElement).value = "";
    if (file && current()) {
      stopMusicChecks(draft);
      if (draft.flowApproval) {
        disconnectMusic(draft);
        render();
      }
      return runAudio(host, draft, file);
    }
  });
  el("sel-aud-model")?.addEventListener("change", (event) => {
    if (!current() || draft.editTrackId) return;
    draft.model = (event.target as HTMLSelectElement).value === "lyria-3.5" ? "lyria-3.5" : "lyria-4";
    draft.reference = undefined;
    render();
  });
  el("btn-aud-ref")?.addEventListener("click", () => el("inp-aud-ref")?.click());
  el("inp-aud-ref")?.addEventListener("change", (event) => {
    const file = (event.target as HTMLInputElement).files?.[0];
    (event.target as HTMLInputElement).value = "";
    if (!file || !current() || draft.source !== "music" || draft.model !== "lyria-4" || draft.editTrackId) return;
    try {
      validateAudio(file, 6);
      draft.reference = file;
      render();
    } catch (err: any) { toast(err.message, "error"); }
  });
  el("btn-aud-remove-ref")?.addEventListener("click", () => {
    draft.reference = undefined;
    render();
  });
  el("btn-aud-cancel-edit")?.addEventListener("click", () => {
    draft.editTrackId = draft.editPrompt = undefined;
    render();
  });
  el("inp-aud-prompt")?.addEventListener("input", (event) => {
    const value = (event.target as HTMLTextAreaElement).value;
    if (draft.editTrackId) draft.editPrompt = value;
    else state.audMusicPrompt = value;
  });
  el("inp-aud-mood")?.addEventListener("input", (event) => { state.audMood = (event.target as HTMLInputElement).value; });
  el("inp-aud-bpm")?.addEventListener("input", (event) => { state.audBpm = Number((event.target as HTMLInputElement).value) || ""; });
  el("inp-aud-instrumental")?.addEventListener("change", (event) => { draft.instrumental = (event.target as HTMLInputElement).checked; });
  el("inp-aud-tts")?.addEventListener("input", (event) => { state.audTtsText = (event.target as HTMLTextAreaElement).value; });
  el("sel-aud-voice")?.addEventListener("change", (event) => { state.audVoice = (event.target as HTMLSelectElement).value; });
  el("btn-aud-run")?.addEventListener("click", () => runAudio(host, draft));

  document.querySelectorAll<HTMLElement>("[data-aud-load]").forEach((button) => {
    button.addEventListener("click", async () => {
      if (!current()) return;
      const path = button.dataset.audLoad!;
      state.failedAssets?.delete(path);
      const preview = await ensureAsset(path);
      if (!current()) return;
      if (!preview) toast(state.assetErrors?.get(path) || t("暂时无法试听，请稍后重试。", "Preview is unavailable. Please try again later."), "error");
      render();
    });
  });
  document.querySelectorAll<HTMLElement>("[data-aud-edit]").forEach((button) => {
    button.addEventListener("click", () => select("music", button.dataset.audEdit));
  });
  document.querySelectorAll<HTMLElement>("[data-aud-assign]").forEach((button) => {
    button.addEventListener("click", () => {
      const track = state.project?.audioTracks?.find((tr: any) => tr.id === button.dataset.audAssign);
      if (!current() || !track) return;
      const timeline = state.project.timeline ||= { clips: [] };
      if (track.kind === "music") {
        if (timeline.bgmPath !== track.path) timeline.bgmStartSec = 0;
        timeline.bgmPath = track.path;
      } else timeline.voicePath = track.path;
      scheduleSave(false);
      render();
      toast(t("已挂入时间线。", "Added to timeline."), "accent");
    });
  });
}
