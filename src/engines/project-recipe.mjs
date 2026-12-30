// Project snapshots contain private paths, arbitrary labels, prompts and account
// metadata. Build each step from scratch, copying only numbers and known enums.
// The caller supplies the public identity separately from the project.
const CAMERA = ["zoom-in", "zoom-out", "pan-left", "pan-right"];
const PARALLAX = ["orbit", "dolly-in", "pan-horizontal", "float-breathe", "dramatic-reveal"];
const RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "5:2", "auto"];
const hasText = value => typeof value === "string" && value.trim() !== "";
const list = value => Array.isArray(value) ? value : [];
const ref = id => "{{inputs." + id + "}}";
const image = (id, label, enLabel, required) => ({ id, label, enLabel, type: "image", required });

function number(value, fallback) {
  const n = hasText(value) ? Number(value) : value;
  return Number.isFinite(n) ? n : fallback;
}

// performExtract writes an indexed batch with one shared base-36 timestamp.
// Edits move the original path to history. Generic imported layers alone do
// not prove that a paid image extraction took place.
function extractedLayers(project) {
  const batches = new Map();
  for (const layer of list(project?.layers)) {
    for (const file of [layer?.path, ...list(layer?.history)]) {
      if (!hasText(file)) continue;
      const match = /(?:^|[\\/])layer_0([0-5])_[^\\/]+_([a-z0-9]+)\.png$/i.exec(file);
      if (!match) continue;
      const indices = batches.get(match[2]) || new Set();
      indices.add(Number(match[1]));
      batches.set(match[2], indices);
    }
  }
  const candidates = [...batches.values()].filter(set => set.size >= 2 && set.has(0) && Math.max(...set) === set.size - 1);
  return candidates.length === 1 ? candidates[0].size : 0;
}

export function recipeKinds(project) {
  const kinds = [];
  const clips = list(project?.timeline?.clips);
  if (clips.length && Array.from(clips).every(clip => hasText(clip?.path))) kinds.push("timeline");
  if (hasText(list(project?.parallaxVideos).at(-1)?.path)) kinds.push("parallax");
  if (hasText(project?.svgPath) && (hasText(project.svgPrompt) || /(?:^|[\\/])layered_[a-z0-9]+\.svg$/i.test(project.svgPath))) kinds.push("svg");
  if (hasText(project?.stickerSheetPath)) kinds.push("stickers");
  if (extractedLayers(project)) kinds.push("extract");
  // A module selection is a preference, never evidence of a completed action.
  const current = kinds.indexOf(project?.mode);
  if (current > 0) kinds.unshift(...kinds.splice(current, 1));
  return kinds;
}

function timelineRecipe(timeline, notes) {
  const inputs = [];
  let hasTrim = false;
  let localOnly = timeline.clips.length > 10;
  const clips = timeline.clips.map((clip, i) => {
    const id = "shot" + (i + 1);
    const label = "镜头 " + (i + 1);
    const enLabel = "Shot " + (i + 1);
    inputs.push(image(id, label + " · 图片或视频路径", enLabel + " · Image or video path", true));
    // Same effective timing and default movement as buildSceneTimelineVideo.
    const start = Math.max(0, number(clip.trimStart, 0));
    const end = number(clip.trimEnd, 0);
    const durationSec = Math.max(0.5, end > start ? end - start : number(clip.durationSec, 4) || 4);
    const motion = CAMERA.includes(clip.motion) ? clip.motion : "zoom-in";
    if (clip.motion && motion !== clip.motion) notes.add("未识别的图片运镜已按渲染器默认值改为推近。");
    const shot = { id, label: enLabel, path: ref(id), durationSec, motion };
    if (start > 0) shot.trimStart = start;
    if (end > start) shot.trimEnd = end;
    if (timeline.preserveClipAudio === false || clip.muteAudio === true) shot.muteAudio = true;
    if (start > 0 || end > start) hasTrim = true;
    if (shot.muteAudio || durationSec < 1 || durationSec > 10) localOnly = true;
    return shot;
  });
  if (hasTrim) notes.add("保留了视频裁切时间，请选择足够长的替换片段。图片沿用裁切后的镜头时长。");
  if (localOnly || hasTrim) notes.add("保留了超出当前社区投稿范围的镜头设置，可在本地复用。");
  if (timeline.bgmPath || timeline.voicePath) notes.add("配乐和旁白未导出，请在新工程中重新添加。");
  const size = timeline.renderSize;
  const knownSize = size && [size.width, size.height].every(v => Number.isInteger(v) && v % 2 === 0 && v >= 160 && v <= 4096);
  const { width, height } = knownSize ? size : { width: 1280, height: 720 };
  if (width > 1920 || height > 1920) notes.add("保留了超出当前社区投稿范围的镜头设置，可在本地复用。");
  notes.add(knownSize ? "沿用最近渲染的画幅。字幕、原始素材和生成过程不随模板导出。"
    : "只保留镜头和转场，使用时间线默认的 1280×720 输出。字幕、原始素材和生成过程不随模板导出。");
  const transitionSec = Math.max(0, Math.min(0.8, number(timeline.transitionSec, 0.4)));
  return {
    inputs, action: "timeline.render", badge: "CUT", category: "film",
    description: "按顺序上传替换图片或粘贴本地视频路径，复用 " + clips.length + " 个镜头的节奏、图片运镜和转场。",
    enDescription: "Upload images or paste local video paths to reuse timing, still-image motion and transitions across " + clips.length + " shots.",
    args: { width, height, transitionSec, clips },
  };
}

function parallaxRecipe(video, notes) {
  const motion = PARALLAX.includes(video.motion) ? video.motion : "orbit";
  if (motion !== video.motion) notes.add("未记录可识别的视差运镜，默认使用环绕。");
  const intensity = number(video.intensity, null);
  if (intensity === null) notes.add("原片没有记录视差强度，默认使用 100%。");
  const durationSec = number(video.durationSec, 4);
  const fps = number(video.fps, 30) === 60 ? 60 : 30;
  if (durationSec < 1 || durationSec > 10 || intensity < 0 || intensity > 2) {
    notes.add("保留了超出当前社区投稿范围的视差设置，可在本地复用。");
  }
  notes.add("只提取最近一次视差运镜。运行时使用当前工程的画布和至少两个可见图层。");
  return {
    inputs: [], action: "compositor.parallax", badge: "2.5D", category: "effects",
    description: "在当前工程的至少两个可见图层上复用视差运镜、时长和帧率，输出视频。",
    enDescription: "Render a parallax video with the saved motion, timing and frame rate on at least two visible layers in the active project.",
    args: { motion, durationSec, fps, intensity: intensity ?? 1 },
  };
}

function generationRecipe(project, kind, notes) {
  const isSvg = kind === "svg";
  const isSheet = kind === "stickers";
  // sourceImagePath can outlive a previous module. A text-based SVG should
  // still run without the unrelated photo left by another tool.
  const needsImage = !isSheet && hasText(project.sourceImagePath) && (!isSvg || !hasText(project.svgPrompt));
  const inputs = [
    { id: "prompt", label: needsImage ? "补充描述（选填）" : "新的画面描述", enLabel: needsImage ? "Optional instructions" : "New prompt", type: "textarea", required: !needsImage },
    image("imagePath", needsImage ? "替换原图" : "参考图（选填）", needsImage ? "Replacement image" : "Optional reference image", needsImage),
  ];
  const args = { prompt: ref("prompt"), imagePath: ref("imagePath"), useIngredients: false };
  notes.add("仅提取生成步骤，原提示词、素材和后续编辑均未导出。运行会调用付费 API，当前广场暂不接受此类投稿。");
  notes.add("工程未保留生成分辨率，将使用工作流默认值。");
  let badge, title, enTitle;
  if (isSvg) {
    badge = "SVG";
    title = "可编辑的分层 SVG";
    enTitle = "a layered SVG";
    args.aspectRatio = RATIOS.includes(project.svgAspectRatio) ? project.svgAspectRatio : "16:9";
    if (args.aspectRatio !== project.svgAspectRatio) notes.add("未记录可识别的 SVG 比例，默认使用 16:9。");
  } else if (isSheet) {
    badge = "STKR";
    title = "贴纸整板并自动切片";
    enTitle = "a sticker sheet and slice it into stickers";
    const n = list(project.stickers).length;
    inputs.push(
      { id: "count", label: "贴纸数量", enLabel: "Sticker count", type: "number", min: 1, max: 9, step: 1, default: n >= 1 && n <= 9 ? n : 4 },
      { id: "style", label: "贴纸风格", enLabel: "Sticker style", type: "select", default: "diecut-white",
        options: [
          ["diecut-white", "白边模切", "White die-cut"], ["holographic", "镭射", "Holographic"],
          ["handdrawn", "手绘", "Hand-drawn"], ["3d-vinyl", "立体玩偶", "3D vinyl"], ["clean-rgba", "透明无边", "Borderless"],
        ].map(([value, label, enLabel]) => ({ value, label, enLabel })) },
    );
    args.count = ref("count");
    args.style = ref("style");
    notes.add("原始数量和风格未记录。数量按可用切片数预填，无法推断时预填 4 张，请重新选择风格。");
  } else {
    badge = "RGBA";
    title = "独立的 RGBA 图层";
    enTitle = "separate RGBA layers";
    args.layerCount = extractedLayers(project);
    args.aspectRatio = "auto";
    notes.add("按同批拆图结果推算图层数，画幅使用自动模式。");
  }
  return {
    inputs, action: "nb3." + kind, badge, category: isSheet ? "social" : "effects", args,
    description: "使用新的描述或参考图生成" + title + "。运行需要 API 配置并可能产生费用。",
    enDescription: "Supply a new prompt or image to generate " + enTitle + ". Requires a configured API and may incur charges.",
  };
}

export function projectRecipe(project, { id = "project-recipe", name = "工程模板", author = "Creator", kind = "auto" } = {}) {
  const kinds = recipeKinds(project);
  if (kind === "auto") kind = kinds[0];
  if (!kinds.includes(kind)) {
    if ((!kind || kind === "timeline") && list(project?.timeline?.clips).length) {
      throw new Error("时间线含有缺失素材的镜头，请补齐后再提取。");
    }
    throw new Error("没有可提取的对应步骤。请先编排时间线、渲染视差视频或完成 SVG、贴纸、图层生成。");
  }
  const notes = new Set();
  const recipe = kind === "timeline" ? timelineRecipe(project.timeline, notes)
    : kind === "parallax" ? parallaxRecipe(project.parallaxVideos.at(-1), notes)
      : generationRecipe(project, kind, notes);
  if (kinds.length > 1) notes.add("每次只提取一种操作。其他模块可单独保存为模板。");
  const { inputs, action, args, ...metadata } = recipe;
  const manifest = {
    schemaVersion: 1, id, name, zhName: name, author, version: "1.0.0", ...metadata,
    runtime: "declarative", projectScope: kind === "parallax" ? "active" : "new",
    noApiKey: action === "timeline.render" || action === "compositor.parallax",
    ...(id.startsWith("community-") ? { community: true } : {}),
    inputs, steps: [{ id: "output", action, args }], nextModule: kind,
  };
  return { manifest, notes: [...notes], kind };
}
