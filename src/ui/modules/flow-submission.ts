import { t } from "../i18n";
import type { PanelHost } from "./studio-panels";
import type { Recipe } from "./flow-share";

export const communityUrl = "https://github.com/ZSeven-W/craft-flow-community";
export const submissionUrl = communityUrl + "/issues/new?template=workflow.yml";
export const suggestionUrl = communityUrl + "/issues/new?template=flow-pack-submission.yml";

const limits = { name: 70, author: 48, use: 500, how: 1500, tests: 400 };
type Field = keyof typeof limits;
export type Submission = Record<Field, string> & {
  originalAuthor?: string;
  error?: string;
  markdown?: string;
  copy?: "manual" | "copied";
};

export function supportsSubmission(recipe: Recipe): boolean {
  return recipe.canSubmit === true && !recipe.script && !recipe.paid;
}

export function beginSubmission(recipe: Recipe, originalAuthor?: string): Submission {
  return {
    name: recipe.name, author: recipe.author, use: "", how: "", tests: "",
    originalAuthor: originalAuthor && originalAuthor !== "Creator" ? originalAuthor : undefined,
  };
}

// Check each public field, including every decoded template string. The
// canonical preview already omits source media and free-form form values.
const privateText = /(?:[a-z]:[\\/]|\\|(?:^|\s)(?:\/\S|[.~]{1,2}\/)|\/(?:Users|private|home|Volumes|var|tmp|etc|mnt|opt)\/|https?:|file:|data:|www\.|[\w-]{32,}|[^\s@]{1,128}@[^\s@]{1,255}\.[a-z]+|(?:token|password|secret|api[ _-]?key|authorization|cookie|密码|密钥|口令)\s*[:=：]|Bearer\s+\S+|-----BEGIN |AIza[\w-]{20,}|gh[pousr]_[\w-]{12,}|github_pat_|sk-[\w-]{16,}|(?:^|[^\w])1[3-9]\d{9}(?:[^\w]|$)|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069])/iu;

function checkPublic(text: string, field: string) {
  if (privateText.test(text.normalize("NFKC"))) {
    throw new Error(t(`请检查「${field}」，移除个人路径、网址、邮箱、电话或凭据后再预览。`,
      `Check “${field}” for personal paths, links, email addresses, phone numbers or credentials.`));
  }
  if (/[<>]|\x60{3}|~{3}/.test(text)) {
    throw new Error(t(`「${field}」请使用纯文字，去掉标签和代码块。`, `Use plain text in “${field}”. Remove tags and code fences.`));
  }
}

function labels(): Record<Field, string> {
  return {
    name: t("工作流名称", "Workflow name"), author: t("署名", "Author"),
    use: t("适用场景", "Use case"), how: t("使用说明", "Instructions"), tests: t("测试情况", "Testing"),
  };
}

function plain(text: string) {
  // Preserve line breaks without turning user text into Markdown headings,
  // task lists, linked images or mentions.
  return text.trim().split(/\r?\n/).map(line => line.trim().replace(/([@#*_[\]\x60~])/g, "\\$1")).join("  \n");
}

export function submissionMarkdown(recipe: Recipe, form: Submission): string {
  const names = labels();
  for (const key of Object.keys(limits) as Field[]) {
    const value = form[key].trim();
    if (!value && key !== "tests") throw new Error(t(`请填写「${names[key]}」。`, `Enter a value for “${names[key]}”.`));
    if (value.length > limits[key] || ((key === "name" || key === "author") && /[\r\n{}\x60]/.test(value.normalize("NFKC")))) {
      throw new Error(t(`请检查「${names[key]}」的长度和格式。`, `Check the length and format of “${names[key]}”.`));
    }
    checkPublic(value, names[key]);
  }
  const isWorkflow = supportsSubmission(recipe);
  const costs = recipe.paid
    ? t("包含可能产生额外费用的 API 步骤。", "API steps may incur additional charges.")
    : recipe.script
    ? t("依赖内置脚本，运行前请核对环境和费用。", "Uses a bundled script. Check requirements and costs before running.")
    : isWorkflow
    ? t("本机使用 FFmpeg 渲染，无需 API Key。另行生成素材可能消耗积分。", "Renders locally with FFmpeg. No API key required. Generating assets separately may use credits.")
    : t("请在运行前核对依赖和费用。", "Check dependencies and costs before running.");
  const lines = [
    `## Craft Flow · ${plain(form.name)}`,
    `### ${names.author}\n${plain(form.author)}`,
    `### ${names.use}\n${plain(form.use)}`,
    `### ${names.how}\n${plain(form.how)}`,
    `### ${t("费用与依赖", "Costs & dependencies")}\n${costs}`,
    `### ${names.tests}\n${plain(form.tests) || t("未测试。", "Not tested.")}`,
  ];
  if (isWorkflow) {
    if (form.originalAuthor && form.originalAuthor !== form.author.trim()) {
      checkPublic(form.originalAuthor, names.author);
      lines.splice(2, 0, `### ${t("原作署名", "Original author")}\n${plain(form.originalAuthor)}`);
    }
    const field = t("工作流模板", "Workflow JSON");
    // Work on a copy. Keep the original text and digest intact for local save.
    const flow = JSON.parse(recipe.text);
    if (flow.schemaVersion !== 1 || flow.runtime !== "declarative" || !flow.noApiKey ||
        flow.steps?.length !== 1 || !["timeline.render", "compositor.parallax"].includes(flow.steps[0]?.action)) {
      throw new Error(t("此模板仅可分享使用建议。", "Only a suggestion can be shared for this template."));
    }
    flow.name = flow.zhName = form.name.trim();
    flow.author = form.author.trim();
    // Reposts need their own ID. The preview digest contains no account details.
    flow.id = "community-" + recipe.sha256.slice(0, 16);
    flow.community = true;
    const json = JSON.stringify(flow, (key, value) => {
      checkPublic(key, field);
      if (/^(?:apiKey|cookie|token|password|secret|email|projectId|authorization|entry|scriptCode|localDir|sourceUrl|authorUrl|files)$/i.test(key)) {
        throw new Error(t("模板包含私密或外部字段，请检查原工作流。", "Remove private or external fields from the original workflow."));
      }
      if (typeof value === "string") checkPublic(value, field);
      return value;
    }, 2);
    if (new Blob([json + "\n"]).size > 48000) throw new Error(t("模板超过社区大小限制，请减少步骤或素材。", "This template exceeds the catalog limit. Simplify the workflow first."));
    lines.push("### " + t("授权", "License") + "\n" + t("授权以投稿人在 GitHub 表单中的明确选择为准。", "Licensing depends on the submitter’s explicit choice in the GitHub form."));
    lines.push("### " + field + "\n\x60\x60\x60json\n" + json + "\n\x60\x60\x60");
  }
  return lines.join("\n\n");
}

export function renderSubmission(host: PanelHost, recipe: Recipe, form: Submission) {
  const { esc } = host;
  const isWorkflow = supportsSubmission(recipe);
  const names = labels();
  const title = isWorkflow ? t("向社区投稿", "Submit to community") : t("向社区提建议", "Suggest an idea");
  const input = (key: Field, hint = "") => {
    const attrs = `id="inp-submit-${key}" maxlength="${limits[key]}" autocomplete="off" spellcheck="false" placeholder="${esc(hint)}" ${key === "tests" ? "" : "required"}`;
    return `<label class="cf-field">
      <span class="cf-field-label">${names[key]}${key === "tests" ? t("（选填）", " (optional)") : ""}</span>
      ${key === "how" || key === "use"
        ? `<textarea class="cf-ai-textarea" rows="3" ${attrs}>${esc(form[key])}</textarea>`
        : `<input class="cf-input" ${attrs} value="${esc(form[key])}"/>`}
    </label>`;
  };
  const link = isWorkflow ? submissionUrl : suggestionUrl;
  return `<section class="cf-card cf-recipe cf-submission" aria-labelledby="cf-submit-title">
    <div class="cf-card-head">
      <h3 class="cf-card-title" id="cf-submit-title">${title} <span class="cf-card-sub">${form.markdown ? "2 / 2" : "1 / 2"}</span></h3>
      <button type="button" class="cf-chip" id="btn-submit-back">${t("返回工作流", "Back to workflow")}</button>
    </div>
    ${form.markdown ? `
      <p>${t("检查下方全文。复制后，去 GitHub 填写标题、粘贴正文并亲自提交。", "Review the full text below. Copy it, open GitHub, enter a title, paste the text and submit it yourself.")}</p>
      ${isWorkflow ? `<p class="cf-card-sub">${t("请核对署名和模板内容。只有拥有发布权限并同意 MIT 许可，才在 GitHub 勾选授权。", "Check the credits and template. Confirm the license on GitHub only if you have permission to publish and agree to the MIT license.")}</p>` : ""}
      <textarea readonly spellcheck="false" class="cf-ai-textarea mono" id="submit-markdown" aria-label="${t("投稿全文", "Submission text")}">${esc(form.markdown)}</textarea>
      <div class="cf-recipe-controls">
        <button type="button" class="cf-btn ${form.copy ? "" : "cf-btn-primary"}" id="btn-submit-copy">${t("复制全文", "Copy full text")}</button>
        ${form.copy ? `<button type="button" class="cf-btn cf-btn-primary" id="btn-submit-github" data-ext-url="${link}">${t("去 GitHub 提交 ↗", "Continue on GitHub ↗")}</button>` : ""}
        <button type="button" class="cf-btn cf-btn-ghost" id="btn-submit-edit">${t("修改内容", "Edit details")}</button>
      </div>
      ${form.copy ? `<p role="status" class="${form.copy === "manual" ? "cf-recipe-warn" : "cf-card-sub"}">${form.copy === "manual"
        ? t("剪贴板不可用，请先手动复制选中的全文。", "Clipboard unavailable. Copy the selected text manually first.")
        : t("已复制，尚未提交。", "Copied. Nothing submitted yet.")}</p>
        <details><summary>${t("无法打开 GitHub？", "Can’t open GitHub?")}</summary>
          <span class="cf-submission-link mono">${link}</span>
        </details>` : ""}
    ` : `
      <p>${isWorkflow
        ? t("将使用说明和工作流整理成一份投稿，审核后可在广场展示。", "Prepare a workflow and instructions for community review.")
        : t("此工作流暂不符合广场收录范围。可以描述需求，建议中不附模板或脚本。", "This workflow falls outside the catalog requirements. Describe your idea without attaching a template or script.")}</p>
      <div class="cf-recipe-fields">
        ${input("name")}${input("author", t("可用公开昵称", "A public display name"))}
      </div>
      ${input("use", t("适合谁，能解决什么问题？", "Who is this for and how does it help?"))}
      ${input("how", t("需要什么素材？按什么顺序操作？能得到什么？", "Describe the inputs, steps and expected result."))}
      ${input("tests", t("例：在 Mac 上用两张照片导出了短片。留空标注未测试。", "Describe what you tried. Leave blank for “Not tested”."))}
      <p class="cf-card-sub">${t("草稿只在本机整理。GitHub 投稿会公开，请移除私人素材、路径、账号和密钥。", "Drafts stay local. GitHub issues are public. Remove private media, paths, account details and keys.")}</p>
      ${form.error ? `<p class="cf-recipe-warn" role="alert">${esc(form.error)}</p>` : ""}
      <div class="cf-recipe-controls">
        <button type="button" class="cf-btn cf-btn-primary" id="btn-submit-preview">${t("检查并预览", "Check & preview")}</button>
      </div>
    `}
  </section>`;
}

export function bindSubmission(host: PanelHost, recipe: Recipe, form: Submission) {
  const { state, render } = host;
  const current = () => state.recipeDraft?.submission === form && state.recipeDraft.recipe === recipe;
  const el = (id: string) => document.getElementById(id);
  el("btn-submit-back")?.addEventListener("click", () => {
    if (!current()) return;
    state.recipeDraft.submission = undefined;
    render();
  });
  for (const key of Object.keys(limits) as Field[]) {
    el("inp-submit-" + key)?.addEventListener("input", event => {
      if (current() && !form.markdown) form[key] = (event.target as HTMLInputElement).value;
    });
  }
  el("btn-submit-preview")?.addEventListener("click", () => {
    if (!current() || form.markdown) return;
    form.error = undefined;
    try {
      form.markdown = submissionMarkdown(recipe, form);
    } catch (error: any) {
      form.error = error?.message || t("无法预览，请检查填写内容。", "Please check the draft and try again.");
    }
    render();
  });
  el("btn-submit-edit")?.addEventListener("click", () => {
    if (!current()) return;
    form.markdown = undefined;
    form.copy = undefined;
    render();
  });
  const markdown = form.markdown;
  el("btn-submit-copy")?.addEventListener("click", async () => {
    if (!current() || !markdown || form.markdown !== markdown) return;
    let copied = false;
    try {
      await navigator.clipboard.writeText(markdown);
      copied = true;
    } catch {}
    if (!current() || form.markdown !== markdown) return;
    form.copy = copied ? "copied" : "manual";
    render();
    if (!copied) (el("submit-markdown") as HTMLTextAreaElement | null)?.select();
  });
}
