import { isEn, t } from "../i18n";
import type { PanelHost } from "./studio-panels";

const packs = {
  "gear-foundry": {
    requests: 10,
    local: ["blades", "ranged", "helms", "armor", "gloves", "boots", "shields", "rings", "amulets", "arcane"],
    ai: ["theme"],
  },
  "sticker-factory": {
    requests: 4,
    local: ["sheet1", "sheet2", "sheet3", "sheet4"],
    ai: ["imagePath", "theme"],
  },
  "commerce-director": {
    requests: 3,
    local: ["imagePath", "title", "tagline"],
    ai: ["imagePath", "title", "tagline", "theme", "lyria"],
  },
};

type PackId = keyof typeof packs;
type Values = Record<string, any>;

// Never let a user pack with a similar name request a built-in billing confirmation.
export function flagshipId(pack: any): PackId | null {
  return pack?.source === "builtin" && Object.hasOwn(packs, pack.id) ? pack.id : null;
}

export function isFlagshipCard(item: any) {
  return item?.builtin === true && item.origin === "official" && Object.hasOwn(packs, item.id);
}

export function flagshipFields(id: PackId, values: Values) {
  return packs[id][values.mode === "ai" ? "ai" : "local"];
}

type Resume = { projectId: string; runId: string; count: number };
// Neither an imported draft nor a saved recipe may opt into reuse or billing.
const selections = new WeakMap<Values, Resume>();
const pending = new WeakMap<Values, symbol>();
// A lookup stays in this panel, bound to the project from which it was made.
// The source project is never opened or made active by browsing or reusing it.
type Lookup = { owner?: string; rows: { source: Resume; date: string }[]; index: number };
const lookups = new WeakMap<Values, Lookup>();

function latestRun(id: PackId, project?: Values) {
  const runs = project?.workflowRuns;
  if (!Array.isArray(runs)) return;
  for (let i = runs.length - 1; i >= 0; i--) {
    if (runs[i]?.workflowId === id) return runs[i];
  }
}

function reusable(id: PackId, project?: Values): Resume | undefined {
  const projectId = project?.id;
  const run = latestRun(id, project);
  const count = run?.reusableCount;
  if (!["failed_partial", "cancelled_partial"].includes(run?.status) || typeof projectId !== "string" || !projectId.trim() ||
      typeof run.runId !== "string" || !run.runId.trim() || !Number.isInteger(count) ||
      count <= 0 || count > packs[id].requests) return;
  return { projectId, runId: run.runId, count };
}

function lookupFor(values: Values, project?: Values) {
  const lookup = lookups.get(values);
  if (values.mode === "ai" && lookup?.owner === project?.id) return lookup;
  lookups.delete(values);
}

function candidateFor(id: PackId, values: Values, project?: Values) {
  const lookup = lookupFor(values, project);
  return lookup?.rows[lookup.index]?.source ?? reusable(id, project);
}

function sameSource(a?: Resume, b?: Resume) {
  return a?.projectId === b?.projectId && a?.runId === b?.runId && a?.count === b?.count;
}

export function isLocalFlagshipReuse(id: PackId, values: Values, project?: Values) {
  const resume = selections.get(values);
  return values.mode === "ai" && resume?.count === packs[id].requests &&
    !(id === "commerce-director" && values.lyria === true) && sameSource(resume, candidateFor(id, values, project));
}

function reuseGuide(id: PackId, localOnly: boolean) {
  if (localOnly) return id === "gear-foundry"
    ? t("请使用相同主题。本机会核对主题和已生成的图片。", "Use the same theme. The theme and saved images are checked locally.")
    : t("请使用相同主题和原图。本机会核对主题、原图和已生成的图片。", "Use the same theme and original image. Both are checked locally along with the saved images.");
  return id === "gear-foundry"
    ? t("复用时须使用相同主题。计费前会核对主题和已生成的图片。", "Reuse requires the same theme. We check the theme and saved images before billing.")
    : t("复用时主题和原图须与上次相同。计费前会核对主题、原图和已生成的图片。", "Reuse requires the same theme and original image. We check both and the saved images before billing.");
}

function cost(id: PackId, values: Values, resume?: Resume) {
  const n = packs[id].requests - (resume?.count ?? 0);
  const music = id === "commerce-director" && values.lyria === true;
  if (resume && n === 0) {
    const reused = t(`复用全部 ${resume.count} 张图，0 次生图请求。`, `Reuse all ${resume.count} images. 0 image requests. `);
    if (music) return reused + t(
      "原图留在本机。仅发送包含主题的配乐提示词，调用 1 次 Lyria 4。若上次已生成配乐，本次可能重复计费。",
      "The original image stays on this device. Only the music prompt, including your theme, is sent for one Lyria 4 request. If music was already generated, you may be charged again.",
    );
    return reused + t(
      `全程在本机制作${id === "commerce-director" ? "，使用本机合成配乐" : ""}。不上传图片或提示词，不调用 API。`,
      `Render locally${id === "commerce-director" ? " with a locally composed soundtrack" : ""}. No image or prompt uploads. No API calls.`,
    );
  }
  return t(
    `${resume ? `复用 ${resume.count} 张，仅补 ${n} 次生图请求` : `发起 ${n} 次生图请求`}${music ? "，另调用 1 次 Lyria 4 配乐" : ""}。通过已配置的 Gemini 或 Vertex AI 按量计费，不使用 Google Flow 会员积分。`,
    `${resume ? `Reuse ${resume.count} ${resume.count === 1 ? "image" : "images"}. Only ` : ""}${n} image ${n === 1 ? "request" : "requests"} via your configured Gemini or Vertex AI endpoint${music ? " plus one Lyria 4 music request" : ""}. API charges apply separately from Flow credits.`,
  );
}

function localGuide(id: PackId) {
  if (id === "gear-foundry") return t(
    "每类一张绿幕图，5 列 × 2 行。逐类检查顺序后，导出 100 件透明装备、游戏图集和坐标清单。",
    "Use one green-screen sheet per category, 5 columns by 2 rows. Check the order to export 100 transparent icons, an atlas and coordinates.");
  if (id === "sticker-factory") return t(
    "准备 4 张原生透明 PNG，每张 3 列 × 2 行。按从左到右、从上到下的顺序切出 24 张表情，附封面和图标。",
    "Choose four transparent PNG sheets, 3 columns by 2 rows. The 24 stickers are cut in reading order, with a cover and tray icon.");
  return t("选择一张商品图，自动剪成带本地配乐的竖屏广告。标题和文案可留空。", "Choose one product shot for a vertical ad with a locally composed soundtrack. The title and tagline are optional.");
}

export function renderFlagship(id: PackId, values: Values, project?: Values) {
  const ai = values.mode === "ai";
  const lookup = lookupFor(values, project);
  const candidate = ai ? candidateFor(id, values, project) : undefined;
  if (!sameSource(selections.get(values), candidate)) selections.delete(values);
  const resume = selections.get(values);
  const localOnly = isLocalFlagshipReuse(id, values, project);
  const n = packs[id].local.length;
  const batch = !ai && id !== "commerce-director";
  return `<div class="cf-flagship">
    <div class="cf-seg cf-pop-modes" role="group" aria-label="${t("制作方式", "Production mode")}">
      <button type="button" class="cf-seg-btn ${ai ? "" : "is-active"}" data-flagship-mode="local" aria-pressed="${!ai}">${t("本地制作", "Local")}</button>
      <button type="button" class="cf-seg-btn ${ai ? "is-active" : ""}" data-flagship-mode="ai" aria-pressed="${ai}">${localOnly ? t("复用 AI 图片", "Reuse AI images") : t("AI 生成 · 付费", "AI · Paid API")}</button>
    </div>
    <div class="cf-flagship-guide${ai && !localOnly ? " is-paid" : ""}">
      ${ai ? `<button type="button" class="cf-chip" id="flagship-find">${t("查找中断任务", "Find interrupted runs")}</button>` : ""}
      ${lookup?.rows.length ? `<label class="cf-field">${t("选择素材来源（不会切换工程），然后勾选复用", "Select a source, then check Reuse. Your project stays open.")}
        <select class="cf-select" id="flagship-source">
          <option value="-1">${t("当前工程", "Current project")}</option>
          ${lookup.rows.map(({ source, date }, i) => `<option value="${i}" ${i === lookup.index ? "selected" : ""}>${t(`${source.count} 张图`, `${source.count} ${source.count === 1 ? "image" : "images"}`)} · ${date}</option>`).join("")}
        </select>
      </label>` : ""}
      ${candidate ? `<label class="cf-flow-toggle">
        <input id="flagship-resume" type="checkbox" ${resume ? "checked" : ""}/>
        <span>${t(`复用上次中断前完成的 ${candidate.count} 张图`, `Reuse ${candidate.count} saved ${candidate.count === 1 ? "image" : "images"} from the interrupted run`)}</span>
      </label>
      <div>${reuseGuide(id, localOnly)}</div>` : ""}
      ${ai ? cost(id, values, resume) : localGuide(id)}
      ${batch ? `<div class="cf-flagship-batch">
        <button type="button" class="cf-btn" id="btn-flagship-batch">${t(`批量选择 ${n} 张`, `Choose ${n} sheets`)}</button>
        <input type="file" id="flagship-batch" multiple hidden accept="${id === "sticker-factory" ? "image/png" : "image/png,image/jpeg,image/webp"}"/>
        <span>${t("按分类文件名或编号匹配。建议从 01 开始，单张超过 6 MB 请粘贴路径。", "Match by category filename or number from 01. Paste a path for files over 6 MB.")}</span>
      </div>` : ""}
    </div>
  </div>`;
}

// Accept a complete set of canonical slugs in any order. Otherwise sort numbered
// names naturally so that 10.png follows 9.png on every operating system.
function orderedSheets(keys: string[], files: File[]) {
  const byId = new Map(files.map(file => [file.name.replace(/\.[^.]+$/, "").toLowerCase(), file]));
  if (keys.every(key => byId.has(key))) return keys.map(key => byId.get(key)!);
  return files.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}

export function bindFlagship(host: PanelHost, id: PackId, values: Values, load: (file: File) => Promise<string>) {
  const { toast, state } = host;
  // On narrow panels the card list sits above the runner. Replacing the
  // module resets scrollTop, hiding the choices the user just asked to see.
  const render = () => {
    host.render();
    document.querySelector(".cf-flagship")?.scrollIntoView({ block: "nearest" });
  };
  pending.delete(state);
  const candidate = candidateFor(id, values, state.project);
  const find = document.getElementById("flagship-find") as HTMLButtonElement | null;
  find?.addEventListener("click", async () => {
    if (state.busy || find.disabled) return;
    const owner = state.project?.id;
    find.disabled = true;
    try {
      const res = await host.callTool("studio_refresh_workflows", { recoveryFor: id });
      if (!find.isConnected || state.busy || state.modal || state.project?.id !== owner ||
          state.selectedWorkflowId !== id || values.mode !== "ai") return;
      const rows: Lookup["rows"] = [];
      for (const run of res?.interrupted || []) {
        if (run?.projectId === owner || run?.workflowId !== id) continue;
        const source = reusable(id, { id: run.projectId, workflowRuns: [run] });
        if (source) rows.push({ source, date: new Date(run.createdAt).toLocaleString(isEn() ? "en-US" : "zh-CN", { dateStyle: "short", timeStyle: "short" }) });
      }
      if (!rows.length) {
        if (lookups.delete(values)) {
          selections.delete(values);
          if (id === "commerce-director") values.lyria = false;
          render();
        }
        return toast(t(
          "最近 40 个工程中没有其他可复用任务。刚停止的任务可能仍在保存，请稍后再查。",
          "No other recoverable runs in the last 40 projects. A stopped run may still be saving. Check again shortly.",
        ), "info");
      }
      lookups.set(values, { owner, rows, index: -1 });
      selections.delete(values);
      if (id === "commerce-director") values.lyria = false;
      render();
    } catch {
      toast(t("读取失败，请重新连接后再查。未发起生成。", "Reconnect to look up saved runs. No generation requested."), "error");
    } finally {
      find.disabled = false;
    }
  });
  const select = document.getElementById("flagship-source") as HTMLSelectElement | null;
  select?.addEventListener("change", () => {
    const lookup = lookupFor(values, state.project);
    if (!lookup || !select.isConnected || state.busy || state.selectedWorkflowId !== id) return;
    const index = Number(select.value);
    lookup.index = lookup.rows[index] ? index : -1;
    selections.delete(values);
    if (id === "commerce-director") values.lyria = false;
    render();
  });
  const checkbox = document.getElementById("flagship-resume") as HTMLInputElement | null;
  checkbox?.addEventListener("change", () => {
    // Changing the recovery plan must never carry over a paid soundtrack.
    if (id === "commerce-director") values.lyria = false;
    if (checkbox.checked && candidate && values.mode === "ai" && state.selectedWorkflowId === id &&
        sameSource(candidate, candidateFor(id, values, state.project))) selections.set(values, candidate);
    else selections.delete(values);
    render();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-flagship-mode]").forEach(button => {
    button.addEventListener("click", () => {
      const mode = button.dataset.flagshipMode;
      if (values.mode === mode) return;
      selections.delete(values);
      values.mode = mode;
      if (id === "commerce-director") values.lyria = false;
      render();
    });
  });
  const picker = document.getElementById("flagship-batch") as HTMLInputElement | null;
  if (!picker) return;
  document.getElementById("btn-flagship-batch")?.addEventListener("click", () => picker.click());
  picker.addEventListener("change", async () => {
    const files = Array.from(picker.files || []);
    picker.value = "";
    if (!files.length) return;
    const keys = packs[id].local;
    if (files.length !== keys.length) return toast(t(`请一次选满 ${keys.length} 张图。`, `Choose exactly ${keys.length} files.`), "error");
    if (files.some(file => file.size > 6 * 1024 * 1024))
      return toast(t("有图片超过 6 MB，请分项粘贴本地路径。", "Some files exceed 6 MB. Paste their paths individually."), "error");
    if (files.some(file => id === "sticker-factory" ? file.type !== "image/png" : !["image/png", "image/jpeg", "image/webp"].includes(file.type)))
      return toast(id === "sticker-factory" ? t("请选择透明 PNG。", "Choose transparent PNG files.") : t("请选择 PNG、JPEG 或 WebP。", "Choose PNG, JPEG or WebP."), "error");
    // Publish the field changes atomically. Never mix an incomplete replacement with the old set.
    const sorted = orderedSheets(keys, files);
    const paths: Values = {};
    const original = keys.map(key => values[key]);
    const current = () => !state.busy && state.selectedWorkflowId === id && picker.isConnected &&
      keys.every((key, i) => values[key] === original[i]);
    const button = document.getElementById("btn-flagship-batch") as HTMLButtonElement;
    const restore = button.textContent;
    button.disabled = picker.disabled = true;
    try {
      for (const [i, file] of sorted.entries()) {
        if (!current()) return;
        button.textContent = t(`正在载入 ${i+1}/${keys.length}`, `Loading ${i+1}/${keys.length}`);
        paths[keys[i]] = await load(file);
      }
      if (!current()) return;
      Object.assign(values, paths);
      render();
      toast(t("已载入整组图片，请检查各项顺序。", "All sheets loaded. Check their order before running."), "info");
    } catch (err: any) {
      toast(err.message || t("载入失败，已保留原选择。", "Import failed. Your original selection is intact."), "error");
    } finally {
      button.disabled = picker.disabled = false;
      button.textContent = restore;
    }
  });
}

export function runFlagship(host: PanelHost, pack: any, id: PackId, values: Values, run: (inputs: Values) => Promise<void>) {
  const { state, toast } = host;
  pending.delete(state);
  const mode = values.mode === "ai" ? "ai" : "local";
  const fields = flagshipFields(id, values);
  const inputs: Values = { mode };
  for (const key of fields) {
    const val = values[key];
    const def = pack.inputs.find((f: any) => f.id === key);
    if (!def) return toast(t("工作流配置已改变，请刷新。", "Workflow changed. Refresh and try again."), "error");
    if ((def.type === "image" || def.required || id === "gear-foundry" && key === "theme") &&
        def.type !== "boolean" && !String(val ?? "").trim()) {
      const label = isEn() ? def.enLabel || def.label : def.label;
      return toast(t(`请先填写「${label}」。`, `Complete “${label}” first.`), "error");
    }
    inputs[key] = val;
  }
  if (mode === "local") return run(inputs);
  if (!host.openConfirmModal) return toast(t("无法打开确认窗口，未运行。", "No confirmation dialog available. No request sent."), "error");
  // Consent is short-lived and covers only this snapshot. Do not persist it in the draft.
  const resume = selections.get(values);
  const projectId = state.project?.id;
  const { runId, status, reusableCount } = latestRun(id, state.project) || {};
  const changed = () => toast(t("工程、运行记录或输入已变化，请重新确认。", "Project, run or inputs changed. Review again."), "error");
  if (resume && !sameSource(resume, candidateFor(id, values, state.project))) {
    host.render();
    return changed();
  }
  if (!resume && (lookupFor(values, state.project)?.index ?? -1) >= 0)
    return toast(t("请先勾选复用，或将素材来源切回当前工程。", "Check Reuse or return to the current project first."), "info");
  const consent = Symbol();
  let consumed = false;
  pending.set(state, consent);
  const localOnly = isLocalFlagshipReuse(id, values, state.project);
  const upload = resume?.count === packs[id].requests ? "" : inputs.imagePath
    ? t(`所选参考图「${host.basename(inputs.imagePath)}」和提示词会发送到已配置的 API 服务。`, `The selected reference “${host.basename(inputs.imagePath)}” and prompts will be sent to your configured API service. `)
    : t("主题和提示词会发送到已配置的 API 服务。", "Your theme and prompts will be sent to your configured API service. ");
  host.openConfirmModal({
    title: localOnly ? t("确认本地制作", "Confirm local render") : t("确认本次 API 费用", "Confirm API charges"),
    message: upload + cost(id, inputs, resume) + (resume ? " " + reuseGuide(id, localOnly) : "") +
      (localOnly ? "" : t(" 已完成的请求可能收费，失败后不会自动重试。", " Completed requests may be billed even if the run fails. No automatic retries.")),
    confirmLabel: localOnly ? t("确认并在本机制作", "Render locally") : t("确认付费并运行", "Accept charges and run"),
    onConfirm: async () => {
      if (consumed) return;
      consumed = true;
      if (pending.get(state) !== consent) return changed();
      pending.delete(state);
      const current = latestRun(id, state.project);
      if (state.busy || state.selectedWorkflowId !== id || values.mode !== mode || fields.some(key => values[key] !== inputs[key]) ||
          state.project?.id !== projectId || current?.runId !== runId || current?.status !== status ||
          current?.reusableCount !== reusableCount || selections.get(values) !== resume) return changed();
      const confirmation = localOnly ? { confirmLocalReuse: true } : { confirmApi: true };
      await run({ ...inputs, ...(resume ? { resume } : {}), ...confirmation });
    },
  });
}
