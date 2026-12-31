// Only the installed built-ins can use this planner. It adds no manifest
// primitives and never gives the Python renderers API credentials.
import files from "node:fs";
import system from "node:os";
import paths from "node:path";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { buildMinimalScriptEnv, getRuntimeHealth, requirePythonWithPillow } from "./runtime-env.mjs";
import { callGeminiModel, extractParts, resolveGeminiConfig } from "./gemini.mjs";
import { getMimeByPath, readImageDimensions } from "./png-inspect.mjs";
import { LYRIA_MODEL } from "./audio.mjs";
import gear from "../workflows/gear-foundry/catalog.json" with { type: "json" };
import reactions from "../workflows/sticker-factory/catalog.json" with { type: "json" };

const GEAR = "gear-foundry";
const STICKERS = "sticker-factory";
const AD = "commerce-director";
export const isFlagship = pack => pack.source === "builtin" && [GEAR, STICKERS, AD].includes(pack.id);

function artDirection(group, theme) {
  const row = i => group.items.slice(i, i + 5).map(x => x.description).join("; ");
  return [
    "Draw exactly ten separate collectible " + group.id + " icons for a 2D game inventory, landscape 16:9.",
    "Invisible grid of FIVE equal columns and TWO equal rows. Centers at 10%, 30%, 50%, 70%, 90% width and 25%, 75% height. One icon per cell within 15% of image width and 38% height, generous gutters. Show all tips. Tilt long objects diagonally.",
    "TOP ROW from left: " + row(0) + ". BOTTOM ROW from left: " + row(5) + ".",
    "Art direction: " + theme + ". Consistent bold silhouettes, detailed materials, strong top-left highlights.",
    "Completely flat chroma green (#00FF00) background including all gaps and holes. No green on icons. No floor, glow, cast shadows, letters, characters, frames, visible grid lines, words, numbers or extra elements.",
  ].join("\n");
}

function stickerDirection(index, theme) {
  return [
    "Draw the same character in the attached image in SIX distinct poses. Preserve face, silhouette, colors, proportions, costume and markings across the set. " + theme,
    "A transparent 3:2 PNG sheet, THREE equal columns by TWO equal rows. Exactly one complete sticker per slot. Keep every pose and prop inside the central 78% of its cell, with generous completely transparent horizontal and vertical gutters. No panel borders.",
    "Row-major order, left to right, top then bottom:",
    ...reactions.slice(index * 6, (index + 1) * 6).map(({ action }, i) => (i + 1) + ". " + action),
    "Crisp silhouettes readable as chat icons, expressive body language. No letters, speech bubbles, words, frames, backdrops, checkerboards or shadows. Empty space must have native zero alpha.",
  ].join("\n");
}

const shots = [
  "Opening macro. A striking tactile close-up of a signature material and logo detail with a directional rim light, no extra words.",
  "In context. Show the full product at a three-quarter angle in a believable environment where the product is used. Natural depth, no people.",
  "Final packshot. Straight-on hero view, completely visible including top and bottom edges, centered in the upper two thirds, quiet space below.",
];

export function imagePlan(id, theme = "") {
  if (id === GEAR) return gear.map(group => ({
    key: group.id, prompt: artDirection(group, theme), aspectRatio: "16:9",
  }));
  if (id === STICKERS) return Array.from({ length: 4 }, (_, i) => ({
    key: "sheet" + (i + 1), prompt: stickerDirection(i, theme), aspectRatio: "3:2", background: "TRANSPARENT",
  }));
  if (id !== AD) throw new Error("未知工作流。");
  return shots.map((shot, i) => ({
    key: "scene" + (i + 1), aspectRatio: "9:16",
    prompt: [
      "Produce ONE premium vertical advertising photograph of the attached product. Preserve the exact identity, package design, existing logo, dimensions and colors. No layout, no invented claims, no new text or border.",
      "Campaign: " + (theme || "Minimal editorial studio lighting, tactile surfaces and accents from the packaging palette") + ".",
      shot, "Keep the lower quarter quiet for later typography.",
    ].join("\n"),
  }));
}

function localFile(input, label) {
  if (typeof input !== "string" || !input.trim()) throw new Error("请选择图片 " + label);
  const p = paths.resolve(input.trim().replace(/^~[/\\]/, () => system.homedir() + paths.sep));
  const stat = files.statSync(p, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > 24 * 1024 * 1024 || !/\.(png|jpe?g|webp)$/i.test(p))
    throw new Error(label + " 需要 24 MB 以内的本地 PNG、JPEG 或 WebP。");
  const { width, height } = readImageDimensions(p);
  if (!width || !height || width * height > 18_000_000) throw new Error(label + " 无法识别或超过 1800 万像素。");
  return p;
}

async function check(python, argv, signal, input) {
  await new Promise((resolve, reject) => {
    const child = execFile(python, ["-B", ...argv], {
      timeout: 45_000, signal: signal || undefined, windowsHide: true, env: buildMinimalScriptEnv(),
    }, (error, _, stderr) => {
      if (!error) return resolve();
      reject(new Error(String(stderr || error.message).trim().slice(-500)));
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

function generatedFile(runDir, key, response) {
  const { images, finishReason } = extractParts(response);
  const image = images[0];
  const ext = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" }[image?.mimeType];
  if (finishReason !== "STOP" || images.length !== 1 || !ext || !image.buffer?.length ||
      image.buffer.length > 24 * 1024 * 1024) throw new Error("没有收到唯一完整的原图，请检查模型与用量。");
  const file = paths.join(runDir, key + ext);
  files.writeFileSync(file, image.buffer, { flag: "wx" });
  return file;
}

// Resolve all input files, runtime requirements and optional paid routes
// before creating a project. Consent never goes into the saved recipe.
export async function prepareFlagship({ pack, prepared, projectId, configFile, signal, studio, readHistory }) {
  if (!isFlagship(pack)) return null;
  if (projectId) throw new Error("此工作流会新建工程，请勿传入已有工程。");
  const { id } = pack;
  const values = prepared.inputs;
  const ai = values.mode === "ai";
  const localReuse = values.confirmLocalReuse === true;
  const apiConsent = values.confirmApi === true;
  if (ai && (!studio || localReuse === apiConsent)) throw new Error("请在 Craft Flow 面板单独确认本地复用或本次 API 费用。");
  if (!ai && (values.lyria || values.confirmApi || localReuse || values.resume != null)) throw new Error("本地模式不能启用付费选项。");
  const text = key => {
    const value = values[key] ?? "";
    if (typeof value !== "string" || value.length > 800 || value.includes("\0")) throw new Error("请检查输入 " + key);
    return value.trim();
  };
  const theme = ai ? text("theme") : "";
  if (ai && id === GEAR && !theme) throw new Error("请输入装备画风和世界观。");
  const plan = imagePlan(id, theme);
  // A local-only confirmation must never be upgraded to a billable request.
  const renderOnly = ai && values.resume?.count === plan.length && !(id === AD && values.lyria === true);
  if (localReuse !== renderOnly) throw new Error("复用范围已更改，请重新确认本次制作方式。");
  const inputs = { mode: ai ? "ai" : "local" };
  if (ai) inputs.theme = theme;
  if (id === AD || (ai && id === STICKERS)) inputs.imagePath = localFile(values.imagePath, "参考图");
  if (id === AD) Object.assign(inputs, { title: text("title"), tagline: text("tagline"), lyria: ai && values.lyria === true });
  if (!ai && id !== AD) {
    for (const { key } of plan) inputs[key] = localFile(values[key], key);
    if (new Set(plan.map(({ key }) => files.realpathSync(inputs[key]))).size !== plan.length)
      throw new Error("请为每一组选择不同的原图。");
  }
  const python = requirePythonWithPillow(pack.zhName);
  if (id === AD) {
    const { ffmpegPath, ffprobePath } = getRuntimeHealth();
    if (!ffmpegPath || !ffprobePath) throw new Error("请先安装 FFmpeg 和 ffprobe。");
    await check(python, [pack.entryPath, "--preflight"], signal, JSON.stringify(inputs));
  }
  let reference;
  if (ai && inputs.imagePath) {
    // Decode before uploading. Pin a single reference for the entire series.
    const validate = "from PIL import Image; import sys; i=Image.open(sys.argv[1]); assert i.format in ('PNG','WEBP','JPEG') and not getattr(i,'is_animated',False); i.load()";
    await check(python, ["-c", validate, inputs.imagePath], signal);
    reference = { inlineData: { data: files.readFileSync(inputs.imagePath).toString("base64"), mimeType: getMimeByPath(inputs.imagePath) } };
  }
  // Never accept a path or a number of steps to skip on its own. The previous
  // failed run must match this plan and each previously verified sheet.
  const digest = data => createHash("sha256").update(data).digest("hex");
  const reuse = [];
  if (ai) {
    prepared.planHash = digest(JSON.stringify([plan, reference?.inlineData.data || ""]));
    prepared.imageHashes = [];
    if (values.resume != null) {
      const { projectId: prior, runId, count } = values.resume;
      const reject = () => { throw new Error("无法复用。请检查原工程、主题、参考图和已生成的文件，本次未发起 API 请求。"); };
      if (typeof prior !== "string" || typeof runId !== "string" || !Number.isInteger(count) ||
          count <= 0 || count > plan.length || !readHistory) reject();
      const history = readHistory(prior);
      const record = history?.runs?.filter(row => row.workflowId === id).at(-1);
      if (record?.runId !== runId || !["failed_partial", "cancelled_partial"].includes(record.status) || record.planHash !== prepared.planHash ||
          record.reusableCount !== count || record.imageHashes?.length !== count ||
          !new RegExp("^wf_" + id + "_[a-z0-9]+$").test(runId)) reject();
      const parent = paths.join(history.dir, "workflows", runId);
      for (let i = 0; i < count; i++) {
        const art = record.outputs?.[i];
        if (art?.kind !== "image" || art.label !== plan[i].key || paths.dirname(art.path) !== parent ||
            files.realpathSync(art.path) !== paths.join(files.realpathSync(history.dir), "workflows", runId, paths.basename(art.path))) reject();
        const file = localFile(art.path, art.label);
        const bytes = files.readFileSync(file);
        if (digest(bytes) !== record.imageHashes[i]) reject();
        reuse.push({ bytes, ext: paths.extname(file) });
      }
    }
  }
  if (localReuse && reuse.length !== plan.length) throw new Error("缺少本地原图，未发起 API 请求。");
  const config = ai && reuse.length < plan.length ? resolveGeminiConfig(configFile) : null;
  if (config && (config.baseUrlInvalid || (config.effectiveAuthMode === "vertex_adc" ? !config.vertexStatus?.ready : !config.apiKey)))
    throw new Error("请先连接 Gemini API 或 Vertex AI，或改为本地制作。");
  prepared.inputs = inputs;
  prepared.effectivePreSteps = (id === AD && !ai ? [] : plan).map(({ key }, index) => ({
    id: key, action: "flagship.source", args: { index },
    label: (index < reuse.length ? "复用" : ai ? "生成" : "读取") + (id === GEAR ? "装备" : id === STICKERS ? "表情" : "分镜") + " · " + key,
  }));
  if (inputs.lyria) prepared.effectivePreSteps.push({
    id: "score", action: "audio.music", args: {
      model: LYRIA_MODEL, bpm: 120, instrumental: true,
      prompt: "An instrumental soundtrack for a premium product spot. A memorable mallet motif with soft bass. Strong opening beat, accents at 2 and 5 seconds, clean resolution at 8 seconds. " + theme,
    },
  });
  const generated = [];
  const hashes = new Set();
  return async ({ args: { index }, runDir, signal }) => {
    const { key, prompt, ...imageConfig } = plan[index];
    if (!ai) return { path: inputs[key] };
    if (generated.length !== index) throw new Error("镜头顺序异常，已停止。");
    try {
      let file;
      if (reuse[index]) {
        file = paths.join(runDir, key + reuse[index].ext);
        files.writeFileSync(file, reuse[index].bytes, { flag: "wx" });
      } else {
        if (!config) throw new Error("缺少本地原图，未发起 API 请求。");
        const response = await callGeminiModel(configFile, null, {
          contents: [{ parts: [...(reference ? [reference] : []), { text: prompt }] }],
          // A 1K sheet covers the 240/256px exports and 720p portrait shots.
          // Keep resolution outside the plan digest so verified 2K originals remain reusable.
          generationConfig: { responseModalities: ["IMAGE"], imageConfig: { ...imageConfig, imageSize: "1K" } },
        }, 480_000, { signal, retry: false, config });
        file = generatedFile(runDir, key, response);
      }
      const hash = digest(files.readFileSync(file));
      if (hashes.has(hash)) throw new Error("返回了重复画面。");
      await check(python, [pack.entryPath, "--check-sheet", ...(id === STICKERS ? generated : []), file], signal);
      hashes.add(hash);
      generated.push(file);
      prepared.imageHashes.push(hash);
      return { path: file, previewImagePath: file, outputs: [{ path: file, kind: "image", label: key }] };
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error("第 " + (index + 1) + "/" + plan.length + " 组（" + key + "）已暂停，未自动重试。请核对 API 用量和本次原图 " + runDir + "。\n" + error.message);
    }
  };
}
