import crypto from "node:crypto";
import fs from "node:fs";
import { PRESET_BASES, scaffoldFlowPack, validateStepList } from "./workflows.mjs";
import { canSubmitRecipe } from "./community-catalog.mjs";
import { projectRecipe } from "./project-recipe.mjs";

// Sharing is data-only. Never spread the imported document into the scaffolder:
// destination, trust, entry, script code and overwrite are always server-owned.
const LIMIT = 128 * 1024;
const hash = text => crypto.createHash("sha256").update(text).digest("hex");
const suffix = () => crypto.randomBytes(8).toString("hex");
const localActions = new Set(["timeline.render", "compositor.parallax"]);
const blocked = new Set(["__proto__", "constructor", "prototype", "scriptCode", "entry", "sourceUrl",
  "localDir", "apiKey", "token", "password", "authorization", "projectId", "trusted", "overwrite", "files"]);
const sensitive = /(?:[a-z]:[\\/]|\\|(?:^|\s)(?:\/\S|[.~]{1,2}\/)|\/(?:Users|private|home|Volumes|var|tmp|etc|mnt)\/|https?:|file:|data:|[^\s@]{1,128}@[^\s@]{1,255}\.[a-z]+|(?:token|password|secret|api[_ -]?key|authorization)\s*[:=]|Bearer\s+\S+|-----BEGIN |AIza[\w-]{20,}|gh[pousr]_[\w-]{12,}|github_pat_|sk-[\w-]{16,}|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069])/iu;
const record = x => x !== null && typeof x === "object" && !Array.isArray(x);
function check(ok, message = "工作流格式不正确，请检查分享内容。") {
  if (!ok) throw new Error(message);
}
function identifier(value) {
  return typeof value === "string" && /^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(value) &&
    !Object.hasOwn(Object.prototype, value) && !blocked.has(value);
}
function label(value, max = 90) {
  check(typeof value === "string" && value.trim() && value.length <= max && !/[\r\n<>]/.test(value),
    "请检查名称、作者或参数标签的格式和长度。");
  return value.trim();
}
function inspectTree(value, depth = 0) {
  check(depth < 16, "工作流嵌套过深。");
  if (typeof value === "string") {
    check(value.length <= 8192, "单个工作流字段过长，请精简后再分享。");
    check(!sensitive.test(value), "分享内容可能含路径、网址、邮箱或凭据。请移除后再试。");
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      check(key.length <= 128 && !blocked.has(key) && !sensitive.test(key), "不支持脚本、凭据或受保护字段。");
      inspectTree(child, depth + 1);
    }
  } else if (typeof value === "number") check(Number.isFinite(value));
}

function parse(text) {
  check(typeof text === "string" && Buffer.byteLength(text) <= LIMIT, "请使用不超过 128 KiB 的工作流 JSON。");
  let data;
  try { data = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { throw new Error("分享内容不是完整的 JSON。"); }
  check(record(data) && data.schemaVersion === 1, "仅支持版本 1 的工作流 JSON。");
  // A public GitHub author profile may appear in a community manifest. It is
  // never fetched or retained as an actionable link in a local copy.
  delete data.authorUrl;
  inspectTree(data);
  return data;
}

// Preserve only typed, form-defined options. This is also the entire settings
// snapshot recorded on completed runs, regardless of the raw request.
export function portableSettings(pack, values) {
  const result = {};
  for (const field of pack.inputs || []) {
    if (!identifier(field.id) || !Object.hasOwn(values || {}, field.id)) continue;
    const value = values[field.id];
    if (field.type === "boolean" && typeof value === "boolean" ||
        field.type === "number" && Number.isFinite(value) && value >= (field.min ?? -Infinity) && value <= (field.max ?? Infinity) ||
        field.type === "select" && typeof value === "string" && !sensitive.test(value) &&
          field.options?.some(option => (option?.value ?? option) === value)) result[field.id] = value;
  }
  return result;
}

function schema(inputs, selected) {
  check(Array.isArray(inputs) && inputs.length <= 128, "工作流最多支持 128 个输入。");
  const seen = new Set();
  return inputs.map(field => {
    check(record(field) && identifier(field.id) && !seen.has(field.id), "参数 ID 无效或重复。");
    seen.add(field.id);
    const { id, type } = field;
    check(["image", "text", "textarea", "select", "boolean", "number"].includes(type), "暂不支持这个参数类型。");
    const clean = { id, label: label(field.label || id), ...(field.enLabel && { enLabel: label(field.enLabel, 180) }),
      type, required: field.required === true };
    if (type === "number") {
      for (const k of ["min", "max", "step"]) if (field[k] != null) {
        check(Number.isFinite(field[k]));
        clean[k] = field[k];
      }
      check((clean.min ?? -Infinity) <= (clean.max ?? Infinity) && (clean.step ?? 1) > 0);
    }
    if (type === "select") {
      check(Array.isArray(field.options) && field.options.length && field.options.length <= 128);
      clean.options = field.options.map(o => typeof o === "string" ? { value: label(o, 512), label: label(o, 512) } :
        { value: label(o.value, 512), label: label(o.label || o.value), ...(o.enLabel && { enLabel: label(o.enLabel) }) });
    }
    const value = selected?.[id] ?? field.default;
    if (["select", "boolean", "number"].includes(type) && value != null && value !== "") {
      check(Object.hasOwn(portableSettings({ inputs: [clean] }, { [id]: value }), id), "预设值超出允许的选项或范围。");
      clean.default = value;
    }
    return clean;
  });
}

function cleanSteps(raw, inputs) {
  check(Array.isArray(raw) && raw.length && raw.length <= 32, "工作流需要 1 到 32 个步骤。");
  const error = validateStepList(raw);
  check(!error, error);
  const seen = new Set();
  function refs(value, key = "", depth = 0) {
    check(depth < 16);
    if (/paths?$/i.test(key)) {
      const match = typeof value === "string" && value.match(/^\{\{(inputs|steps)\.([\w-]+)(?:\.(path|videoPath|previewImagePath))?\}\}$/);
      check(match && (match[1] === "inputs" ? !match[3] && inputs.some(i => i.id === match[2] && i.type === "image")
        : match[3] && seen.has(match[2])), "素材只能引用新输入或先前步骤的输出。");
    }
    if (typeof value === "string") {
      const rest = value.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, path) => {
        const [scope, id, field, ...more] = path.split(".");
        check(!more.length && (scope === "inputs" ? !field && inputs.some(i => i.id === id)
          : scope === "steps" && seen.has(id) && identifier(field)), "存在未知输入、工程变量或无效步骤引用。");
        return "";
      });
      check(!rest.includes("{{") && !rest.includes("}}"), "模板表达式无效。");
    } else if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) refs(v, k, depth + 1);
    }
  }
  return raw.map((step, i) => {
    const id = step.id ?? "step" + (i + 1);
    check(identifier(id) && !seen.has(id) && step.action === step.action.trim() && record(step.args ?? {}));
    const clean = { id, action: step.action, ...(step.when !== undefined && { when: step.when }), args: step.args ?? {} };
    inspectTree(clean);
    refs(clean);
    seen.add(id);
    return clean;
  });
}

function bundled(packs, id) {
  const base = packs.find(w => w.source === "builtin" && w.id === id && w.valid && w.runtime === "script");
  check(PRESET_BASES.includes(id) && base?.entry === "run.py", "只能分享随插件提供的内置脚本预设。");
  return base;
}

function prepare(args, { packs = [], project }) {
  const notes = [];
  const { from } = args;
  let kind = from, source, settings = {}, base;
  if (from === "project") {
    const captured = projectRecipe(project, { kind: args.kind || "auto", id: "community-" + suffix(),
      name: args.name || "工程模板", author: args.author || "Creator" });
    source = captured.manifest;
    notes.push(...captured.notes);
    kind = captured.kind;
  } else if (from === "import") {
    source = parse(args.text);
    if (source.runtime === "builtin-preset") {
      base = bundled(packs, source.builtinPreset);
      check(source.baseVersion === base.version && source.baseDigest === base.packSha256,
        "内置脚本版本或内容不一致，请在相同版本的 Craft Flow 中打开。");
      check(record(source.settings) && Object.keys(source).every(k => ["schemaVersion","id","runtime","name","author",
        "builtinPreset","baseVersion","baseDigest","settings"].includes(k)));
      settings = portableSettings(base, source.settings);
      check(Object.keys(settings).length === Object.keys(source.settings).length, "脚本预设含不支持的设置。");
    }
  } else {
    check(from === "run" || from === "pack", "请选择工作流来源。");
    let run;
    if (from === "run") {
      run = [...(project?.workflowRuns || [])].reverse().find(r => r.status === "completed" && (!args.runId || r.runId === args.runId));
      check(run, "未找到这次成功运行的记录。");
    }
    const pack = packs.find(p => p.id === (run ? run.workflowId : args.workflowId));
    check(pack?.valid, "对应工作流已移除或无效。");
    if (run) check(run.packSha256 && run.packSha256 === pack.packSha256,
      "旧记录缺少版本信息或工作流已经变化。请选择当前工作流，重新确认参数。");
    settings = portableSettings(pack, run ? run.recipeInputs : args.inputs);
    if (pack.runtime === "script") {
      base = bundled(packs, pack.source === "builtin" ? pack.id : pack.builtinPreset);
      settings = portableSettings(base, { ...Object.fromEntries(pack.inputs.map(i => [i.id, i.default])), ...settings });
    }
    source = { ...pack, id: "community-" + suffix(), name: args.name || pack.zhName, author: args.author || (pack.id.startsWith("recipe-") ? pack.author : "Creator") };
    notes.push("仅保留数值、开关和选项。请重新填写文字和素材。分享前请检查步骤内的固定文案与署名。");
  }
  const id = source.id;
  check(identifier(id), "需要有效的工作流 ID。");
  const name = label(source.name || source.zhName, 70);
  const author = label(source.author || "Creator", 48);
  const common = { schemaVersion: 1, id, name, author };
  let manifest, inputs, steps;
  if (base) {
    manifest = { ...common, runtime: "builtin-preset", builtinPreset: base.id,
      baseVersion: base.version, baseDigest: base.packSha256, settings };
    inputs = base.inputs;
    steps = base.preSteps;
    notes.push("仅引用本机内置的 " + base.zhName + "，不包含脚本。保存后须重新审阅并授权。");
  } else {
    check(source.runtime === "declarative" && (source.preSteps === undefined || (Array.isArray(source.preSteps) && !source.preSteps.length)), "只接受声明式工作流和内置预设，不接受外部脚本。");
    inputs = schema(source.inputs ?? [], settings);
    steps = cleanSteps(source.steps, inputs);
    check(["new", "active"].includes(source.projectScope ?? "new"));
    const local = steps.every(s => localActions.has(s.action));
    manifest = { ...common, zhName: name, badge: label(source.badge || "FLOW", 6),
      category: label(source.category || "custom"), version: "1.0.0",
      description: source.description || "可替换输入的工作流模板。",
      ...(source.enDescription && { enDescription: source.enDescription }),
      runtime: "declarative", projectScope: source.projectScope || "new", noApiKey: local,
      ...(local && id.startsWith("community-") && { community: true }), inputs, steps,
      nextModule: source.nextModule || "flows" };
    check(typeof manifest.description === "string" && (!manifest.enDescription || typeof manifest.enDescription === "string")
      && identifier(manifest.nextModule));
  }
  inspectTree(manifest);
  const text = JSON.stringify(manifest, null, 2) + "\n";
  check(Buffer.byteLength(text) <= LIMIT, "分享内容超过 128 KiB。");
  const paid = steps.some(s => !localActions.has(s.action));
  notes.push((base || manifest).projectScope === "active" ? "运行时使用当前工程。" : "默认在新工程运行。");
  if (paid) notes.push("含可能产生费用的步骤。预览和保存均不执行。");
  const titles = steps.map(s => s.action + (s.when !== undefined ? "（按条件）" : ""));
  if (base) titles.push(base.zhName);
  return { manifest, base, recipe: { name, author, kind, text, canSubmit: canSubmitRecipe(manifest), filename: id + ".json", notes,
    enInputs: inputs.map(i => i.enLabel || i.label),
    enSteps: [...steps.map(s => s.action + (s.when !== undefined ? " (conditional)" : "")), ...(base ? [base.name] : [])],
    inputs: inputs.map(i => i.label), steps: titles, paid, script: Boolean(base), sha256: hash(text) } };
}

export function previewRecipe(args, context) {
  return prepare(args, context).recipe;
}

export function saveRecipe({ text, sha256 }, context) {
  const { manifest, base, recipe } = prepare({ from: "import", text }, context);
  check(recipe.text === text && sha256 === recipe.sha256, "预览内容已更改，请重新预览。");
  const source = base || manifest;
  const id = "recipe-" + suffix();
  let scriptCode;
  if (base) {
    scriptCode = fs.readFileSync(base.entryPath, "utf8");
    check(scriptCode.trim() && hash(scriptCode) === base.entrySha256, "脚本已变化，请重新预览。");
  }
  return scaffoldFlowPack({ id, dataDir: context.dataDir, scope: "user", overwrite: false, pin: false,
    name: manifest.name, zhName: manifest.name, badge: source.badge, description: source.description,
    runtime: source.runtime, projectScope: source.projectScope, nextModule: source.nextModule,
    inputs: base ? base.inputs.map(i => Object.hasOwn(manifest.settings, i.id)
      ? { ...i, default: manifest.settings[i.id] } : i) : manifest.inputs,
    steps: manifest.steps, preSteps: base?.preSteps, scriptCode,
    recipeMeta: { author: manifest.author, category: source.category, enDescription: source.enDescription, noApiKey: source.noApiKey, builtinPreset: base?.id } });
}
