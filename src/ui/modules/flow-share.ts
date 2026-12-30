import { isEn, pickPackTitle, t } from "../i18n";
import type { PanelHost } from "./studio-panels";

import { beginSubmission, bindSubmission, renderSubmission, supportsSubmission, type Submission } from "./flow-submission";
export { communityUrl, submissionUrl } from "./flow-submission";

type From = "project" | "run" | "pack" | "import";
export type Recipe = {
  canSubmit?: boolean;
  name: string;
  author: string;
  text: string;
  filename: string;
  steps: string[];
  enSteps?: string[];
  inputs: string[];
  enInputs?: string[];
  notes: string[];
  paid: boolean;
  script: boolean;
  sha256: string;
};

interface Draft {
  from: From;
  kind: string;
  name: string;
  author: string;
  text: string;
  busy?: boolean;
  error?: string;
  recipe?: Recipe;
  submission?: Submission;
}

// Localize the known capture notes while keeping unknown engine warnings visible.
const english = new Map([
  ["未识别的图片运镜已按渲染器默认值改为推近。", "Unknown camera moves use the default zoom-in."],
  ["保留了视频裁切时间，请选择足够长的替换片段。图片沿用裁切后的镜头时长。", "Video trim points are preserved. Choose long enough clips. Photos use the trimmed duration."],
  ["保留了超出当前社区投稿范围的镜头设置，可在本地复用。", "Some shot settings are supported locally only."],
  ["配乐和旁白未导出，请在新工程中重新添加。", "Add music and narration again in the new project."],
  ["只保留镜头和转场，使用时间线默认的 1280×720 输出。字幕、原始素材和生成过程不随模板导出。", "The template keeps shot settings and transitions at 1280×720. Captions, source media and generation history stay in the original project."],
  ["沿用最近渲染的画幅。字幕、原始素材和生成过程不随模板导出。", "Keeps the most recent render size. Captions, original media and generation history stay in the project."],
  ["未记录可识别的视差运镜，默认使用环绕。", "Unknown parallax motion defaults to orbit."],
  ["原片没有记录视差强度，默认使用 100%。", "Parallax intensity was unavailable and defaults to 100%."],
  ["保留了超出当前社区投稿范围的视差设置，可在本地复用。", "Some parallax settings are supported locally only."],
  ["只提取最近一次视差运镜。运行时使用当前工程的画布和至少两个可见图层。", "Reuses the latest parallax motion. Requires at least two visible layers in the current project."],
  ["仅提取生成步骤，原提示词、素材和后续编辑均未导出。运行会调用付费 API，当前广场暂不接受此类投稿。", "Only the generation step is included. Original prompts, assets and edits stay private. Paid workflows are currently excluded from the catalog."],
  ["工程未保留生成分辨率，将使用工作流默认值。", "The original resolution is unknown. Workflow defaults apply."],
  ["未记录可识别的 SVG 比例，默认使用 16:9。", "Unknown SVG aspect ratio defaults to 16:9."],
  ["原始数量和风格未记录。数量按可用切片数预填，无法推断时预填 4 张，请重新选择风格。", "Sticker count uses the available slices or defaults to four. Choose a new style."],
  ["按同批拆图结果推算图层数，画幅使用自动模式。", "Layer count is estimated from one batch. Aspect ratio is automatic."],
  ["每次只提取一种操作。其他模块可单独保存为模板。", "Save other operations as separate templates."],
  ["仅保留数值、开关和选项。请重新填写文字和素材。分享前请检查步骤内的固定文案与署名。", "Only numbers, switches and choices are kept. Add new text and media. Check fixed text and credits before sharing."],
  ["运行时使用当前工程。", "Runs in the current project."],
  ["默认在新工程运行。", "Runs in a new project by default."],
  ["含可能产生费用的步骤。预览和保存均不执行。", "Previewing and saving never run the workflow."],
  ["没有可提取的对应步骤。请先编排时间线、渲染视差视频或完成 SVG、贴纸、图层生成。", "No matching step found. Edit a timeline, render parallax or create an SVG, stickers or layers first."],
  ["时间线含有缺失素材的镜头，请补齐后再提取。", "Replace missing timeline media before capturing the template."],
  ["分享内容不是完整的 JSON。", "Paste the complete workflow JSON."],
  ["仅支持版本 1 的工作流 JSON。", "Only version 1 workflow JSON is supported."],
  ["工作流格式不正确，请检查分享内容。", "Check the format of the shared workflow."],
  ["只能分享随插件提供的内置脚本预设。", "Only bundled script presets can be shared."],
  ["旧记录缺少版本信息或工作流已经变化。请选择当前工作流，重新确认参数。", "The saved run lacks version information or the workflow changed. Use the selected workflow and review its settings."],
  ["分享内容可能含路径、网址、邮箱或凭据。请移除后再试。", "Remove paths, links, email addresses and credentials before sharing."],
]);

function localized(message: string) {
  if (!isEn()) return message;
  if (message.startsWith("仅引用本机内置的 ")) return "Only a preset reference is shared. The script stays on this computer.";
  return english.get(message) || message;
}

function stepLabel(step: string) {
  const actions = new Map([
    ["timeline.render", t("渲染时间线", "Render timeline")],
    ["compositor.parallax", t("渲染图层视差", "Render parallax")],
    ["nb3.svg", t("生成可编辑 SVG", "Generate editable SVG")],
    ["nb3.stickers", t("生成贴纸", "Generate stickers")],
    ["nb3.extract", t("拆分图层", "Extract layers")],
    ["nb3.formfill", t("填充表单", "Fill form")],
    ["nb3.polish", t("精修图片", "Polish image")],
    ["nb3.edit", t("编辑图层", "Edit layer")],
    ["video.generate", t("生成视频", "Generate video")],
    ["audio.music", t("生成音乐", "Generate music")],
    ["audio.tts", t("合成语音", "Synthesize speech")],
  ]);
  return step.replace(/^[a-z0-9]+[.][a-z]+/, key => actions.get(key) || key);
}

function renderPreview(host: PanelHost, draft: Draft, recipe: Recipe) {
  const { esc } = host;
  const steps = (isEn() && recipe.enSteps) || recipe.steps;
  const inputs = (isEn() && recipe.enInputs) || recipe.inputs;
  const video = steps.some(step => /^(timeline[.]render|compositor[.]parallax)/.test(step));
  const cost = recipe.paid
    ? t("包含 API 步骤，运行时可能另行收费。", "Includes API steps that may incur charges when run.")
    : t("此模板未声明收费 API 步骤。另行生成素材可能消耗积分。", "No paid API steps listed. Generating assets separately may use credits.");
  return `
    <div class="cf-recipe-overview">
      <div>
        <h4>${esc(recipe.name)}</h4>
        ${recipe.author ? `<span class="cf-card-sub">${t("作者", "By")} ${esc(recipe.author)}</span>` : ""}
      </div>
      <div>
        <h5>${t("工作流步骤", "Steps")}</h5>
        <ol>${steps.map((step) => `<li>${esc(stepLabel(step))}</li>`).join("")}</ol>
      </div>
      <div>
        <h5>${t("所需输入", "Inputs")}</h5>
        ${inputs.map(esc).join(" · ") || t("无额外输入", "None")}
      </div>
      <div>
        <h5>${t("费用与依赖", "Costs & requirements")}</h5>
        <span class="${recipe.paid ? "cf-recipe-warn" : ""}">${cost}</span>
        ${video ? `<p>${t("本机渲染视频需 FFmpeg。", "Local video rendering requires FFmpeg.")}</p>` : ""}
        ${recipe.script ? `<p class="cf-recipe-warn">${t("引用内置脚本。另存后需重新审阅源码并授权。", "Uses a built-in script. Review and trust the saved copy before running it.")}</p>` : ""}
        ${recipe.notes.map((note) => `<p>${esc(localized(note))}</p>`).join("")}
      </div>
    </div>
    <div class="cf-recipe-controls">
      <button type="button" class="cf-btn cf-btn-primary" id="btn-recipe-save">${draft.from === "import" ? t("保存并做同款", "Save & remix") : t("保存到我的工作流", "Save to My Flows")}</button>
      <button type="button" class="cf-btn cf-btn-ghost" id="btn-recipe-edit">${draft.from === "import" ? t("重新导入", "Back to import") : t("编辑信息", "Edit details")}</button>
      <span class="cf-card-sub">${t("创建独立副本，填入可复用的参数。替换素材后手动运行。", "Creates a copy with reusable settings. Add your assets and run it manually.")}</span>
    </div>
    <div class="cf-recipe-share">
      <div class="cf-recipe-controls">
        <strong>${t("分享工作流", "Share workflow")}</strong>
        <button type="button" class="cf-btn" id="btn-recipe-copy">${t("复制分享文本", "Copy text")}</button>
        <button type="button" class="cf-btn" id="btn-recipe-download">${t("下载 JSON", "Download JSON")}</button>
        <button type="button" class="cf-btn cf-btn-ghost" id="btn-recipe-submit">${supportsSubmission(recipe) ? t("向社区投稿", "Submit to community") : t("向社区提建议", "Suggest an idea")}</button>
      </div>
      <p class="cf-card-sub">${t("朋友可在「广场 → 导入」粘贴文本或选择文件。投稿草稿只在本机预览。", "Friends can paste the text or choose the file in Plaza → Import. Community drafts stay local until you submit them on GitHub.")}</p>
      <details id="recipe-contents">
        <summary>${t("查看分享内容", "Review shared text")}</summary>
        <textarea id="recipe-text" class="cf-ai-textarea mono" readonly spellcheck="false" aria-label="${t("分享内容", "Shared text")}">${esc(recipe.text)}</textarea>
      </details>
    </div>`;
}

function renderImport(host: PanelHost, draft: Draft) {
  const { state, esc } = host;
  return `
    <label class="cf-field">
      <span class="cf-field-label">${t("分享文本", "Shared text")}</span>
      <textarea class="cf-ai-textarea mono" id="inp-recipe-text" spellcheck="false" placeholder="${t("粘贴从 Craft Flow 复制的工作流 JSON，或在下方选择文件…", "Paste a Craft Flow workflow JSON or choose a file below…")}">${esc(draft.text)}</textarea>
    </label>
    <div class="cf-recipe-controls">
      <button type="button" class="cf-btn cf-btn-primary" id="btn-recipe-preview">${t("预览工作流", "Preview workflow")}</button>
      <button type="button" class="cf-btn" id="btn-recipe-file">${t("选择 JSON 文件", "Choose JSON file")}</button>
      <input hidden type="file" id="inp-recipe-file" accept=".json,application/json"/>
      <span class="cf-card-sub">${t("先查看步骤和费用，确认后再保存。", "Check the steps and costs before saving.")}</span>
    </div>
    <details class="cf-recipe-share" ${state.plazaImportInput ? "open" : ""}>
      <summary>${t("从 GitHub 或本地目录安装完整工作流包", "Install a full pack from GitHub or a local folder")}</summary>
      <div class="cf-path-bar">
        <input id="inp-plaza-import" class="cf-input mono" placeholder="${t("GitHub 目录、flow.json 链接或本机工作流目录路径", "GitHub folder, flow.json URL or local workflow folder")}" value="${esc(state.plazaImportInput || "")}"/>
        <button type="button" class="cf-btn" id="btn-plaza-import">${t("安装工作流包", "Install pack")}</button>
      </div>
    </details>`;
}

function renderCapture(host: PanelHost, draft: Draft, activePack: any) {
  const { state, esc } = host;
  const sources = [
    ["project", t("从当前工程提取模板", "Template from current project"), !state.project?.id],
    ["run", t("最近一次成功运行", "Last successful run"), !state.project?.id],
    ["pack", t("选中的工作流与表单参数", "Selected workflow & form settings"), !activePack],
  ];
  const kinds = [
    ["auto", t("自动识别", "Auto-detect")],
    ["timeline", t("时间线 · 本地", "Timeline · local")],
    ["parallax", t("图层视差 · 本地", "Layer parallax · local")],
    ["svg", t("可编辑 SVG · API", "Editable SVG · API")],
    ["stickers", t("贴纸 · API", "Stickers · API")],
    ["extract", t("拆层 · API", "Layer extraction · API")],
  ];
  return `
    <div class="cf-recipe-fields">
      <label class="cf-field">
        <span class="cf-field-label">${t("来源", "Source")}</span>
        <select class="cf-select" id="sel-recipe-from">
          ${sources.map(([id, label, disabled]) => `<option value="${id}" ${draft.from === id ? "selected" : ""} ${disabled ? "disabled" : ""}>${label}</option>`).join("")}
        </select>
      </label>
      ${draft.from === "project" ? `
        <label class="cf-field">
          <span class="cf-field-label">${t("提取操作", "Operation")}</span>
          <select class="cf-select" id="sel-recipe-kind">
            ${kinds.map(([id, label]) => `<option value="${id}" ${draft.kind === id ? "selected" : ""}>${label}</option>`).join("")}
          </select>
        </label>` : ""}
      ${draft.from === "pack" ? `<div class="cf-field"><span class="cf-field-label">${t("当前工作流", "Current workflow")}</span><strong>${esc(pickPackTitle(activePack))}</strong></div>` : ""}
      <label class="cf-field">
        <span class="cf-field-label">${t("工作流名称", "Workflow name")}</span>
        <input class="cf-input" id="inp-recipe-name" maxlength="70" value="${esc(draft.name)}" placeholder="${t("留空自动命名", "Automatic if blank")}"/>
      </label>
      <label class="cf-field">
        <span class="cf-field-label">${t("署名", "Author")}</span>
        <input class="cf-input" id="inp-recipe-author" maxlength="48" value="${esc(draft.author)}" placeholder="${t("可选，分享时公开", "Optional, shared publicly")}"/>
      </label>
    </div>
    <div class="cf-recipe-controls">
      <button type="button" class="cf-btn cf-btn-primary" id="btn-recipe-preview">${t("预览工作流", "Preview workflow")}</button>
      <span class="cf-card-sub">${t("素材和表单里填写的文字留在本机。分享前请检查步骤中的固定文案。", "Files and text you typed stay local. Check fixed text in the steps before sharing.")}</span>
    </div>`;
}

export function renderRecipeDrawer(host: PanelHost, activePack: any) {
  const draft: Draft = host.state.recipeDraft;
  if (!draft) return "";
  if (draft.recipe && draft.submission) return renderSubmission(host, draft.recipe, draft.submission);
  const title = draft.recipe ? t("工作流预览", "Workflow preview") :
    draft.from === "import" ? t("导入工作流", "Import workflow") : t("保存为工作流", "Save as workflow");
  return `
    <section class="cf-card cf-recipe" aria-labelledby="cf-recipe-title" aria-busy="${Boolean(draft.busy)}">
      <div class="cf-card-head">
        <h3 id="cf-recipe-title" class="cf-card-title">${title}</h3>
        <button type="button" class="cf-chip" id="btn-recipe-close">${t("返回", "Back")}</button>
      </div>
      ${draft.busy ? `<p role="status">${t("正在处理工作流…", "Processing workflow…")}</p>` :
        draft.recipe ? renderPreview(host, draft, draft.recipe) :
        draft.from === "import" ? renderImport(host, draft) : renderCapture(host, draft, activePack)}
      ${draft.error ? `<p class="cf-recipe-warn" role="alert">${host.esc(draft.error)}</p>` : ""}
    </section>`;
}

// A share only needs switch, numeric and preset choices. Never pass uploaded
// paths, free-form prompts or unlisted draft fields to the preview tool.
function portableSettings(pack: any, values: Record<string, any>) {
  return Object.fromEntries((pack.inputs || []).flatMap((field: any) => {
    const value = values[field.id];
    if ((field.type === "boolean" && typeof value === "boolean") ||
        (field.type === "number" && Number.isFinite(value)) ||
        (field.type === "select" && field.options?.some((option: any) => (option?.value ?? option) === value))) {
      return [[field.id, value]];
    }
    return [];
  }));
}

function previewArgs(state: any, draft: Draft, activePack: any, values: Record<string, any>) {
  if (draft.from === "import") {
    if (draft.text.length > 128 * 1024) throw new Error(t("分享文本超过 128 KB。", "Shared text exceeds 128 KB."));
    if (!draft.text.trim()) throw new Error(t("请粘贴分享文本或选择 JSON 文件。", "Paste shared text or choose a JSON file."));
    return { text: draft.text };
  }
  const details = {
    ...(draft.name.trim() && { name: draft.name.trim() }),
    ...(draft.author.trim() && { author: draft.author.trim() }),
  };
  if (draft.from === "pack") {
    if (!activePack) throw new Error(t("先选择一个工作流。", "Select a workflow first."));
    return { ...details, workflowId: activePack.id, inputs: portableSettings(activePack, values) };
  }
  const projectId = state.project?.id;
  if (!projectId) throw new Error(t("请先打开工程或改用选中的工作流。", "Open a project or use the selected workflow."));
  if (draft.from === "project") {
    if (state.dirty) throw new Error(t("工程正在保存，请稍后再预览。", "The project has unsaved edits. Preview once saved."));
    return { ...details, projectId, kind: draft.kind };
  }
  const run = [...(state.project.workflowRuns || [])].reverse().find(r => r.status === "completed");
  if (!run?.runId) throw new Error(t("当前工程还没有成功记录，请改选其他来源。", "No successful runs in this project yet. Choose another source."));
  return { ...details, projectId, runId: run.runId };
}

export function bindRecipeEvents(host: PanelHost, activePack: any, values: Record<string, any>) {
  const { state, callTool, render, toast } = host;
  const el = (id: string) => document.getElementById(id);
  const draft: Draft | undefined = state.recipeDraft;
  const open = (from: From): Draft => {
    state.showCreateWorkflow = false;
    return state.recipeDraft = { from, kind: "auto", name: "", author: "", text: "" };
  };
  // Guard against double clicks, stale previews and late file reads after a tab switch.
  async function processDraft(current: Draft, work: () => Promise<void>) {
    if (current !== state.recipeDraft || current.busy) return;
    current.busy = true;
    current.error = "";
    render();
    try {
      await work();
    } catch (error: any) {
      current.error = localized(error?.message || "") || t("无法处理工作流，请检查后重试。", "Check the workflow and try again.");
    } finally {
      current.busy = false;
      if (current === state.recipeDraft) render();
    }
  }
  function preview(current: Draft) {
    return processDraft(current, async () => {
      const { recipe } = await callTool("studio_manage_flow_packs", {
        action: "recipe_preview", from: current.from, ...previewArgs(state, current, activePack, values),
      });
      if (!recipe?.text || !recipe.sha256) throw new Error(t("预览内容不完整，请重试。", "Incomplete preview. Try again."));
      current.recipe = recipe;
    });
  }
  el("btn-wf-save-as")?.addEventListener("click", () => {
    open(state.project?.id || !activePack ? "project" : "pack");
    render();
  });
  el("btn-wf-share")?.addEventListener("click", () => preview(open("pack")));
  el("btn-plaza-toggle-import")?.addEventListener("click", () => {
    if (draft?.from === "import") state.recipeDraft = null;
    else open("import");
    render();
    el("inp-recipe-text")?.focus();
  });
  if (!draft) return;
  el("btn-recipe-close")?.addEventListener("click", () => {
    state.recipeDraft = null;
    render();
  });
  el("sel-recipe-from")?.addEventListener("change", event => {
    draft.from = (event.target as HTMLSelectElement).value as From;
    draft.error = "";
    render();
  });
  el("sel-recipe-kind")?.addEventListener("change", event => {
    draft.kind = (event.target as HTMLSelectElement).value;
  });
  for (const key of ["name", "author", "text"] as const) {
    el("inp-recipe-" + key)?.addEventListener("input", event => {
      draft[key] = (event.target as HTMLInputElement).value;
    });
  }
  el("btn-recipe-file")?.addEventListener("click", () => el("inp-recipe-file")?.click());
  el("inp-recipe-file")?.addEventListener("change", event => {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    return processDraft(draft, async () => {
      draft.text = "";
      if (file.size > 128 * 1024) throw new Error(t("文件过大，请选择 128 KB 以内的工作流 JSON。", "Choose a workflow JSON file up to 128 KB."));
      draft.text = await file.text();
    });
  });
  el("btn-recipe-preview")?.addEventListener("click", () => preview(draft));
  const recipe = draft.recipe;
  if (!recipe) return;
  if (draft.submission) return bindSubmission(host, recipe, draft.submission);
  el("btn-recipe-submit")?.addEventListener("click", () => {
    if (state.recipeDraft !== draft || draft.recipe !== recipe) return;
    const original = draft.from === "import" ? recipe.author :
      draft.from === "pack" && activePack?.community ? activePack.author : undefined;
    draft.submission = beginSubmission(recipe, original);
    render();
  });
  el("btn-recipe-edit")?.addEventListener("click", () => {
    if (draft.from !== "import") {
      draft.name = recipe.name;
      draft.author = recipe.author || "";
    }
    draft.recipe = undefined;
    draft.error = "";
    render();
  });
  el("btn-recipe-copy")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(recipe.text);
      toast(t("已复制分享文本。", "Copied workflow text."), "accent");
    } catch {
      if (state.recipeDraft !== draft || draft.recipe !== recipe) return;
      el("recipe-contents")?.setAttribute("open", "");
      (el("recipe-text") as HTMLTextAreaElement | null)?.select();
      toast(t("剪贴板不可用，请手动复制已选中的文本。", "Clipboard unavailable. Copy the selected text manually."), "info");
    }
  });
  el("btn-recipe-download")?.addEventListener("click", () => {
    try {
      const url = URL.createObjectURL(new Blob([recipe.text], { type: "application/json" }));
      const link = document.createElement("a");
      link.download = recipe.filename;
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast(t("此窗口不支持下载，请复制分享文本。", "Downloads are unavailable here. Copy the text instead."), "info");
    }
  });
  el("btn-recipe-save")?.addEventListener("click", () => processDraft(draft, async () => {
    const result = await callTool("studio_manage_flow_packs", {
      action: "recipe_save", text: recipe.text, sha256: recipe.sha256,
    });
    const id = result.created?.id;
    if (!id || !result.workflows?.some((w: any) => w.id === id)) {
      throw new Error(t("请刷新「我的工作流」确认保存结果。", "Refresh My Flows to check the saved copy."));
    }
    state.workflows = result.workflows;
    if (result.plaza) state.plaza = result.plaza;
    if (result.workflowRoots) state.workflowRoots = result.workflowRoots;
    if (state.workflowInputs) delete state.workflowInputs[id];
    toast(t("已保存副本。请检查参数并替换素材。", "Copy saved. Check the settings and add your assets."), "accent");
    if (state.recipeDraft !== draft) return;
    state.recipeDraft = null;
    state.selectedWorkflowId = id;
    state.flowsTab = "installed";
    render();
    document.querySelector(".cf-flow-runner-grid")?.scrollIntoView({ block: "start" });
  }));
}
