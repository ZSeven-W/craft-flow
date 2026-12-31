import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getMimeByPath, inspectPngBuffer } from "./png-inspect.mjs";
import { proxyFetch } from "./http.mjs";
import {
  buildVertexModelUrl,
  clearVertexTokenCache,
  DEFAULT_VERTEX_LOCATION,
  DEFAULT_VERTEX_VEO_MODEL,
  getVertexAccessToken,
  inspectVertexAdcStatus,
} from "./vertex-auth.mjs";

export const DEFAULT_MODEL = "gemini-nano-banana-3";
export const DEFAULT_OMNI_VIDEO_MODEL = "gemini-omni-1.2-flash";
export const VISION_MODEL = "gemini-3.6-flash";
const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com";

export function validateApiBaseUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return DEFAULT_BASE_URL;
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    throw new Error(`无效的 API Base URL：${s}`);
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
    throw new Error(`安全拦截：非本机 API Base URL 仅支持 HTTPS（已拒绝 ${parsed.protocol}）。`);
  }
  // Strip credentials/query/hash cleanly
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${cleanPath}`;
}

function resolveSafeBaseUrl(rawUrl) {
  try {
    return { baseUrl: validateApiBaseUrl(rawUrl || DEFAULT_BASE_URL), baseUrlInvalid: false, warning: null };
  } catch (err) {
    // SECURITY: NEVER silently fall back to generativelanguage.googleapis.com with an existing custom gateway API key!
    // Block requests until the user explicitly confirms or replaces the invalid non-HTTPS Base URL.
    return {
      baseUrl: "",
      baseUrlInvalid: true,
      warning: `已拦截不安全的旧版 Base URL 配置（${err?.message || "需为 HTTPS"}）。为防止把原自定义网关密钥误发给默认 Google 端点，已暂停发起模型请求；请在「API 设置」重新确认合法 HTTPS 地址或清空 Base URL。`,
    };
  }
}

function sanitizeBaseUrlDisplay(rawUrl) {
  try {
    const parsed = new URL(rawUrl || DEFAULT_BASE_URL);
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  } catch {
    return DEFAULT_BASE_URL;
  }
}

function parseEnvFile(filePath) {
  const out = {};
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
      const cleaned = trimmed.replace(/^export\s+/, "");
      const idx = cleaned.indexOf("=");
      if (idx <= 0) continue;
      const key = cleaned.slice(0, idx).trim();
      let val = cleaned.slice(idx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (val) out[key] = val;
    }
    return { values: out, readError: null };
  } catch (err) {
    if (err?.code === "ENOENT" || err?.code === "ENOTDIR") {
      return { values: out, readError: null };
    }
    return { values: out, readError: err?.message || String(err) };
  }
}

function collectInheritedEnvSources() {
  const envBaseUrl = (process.env.GEMINI_BASE_URL || process.env.GOOGLE_GENAI_BASE_URL || "").trim();
  const envApiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  const envSource = process.env.GEMINI_API_KEY
    ? "env:GEMINI_API_KEY"
    : process.env.GOOGLE_API_KEY
    ? "env:GOOGLE_API_KEY"
    : null;

  const candidates = [
    { file: path.join(os.homedir(), ".baoyu-skills", ".env"), label: "~/.baoyu-skills/.env" },
    { file: path.join(os.homedir(), ".gemini", ".env"), label: "~/.gemini/.env" },
    { file: path.join(os.homedir(), ".env"), label: "~/.env" },
  ];
  let dotenvKeyHit = null;
  let dotenvBaseUrl = "";
  let dotenvVeoKey = "";
  let dotenvReadError = null;
  let dotenvBaseErrorBeforeHit = null;
  let dotenvKeyErrorBeforeHit = null;
  for (const c of candidates) {
    const { values: parsed, readError } = parseEnvFile(c.file);
    if (readError) {
      const msg = `${c.label}: ${readError}`;
      if (!dotenvReadError) dotenvReadError = msg;
      if (!dotenvBaseUrl && !dotenvBaseErrorBeforeHit) dotenvBaseErrorBeforeHit = msg;
      if (!dotenvKeyHit && !dotenvKeyErrorBeforeHit) dotenvKeyErrorBeforeHit = msg;
      continue;
    }
    const b = (parsed.GEMINI_BASE_URL || parsed.GOOGLE_GENAI_BASE_URL || "").trim();
    if (b && !dotenvBaseUrl) dotenvBaseUrl = b;
    const vk = (parsed.VEO_API_KEY || "").trim();
    if (vk && !dotenvVeoKey) dotenvVeoKey = vk;
    const k = (parsed.GEMINI_API_KEY || parsed.GOOGLE_API_KEY || "").trim();
    if (k && !dotenvKeyHit) dotenvKeyHit = { key: k, parsed, label: c.label };
  }
  const inheritedBaseUrl =
    envBaseUrl ||
    (dotenvKeyHit?.parsed?.GEMINI_BASE_URL || dotenvKeyHit?.parsed?.GOOGLE_GENAI_BASE_URL || "").trim() ||
    dotenvBaseUrl ||
    "";
  const inheritedVeoKey = (process.env.VEO_API_KEY || dotenvKeyHit?.parsed?.VEO_API_KEY || dotenvVeoKey || "").trim();
  return {
    envBaseUrl,
    envApiKey,
    envSource,
    dotenvKeyHit,
    inheritedBaseUrl,
    inheritedVeoKey,
    dotenvReadError,
    dotenvBaseErrorBeforeHit,
    dotenvKeyErrorBeforeHit,
  };
}

export function resolveGeminiConfig(pluginConfigPath, { useGeminiKey = false } = {}) {
  let saved = {};
  let configReadError = null;
  if (pluginConfigPath) {
    try {
      const rawCfg = fs.readFileSync(pluginConfigPath, "utf8");
      const parsed = JSON.parse(rawCfg);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        configReadError = "插件配置文件格式无效（非 JSON 对象）";
      } else {
        saved = parsed;
      }
    } catch (err) {
      if (err?.code !== "ENOENT") {
        configReadError = err?.message || String(err);
      }
    }
  }

  const {
    envBaseUrl,
    envApiKey,
    envSource,
    dotenvKeyHit,
    inheritedBaseUrl,
    inheritedVeoKey,
    dotenvReadError,
    dotenvBaseErrorBeforeHit,
    dotenvKeyErrorBeforeHit,
  } = collectInheritedEnvSources();
  const configRev = Number.isInteger(saved?.configRev) ? saved.configRev : 0;

  const rawAuthMode = String(saved?.authMode || process.env.CRAFT_FLOW_AUTH_MODE || "auto")
    .trim()
    .toLowerCase();
  const authMode = useGeminiKey ? "api_key" :
    rawAuthMode === "vertex_adc" || rawAuthMode === "api_key" ? rawAuthMode : "auto";
  const vertexStatus = inspectVertexAdcStatus({
    configuredProject: typeof saved?.vertexProject === "string" ? saved.vertexProject : "",
    configuredLocation: typeof saved?.vertexLocation === "string" ? saved.vertexLocation : "",
  });

  // Fail-closed: if config.json exists but failed to read/parse, NEVER fall back to Google default with any key!
  if (configReadError) {
    return {
      authMode,
      effectiveAuthMode: "api_key",
      apiKey: "",
      baseUrl: "",
      hasCustomBaseUrl: false,
      baseUrlInvalid: true,
      configReadError: true,
      baseUrlWarning: `读取插件配置文件失败（${configReadError}），已暂停发送模型凭据以防目标网关错配。`,
      model: DEFAULT_MODEL,
      omniVideoModel: DEFAULT_OMNI_VIDEO_MODEL,
      veoApiKey: "",
      veoModel: "",
      vertexProject: vertexStatus.projectId,
      vertexLocation: vertexStatus.location,
      vertexStatus,
      source: "error:config",
      configRev,
      rawInheritedBaseUrl: inheritedBaseUrl,
    };
  }

  // Fail-closed on ANY higher-priority .env read error (EIO/EACCES) when no explicit saved gateway or process.env gateway pins the endpoint —
  // even if a lower-priority .env defines a different gateway B!
  const hasExplicitSavedBase =
    saved?.useDefaultBaseUrl === true || (typeof saved?.baseUrl === "string" && saved.baseUrl.trim().length > 0);
  const hasExplicitKeySource =
    (typeof saved?.apiKey === "string" && saved.apiKey.trim().length > 0) || Boolean(envApiKey);
  if (
    authMode !== "vertex_adc" &&
    ((!hasExplicitSavedBase && !envBaseUrl && dotenvReadError) || (!hasExplicitKeySource && dotenvKeyErrorBeforeHit))
  ) {
    const errDetail = dotenvBaseErrorBeforeHit || dotenvKeyErrorBeforeHit || dotenvReadError;
    return {
      authMode,
      effectiveAuthMode: "api_key",
      apiKey: "",
      baseUrl: "",
      hasCustomBaseUrl: false,
      baseUrlInvalid: true,
      configReadError: true,
      baseUrlWarning: `读取本机 .env 配置失败（${errDetail}），已暂停发起模型请求以防网关错配或改道。`,
      model: saved.model || DEFAULT_MODEL,
      omniVideoModel: DEFAULT_OMNI_VIDEO_MODEL,
      veoApiKey: "",
      veoModel: "",
      vertexProject: vertexStatus.projectId,
      vertexLocation: vertexStatus.location,
      vertexStatus,
      source: "error:env",
      configRev,
      rawInheritedBaseUrl: "",
    };
  }

  // Resolve Base URL uniformly across Settings / process.env / .env so updating ONLY apiKey NEVER drops an inherited gateway or bypasses an invalid gateway block!
  const explicitRawBaseUrl =
    saved?.useDefaultBaseUrl === true
      ? ""
      : typeof saved?.baseUrl === "string" && saved.baseUrl.trim()
      ? saved.baseUrl.trim()
      : inheritedBaseUrl || "";
  const effectiveRawBaseUrl = explicitRawBaseUrl || DEFAULT_BASE_URL;
  const { baseUrl, baseUrlInvalid, warning } = resolveSafeBaseUrl(effectiveRawBaseUrl);
  const hasCustomBaseUrl = Boolean(explicitRawBaseUrl && !baseUrlInvalid && baseUrl !== DEFAULT_BASE_URL);

  const inheritedModel =
    process.env.CRAFT_FLOW_MODEL || dotenvKeyHit?.parsed?.CRAFT_FLOW_MODEL || DEFAULT_MODEL;
  const inheritedOmniVideoModel = String(
    process.env.CRAFT_FLOW_OMNI_VIDEO_MODEL ||
      dotenvKeyHit?.parsed?.CRAFT_FLOW_OMNI_VIDEO_MODEL ||
      DEFAULT_OMNI_VIDEO_MODEL
  ).trim();
  const inheritedVeoModel = String(
    process.env.CRAFT_FLOW_VEO_MODEL || dotenvKeyHit?.parsed?.CRAFT_FLOW_VEO_MODEL || ""
  ).trim();

  let resolvedKey = "";
  let resolvedKeySource = "unconfigured";
  if (saved?.apiKey && typeof saved.apiKey === "string" && saved.apiKey.trim()) {
    resolvedKey = saved.apiKey.trim();
    resolvedKeySource = "Craft Flow Settings";
  } else if (envApiKey) {
    resolvedKey = envApiKey;
    resolvedKeySource = envSource;
  } else if (dotenvKeyHit) {
    resolvedKey = dotenvKeyHit.key;
    resolvedKeySource = dotenvKeyHit.label;
  }

  const effectiveAuthMode =
    authMode === "vertex_adc"
      ? "vertex_adc"
      : authMode === "api_key"
      ? "api_key"
      : resolvedKey
      ? "api_key"
      : vertexStatus.ready
      ? "vertex_adc"
      : "api_key";

  const source =
    effectiveAuthMode === "vertex_adc"
      ? vertexStatus.ready
        ? "Google OAuth (Vertex AI)"
        : "Google OAuth (ADC pending)"
      : resolvedKeySource;

  const uiLocale =
    typeof saved?.uiLocale === "string" && ["auto", "en", "zh"].includes(saved.uiLocale.trim().toLowerCase())
      ? saved.uiLocale.trim().toLowerCase()
      : "auto";

  const effectiveVeoModel =
    String(saved.veoModel || inheritedVeoModel || "").trim() ||
    (effectiveAuthMode === "vertex_adc" ? DEFAULT_VERTEX_VEO_MODEL : "");

  return {
    authMode,
    effectiveAuthMode,
    apiKey: resolvedKey,
    baseUrl,
    hasCustomBaseUrl,
    baseUrlInvalid,
    baseUrlWarning: warning,
    model: saved.model || inheritedModel,
    omniVideoModel: String(saved.omniVideoModel || inheritedOmniVideoModel || DEFAULT_OMNI_VIDEO_MODEL).trim(),
    veoApiKey: (saved.veoApiKey || inheritedVeoKey || resolvedKey || "").trim(),
    veoModel: effectiveVeoModel,
    vertexProject: vertexStatus.projectId,
    vertexLocation: vertexStatus.location || DEFAULT_VERTEX_LOCATION,
    vertexStatus,
    source,
    uiLocale,
    configRev,
    rawInheritedBaseUrl: inheritedBaseUrl,
  };
}

export function getPublicApiStatus(pluginConfigPath) {
  const cfg = resolveGeminiConfig(pluginConfigPath);
  const isVertex = cfg.effectiveAuthMode === "vertex_adc";
  const configured = isVertex
    ? Boolean(!cfg.baseUrlInvalid && cfg.vertexStatus?.ready)
    : Boolean(cfg.apiKey && !cfg.baseUrlInvalid);
  return {
    configured,
    authMode: cfg.authMode || "auto",
    effectiveAuthMode: cfg.effectiveAuthMode || "api_key",
    hasApiKey: Boolean(cfg.apiKey),
    source: cfg.source,
    uiLocale: cfg.uiLocale || "auto",
    model: cfg.model,
    omniVideoModel: cfg.omniVideoModel || DEFAULT_OMNI_VIDEO_MODEL,
    baseUrl: cfg.baseUrlInvalid ? "" : sanitizeBaseUrlDisplay(cfg.baseUrl),
    baseUrlInvalid: Boolean(cfg.baseUrlInvalid),
    configRev: cfg.configRev || 0,
    ...(cfg.baseUrlWarning ? { baseUrlWarning: cfg.baseUrlWarning } : {}),
    veoModel: cfg.veoModel,
    veoConfigured: Boolean(
      !cfg.baseUrlInvalid &&
        cfg.veoModel &&
        !/^veo-3\.1-(?:fast-|lite-)?generate-preview$/i.test(cfg.veoModel) &&
        (isVertex ? cfg.vertexStatus?.ready : Boolean(cfg.veoApiKey || cfg.apiKey))
    ),
    hasCustomVeoKey: Boolean(cfg.veoApiKey && cfg.veoApiKey !== cfg.apiKey),
    vertex: {
      ready: Boolean(cfg.vertexStatus?.ready),
      hasAdcFile: Boolean(cfg.vertexStatus?.hasAdcFile),
      hasUsableCredential: Boolean(cfg.vertexStatus?.hasUsableCredential),
      credentialType: cfg.vertexStatus?.credentialType || "",
      accountHint: cfg.vertexStatus?.accountHint || "",
      projectId: cfg.vertexProject || "",
      location: cfg.vertexLocation || DEFAULT_VERTEX_LOCATION,
      gcloudAvailable: Boolean(cfg.vertexStatus?.gcloudAvailable),
      warning: cfg.vertexStatus?.warning || "",
    },
  };
}

async function sleepWithSignal(ms, signal = null) {
  if (signal?.aborted) {
    const e = new Error("请求已取消");
    e.name = "AbortError";
    throw e;
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(t);
      const e = new Error("请求已取消");
      e.name = "AbortError";
      reject(e);
    };
    const t = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function callGeminiModel(pluginConfigPath, modelId, payload, timeoutMs = 300_000,
  { signal = null, retry = true, config = resolveGeminiConfig(pluginConfigPath) } = {}) {
  const cfg = config;
  if (cfg.baseUrlInvalid || !cfg.baseUrl) {
    throw new Error(
      cfg.baseUrlWarning ||
        "安全拦截：当前配置的 API Base URL 无效（非本机需 HTTPS），已停止发送凭据。请在「API 设置」修正后再试。"
    );
  }

  const targetModel = modelId || cfg.model;
  const useVertex = cfg.effectiveAuthMode === "vertex_adc";
  let url = "";
  let requestPayload = payload;

  if (useVertex) {
    if (!cfg.vertexStatus?.ready) {
      throw new Error(
        cfg.vertexStatus?.warning ||
          "Google OAuth (Vertex AI ADC) 尚未就绪。请在「AI 生成服务」点击「连接 Vertex AI (ADC)」并填写 Google Cloud Project ID。"
      );
    }
    url = buildVertexModelUrl({
      projectId: cfg.vertexProject,
      location: cfg.vertexLocation || DEFAULT_VERTEX_LOCATION,
      model: targetModel,
      method: "generateContent",
      apiVersion: "v1",
      customBaseUrl: cfg.hasCustomBaseUrl ? cfg.baseUrl : "",
    });
    // Vertex AI generateContent strictly requires `role` on every content turn
    if (Array.isArray(payload?.contents)) {
      requestPayload = {
        ...payload,
        contents: payload.contents.map((c) => (c && !c.role ? { role: "user", ...c } : c)),
      };
    }
  } else {
    if (!cfg.apiKey) {
      throw new Error(
        "AI 生成服务未连接。请在顶栏的「生成设置」填入 Gemini API Key 或连接 Vertex AI。登录 Google 账号仅用于验证身份。"
      );
    }
    url = `${cfg.baseUrl}/v1beta/models/${targetModel}:generateContent`;
  }

  const maxAttempts = retry ? 4 : 1;
  let refreshedOn401 = false;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const headers = { "Content-Type": "application/json" };
      if (useVertex) {
        const tok = await getVertexAccessToken({ signal });
        headers.Authorization = `Bearer ${tok.accessToken}`;
        const quotaProj = tok.quotaProjectId || cfg.vertexProject;
        if (quotaProj) headers["x-goog-user-project"] = quotaProj;
      } else {
        headers["x-goog-api-key"] = cfg.apiKey;
      }

      const res = await proxyFetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(requestPayload),
        followRedirects: retry,
        // One-shot image and music calls may return large inline files.
        // Bound a stalled download separately, within the panel's 600s idle limit.
        responseTimeout: retry ? undefined : { idleMs: 90_000, maxMs: Math.min(timeoutMs + 180_000, 540_000) },
        timeoutMs,
        signal,
      });

      const text = res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {}

      if (!res.ok) {
        if (useVertex && res.status === 401 && !refreshedOn401 && attempt < maxAttempts) {
          refreshedOn401 = true;
          clearVertexTokenCache();
          continue;
        }
        if ([429, 500, 502, 503, 504].includes(res.status) && attempt < maxAttempts) {
          const retryAfter = Number(res.headers?.["retry-after"] || "0");
          const waitMs =
            Number.isFinite(retryAfter) && retryAfter > 0
              ? Math.min(30_000, retryAfter * 1000)
              : Math.min(16_000, 1500 * Math.pow(2, attempt - 1));
          await sleepWithSignal(waitMs, signal);
          continue;
        }
        const apiMsg = json?.error?.message || text.slice(0, 400);
        throw new Error(`${useVertex ? "Vertex AI" : "Gemini API"} (${targetModel}) HTTP ${res.status}: ${apiMsg}`);
      }

      if (!json || !Array.isArray(json.candidates) || json.candidates.length === 0) {
        const reason = json?.promptFeedback?.blockReason || "no candidates returned";
        throw new Error(`Gemini (${targetModel}) 未返回有效结果 (${reason})`);
      }

      return json;
    } catch (err) {
      if (signal?.aborted) throw new Error(`Gemini (${targetModel}) 请求已取消。`);
      const code = err?.code || err?.cause?.code;
      const transfer = err?.transfer;
      if (!retry && (transfer?.timeout || ["ECONNRESET", "EPIPE", "UND_ERR_SOCKET", "ETIMEDOUT"].includes(code)
          || /^(aborted|terminated|socket hang up|fetch failed)$/i.test(err?.message))) {
        const phase = transfer?.phase === "body" ? "接收结果时" : "等待响应时";
        const reason = transfer?.timeout === "idle" ? "传输停滞" :
          transfer?.timeout === "max" ? "达到总时限" : transfer?.timeout ? "请求超时" : "连接中断";
        const stats = transfer ? `（${Math.round(transfer.elapsedMs / 1000)} 秒，已接收 ${transfer.receivedBytes} 字节）` : "";
        throw new Error(`Gemini (${targetModel}) ${phase}${reason}${stats}。可能已计费，请先核对用量，未自动重试。`, { cause: err });
      }
      if (err?.name === "AbortError") {
        const hint = retry ? "请重试。" : "服务器可能仍在处理，请先核对用量，避免重复付费。";
        throw new Error(`Gemini (${targetModel}) 请求超时（>${Math.round(timeoutMs / 1000)}s）。${hint}`);
      }
      const msg = String(err?.message || "");
      const isTransientNet =
        attempt < maxAttempts &&
        !/Gemini API|Vertex AI|安全拦截|未返回有效结果/i.test(msg) &&
        (/fetch failed|ECONNRESET|ETIMEDOUT|EPIPE|EAI_AGAIN|socket|network|hang up/i.test(msg) ||
          err?.code === "ECONNRESET" ||
          err?.code === "ETIMEDOUT");
      if (isTransientNet) {
        await sleepWithSignal(Math.min(12_000, 1500 * Math.pow(2, attempt - 1)), signal);
        continue;
      }
      throw err;
    }
  }
}

function formatMissingMediaDetail(extracted) {
  const parts = [];
  if (extracted?.finishReason && extracted.finishReason !== "STOP") {
    parts.push(`finishReason=${extracted.finishReason}`);
  }
  if (extracted?.text) {
    parts.push(`模型说明：${extracted.text.slice(0, 180)}`);
  }
  return parts.length ? `（${parts.join("；")}）` : "";
}

export function extractParts(json) {
  const cand = json.candidates?.[0];
  const parts = cand?.content?.parts || [];
  const texts = [];
  const images = [];
  const svgs = [];
  const audios = [];

  for (const part of parts) {
    if (typeof part.text === "string" && !part.thought) {
      texts.push(part.text);
    }
    const inline = part.inlineData || part.inline_data;
    if (inline && inline.data) {
      const mimeType = inline.mimeType || inline.mime_type || "application/octet-stream";
      const buffer = Buffer.from(inline.data, "base64");
      if (mimeType === "image/svg+xml") {
        svgs.push({ mimeType, buffer, svgText: buffer.toString("utf8") });
      } else if (mimeType.startsWith("image/")) {
        images.push({ mimeType, buffer });
      } else if (mimeType.startsWith("audio/")) {
        audios.push({ mimeType, buffer });
      }
    }
  }

  return {
    finishReason: cand?.finishReason || "STOP",
    usage: json.usageMetadata || null,
    text: texts.join("\n").trim(),
    images,
    svgs,
    audios,
  };
}

/**
 * Inject active Ingredients / Characters reference images (up to 14) cleanly into any NB3 request.
 */
// Keep raw ingredient bytes <= 11 MB so base64 (~14.7 MB) + primary image stays safely under Gemini's 20 MB inline limit
const MAX_INLINE_INGREDIENTS_BYTES = 11 * 1024 * 1024;

function buildIngredientContext(ingredients = []) {
  const valid = (ingredients || [])
    .filter((ing) => ing && ing.path && fs.existsSync(ing.path))
    .slice(0, 14);
  if (valid.length === 0) return { parts: [], note: "" };

  const parts = [];
  const labels = [];
  let totalBytes = 0;
  valid.forEach((ing, idx) => {
    try {
      const st = fs.statSync(ing.path);
      if (st.size <= 0 || totalBytes + st.size > MAX_INLINE_INGREDIENTS_BYTES) return;
      const buf = fs.readFileSync(ing.path);
      totalBytes += buf.length;
      const mime = getMimeByPath(ing.path);
      parts.push({
        inlineData: {
          mimeType: mime,
          data: buf.toString("base64"),
        },
      });
      const role = ing.role || "reference";
      labels.push(`Ref#${idx + 1} (${role}: "${ing.name || path.basename(ing.path)}"${ing.notes ? ` — ${ing.notes}` : ""})`);
    } catch {}
  });
  if (parts.length === 0) return { parts: [], note: "" };

  const note = `Preserve visual consistency with the provided Reference Ingredients: ${labels.join("; ")}.`;
  return { parts, note };
}

function parseLayerNamesFromText(text, count) {
  if (!text) return [];
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const names = [];
  for (const line of lines) {
    const m = line.match(/^(?:[-*•]|\d+[.)、:]|Layer\s*\d+\s*[:：\-]?)\s*(.+)$/i);
    if (m) {
      let label = m[1].replace(/\*\*/g, "").split(/[:：—–-]/)[0].trim();
      if (label.length > 0 && label.length <= 36) {
        names.push(label);
      }
    }
  }
  return names.slice(0, count);
}

/**
 * 1. Image Extract: Decompose flat image (or generate from prompt) into 2-6 pixel-aligned RGBA layers.
 */
export async function runImageExtract(
  pluginConfigPath,
  { imageBuffer, mimeType = "image/png", prompt = "", layerCount = 4, imageSize = "1K", aspectRatio, ingredients = [], signal = null }
) {
  const targetCount = Math.max(2, Math.min(6, Number(layerCount) || 4));
  const ingCtx = buildIngredientContext(ingredients);
  const parts = [...ingCtx.parts];

  if (imageBuffer) {
    parts.push({
      inlineData: { mimeType, data: imageBuffer.toString("base64") },
    });
    const extraHint = prompt?.trim() ? ` Focus specifically on: ${prompt.trim()}.` : "";
    parts.push({
      text: [
        ingCtx.note,
        `Decompose the main input image into ${targetCount} separate, pixel-aligned full-canvas RGBA layers ordered from back to front:`,
        `1) Background plate: clean complete background with all separated foreground subjects removed and seamlessly inpainted.`,
        `2) ${targetCount - 1} distinct foreground element/subject/graphic/text layers, each isolated cleanly on a fully transparent RGBA background at its exact original position and scale.`,
        extraHint,
        `Output each layer as a separate full-canvas PNG image part in back-to-front order (Background first, then foreground layers). Also list a short 2-4 word name for each layer in plain numbered text.`,
      ]
        .filter(Boolean)
        .join(" "),
    });
  } else {
    if (!prompt?.trim()) throw new Error("请提供图片或描述文字以执行图层拆解。");
    parts.push({
      text: [
        ingCtx.note,
        `Create a visually striking scene for: ${prompt.trim()}.`,
        `Decompose the scene into ${targetCount} separate, pixel-aligned full-canvas RGBA PNG layers ordered from back to front:`,
        `1) Complete clean Background plate with occluded regions cleanly filled in.`,
        `2) ${targetCount - 1} isolated foreground objects/elements/typography layers on fully transparent RGBA backgrounds at exact pixel-aligned positions.`,
        `Output each layer as a separate image part and list a short numbered name for each layer in text.`,
      ]
        .filter(Boolean)
        .join(" "),
    });
  }

  const imageConfig = {
    background: "TRANSPARENT",
    imageSize: imageSize === "2K" ? "2K" : "1K",
  };
  if (aspectRatio && aspectRatio !== "auto") imageConfig.aspectRatio = aspectRatio;

  const json = await callGeminiModel(
    pluginConfigPath,
    null,
    {
      contents: [{ parts }],
      generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig },
    },
    240_000,
    { signal }
  );

  const extracted = extractParts(json);
  if (extracted.images.length === 0) {
    throw new Error(`模型未返回任何图层图像${formatMissingMediaDetail(extracted)}，请尝试补充拆解提示词或更换图片。`);
  }

  const textNames = parseLayerNamesFromText(extracted.text, extracted.images.length);
  const analyzed = extracted.images.map((img, idx) => {
    const info = inspectPngBuffer(img.buffer) || {
      width: 1024,
      height: 1024,
      hasAlpha: true,
      transparentRatio: idx === 0 ? 0 : 0.7,
      contentBox: { x: 0, y: 0, w: 1024, h: 1024 },
      isMostlyOpaque: idx === 0,
    };
    return { idx, mimeType: img.mimeType, buffer: img.buffer, info };
  });

  let bgIdx = analyzed.findIndex((item) => item.info.isMostlyOpaque);
  if (bgIdx === -1) bgIdx = 0;
  if (bgIdx > 0) {
    const [bgItem] = analyzed.splice(bgIdx, 1);
    analyzed.unshift(bgItem);
  }

  const layers = analyzed.map((item, idx) => {
    const isBackground = idx === 0;
    const defaultName = isBackground ? "Background" : `Layer ${idx}`;
    const hintedName = textNames[item.idx];
    const name =
      isBackground && (!hintedName || /layer\s*1/i.test(hintedName))
        ? "Background"
        : hintedName || defaultName;
    return {
      index: idx,
      name,
      isBackground,
      mimeType: item.mimeType,
      buffer: item.buffer,
      width: item.info.width,
      height: item.info.height,
      transparentRatio: item.info.transparentRatio,
      contentBox: isBackground
        ? { x: 0, y: 0, w: item.info.width, h: item.info.height }
        : item.info.contentBox,
    };
  });

  return { layers, textNote: extracted.text, usage: extracted.usage };
}

/**
 * 2. SVG Layering: Generate editable layered SVG from text or existing image (+ optional Ingredients).
 */
export async function runSvgLayering(
  pluginConfigPath,
  { prompt = "", imageBuffer = null, mimeType = "image/png", aspectRatio = "16:9", imageSize = "2K", ingredients = [], signal = null }
) {
  const ingCtx = buildIngredientContext(ingredients);
  const parts = [...ingCtx.parts];

  if (imageBuffer) {
    parts.push({ inlineData: { mimeType, data: imageBuffer.toString("base64") } });
    parts.push({
      text: [
        ingCtx.note,
        prompt?.trim() ||
          "Convert this image into a clean, editable layered SVG with separate semantic <g> layers for the background, visual graphics/objects, and live editable <text> typography.",
      ]
        .filter(Boolean)
        .join(" "),
    });
  } else {
    if (!prompt?.trim()) throw new Error("请输入生成提示词或选择一张本地图片。");
    parts.push({ text: [ingCtx.note, prompt.trim()].filter(Boolean).join(" ") });
  }

  const imageConfig = {
    task: "SVG_LAYERING",
    imageSize: imageSize === "1K" ? "1K" : "2K",
  };
  if (aspectRatio && aspectRatio !== "auto") imageConfig.aspectRatio = aspectRatio;

  const json = await callGeminiModel(
    pluginConfigPath,
    null,
    {
      contents: [{ parts }],
      generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig },
    },
    320_000,
    { signal }
  );

  const extracted = extractParts(json);
  const svgPart = extracted.svgs[0];
  const previewPart = extracted.images[0] || null;
  if (!svgPart) {
    throw new Error(`模型未返回 image/svg+xml 数据${formatMissingMediaDetail(extracted)}，请简化提示词后重试。`);
  }

  return {
    svgText: svgPart.svgText,
    svgBuffer: svgPart.buffer,
    previewBuffer: previewPart?.buffer || null,
    previewMime: previewPart?.mimeType || "image/png",
    textNote: extracted.text,
    usage: extracted.usage,
  };
}

/**
 * 3. Single-Layer / Image AI Edit: prompt_edit, upscale (2K/4K), cutout, inpaint, outpaint.
 */
export async function runLayerEdit(
  pluginConfigPath,
  {
    operation = "prompt_edit",
    layerBuffer,
    mimeType = "image/png",
    prompt = "",
    isBackground = false,
    maskBuffer = null,
    targetSize = "2K",
    aspectRatio = "auto",
    direction = "all",
    ingredients = [],
    signal = null,
  }
) {
  if (!layerBuffer) throw new Error("缺少图层图像数据。");

  // Verified live: UPSCALE MUST omit `background` and natively preserves RGBA alpha (supports 2K / 4K / 8K)!
  if (operation === "upscale") {
    const safeSize = targetSize === "8K" ? "8K" : targetSize === "4K" ? "4K" : "2K";
    const json = await callGeminiModel(
      pluginConfigPath,
      null,
      {
        contents: [{ parts: [{ inlineData: { mimeType, data: layerBuffer.toString("base64") } }] }],
        generationConfig: {
          responseModalities: ["IMAGE"],
          imageConfig: { task: "UPSCALE", imageSize: safeSize },
        },
      },
      180_000,
      { signal }
    );
    const extracted = extractParts(json);
    const out = extracted.images[0];
    if (!out) throw new Error(`单层超分未返回图像结果${formatMissingMediaDetail(extracted)}。`);
    const info = inspectPngBuffer(out.buffer);
    return {
      buffer: out.buffer,
      mimeType: out.mimeType,
      width: info?.width || null,
      height: info?.height || null,
      contentBox: isBackground
        ? info
          ? { x: 0, y: 0, w: info.width, h: info.height }
          : null
        : info?.contentBox || null,
      usage: extracted.usage,
    };
  }

  const ingCtx = buildIngredientContext(ingredients);
  const parts = [
    ...ingCtx.parts,
    { inlineData: { mimeType, data: layerBuffer.toString("base64") } },
  ];
  if (maskBuffer) {
    parts.push({ inlineData: { mimeType: "image/png", data: maskBuffer.toString("base64") } });
  }

  let instruction = prompt?.trim() || "";
  if (operation === "cutout") {
    instruction = instruction
      ? `Isolate only "${instruction}" cleanly onto a 100% transparent RGBA background, preserving exact position and scale.`
      : "Cleanly isolate the main foreground subject onto a 100% transparent RGBA background, removing all surrounding background artifacts while preserving exact position and scale.";
  } else if (operation === "outpaint") {
    const dirNote =
      direction && direction !== "all"
        ? `Extend the canvas primarily outward toward the ${direction} side.`
        : "Expand the scene naturally outward beyond all borders to fill the new frame.";
    instruction = `Outpaint / extend this image seamlessly: keep the original composition, subject, lighting, and details completely faithful in the core region while organically extending the surrounding environment. ${dirNote} ${instruction}`.trim();
  } else if (operation === "inpaint" && maskBuffer) {
    instruction = `Edit ONLY the white masked region indicated by the mask image according to this instruction: ${
      instruction || "cleanly remove and fill seamlessly"
    }. Preserve everything outside the mask verbatim.${
      isBackground ? "" : " Keep the transparent background outside the subject intact."
    }`;
  } else {
    instruction = isBackground
      ? `Edit this background plate while maintaining exact canvas framing and perspective: ${instruction}`
      : `Edit this isolated foreground layer while keeping its exact canvas alignment and a 100% transparent RGBA background around the subject: ${instruction}`;
  }

  parts.push({ text: [ingCtx.note, instruction].filter(Boolean).join(" ") });

  const imageConfig = {
    imageSize: targetSize === "2K" ? "2K" : "1K",
    background:
      operation === "outpaint"
        ? "AUTO"
        : isBackground && operation !== "cutout"
        ? "AUTO"
        : "TRANSPARENT",
  };
  if (aspectRatio && aspectRatio !== "auto") {
    imageConfig.aspectRatio = aspectRatio;
  }

  const json = await callGeminiModel(
    pluginConfigPath,
    null,
    {
      contents: [{ parts }],
      generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig },
    },
    180_000,
    { signal }
  );

  const extracted = extractParts(json);
  const out = extracted.images[0];
  if (!out) throw new Error(`${operation} 未返回图像结果${formatMissingMediaDetail(extracted)}。`);
  const info = inspectPngBuffer(out.buffer);
  return {
    buffer: out.buffer,
    mimeType: out.mimeType,
    width: info?.width || null,
    height: info?.height || null,
    contentBox:
      operation === "outpaint" || (isBackground && operation !== "cutout")
        ? info
          ? { x: 0, y: 0, w: info.width, h: info.height }
          : null
        : info?.contentBox || null,
    textNote: extracted.text,
    usage: extracted.usage,
  };
}

/**
 * 4. Polish Composite: Relight & harmonize composited layers/collage/SVG.
 */
export async function runPolishComposite(
  pluginConfigPath,
  { compositeBuffer, mimeType = "image/png", prompt = "", imageSize = "2K", ingredients = [], signal = null }
) {
  const ingCtx = buildIngredientContext(ingredients);
  const extra = prompt?.trim() ? ` Additional artistic note: ${prompt.trim()}.` : "";
  const parts = [
    ...ingCtx.parts,
    { inlineData: { mimeType, data: compositeBuffer.toString("base64") } },
    {
      text: [
        ingCtx.note,
        "Polish and harmonize this composited image: strictly preserve the exact layout, every object's position, scale, rotation, identity, and all typography verbatim. Only unify ambient lighting, natural cast/contact shadows, subtle color reflections, and edge blending so every layer looks photographed or rendered together in one cohesive scene." +
          extra,
      ]
        .filter(Boolean)
        .join(" "),
    },
  ];

  const json = await callGeminiModel(
    pluginConfigPath,
    null,
    {
      contents: [{ parts }],
      generationConfig: {
        responseModalities: ["IMAGE"],
        imageConfig: { imageSize: imageSize === "1K" ? "1K" : "2K" },
      },
    },
    180_000,
    { signal }
  );

  const extracted = extractParts(json);
  const out = extracted.images[0];
  if (!out) throw new Error(`Polish 光影融合未返回图像结果${formatMissingMediaDetail(extracted)}。`);
  const info = inspectPngBuffer(out.buffer);
  return {
    buffer: out.buffer,
    mimeType: out.mimeType,
    width: info?.width || null,
    height: info?.height || null,
    usage: extracted.usage,
  };
}

/**
 * 5. Sticker Maker: Generate native transparent RGBA die-cut sticker(s) or sheet.
 */
export async function runStickerSheet(
  pluginConfigPath,
  {
    prompt = "",
    imageBuffer = null,
    mimeType = "image/png",
    count = 4,
    style = "diecut-white",
    imageSize = "2K",
    ingredients = [],
    signal = null,
  }
) {
  const ingCtx = buildIngredientContext(ingredients);
  const parts = [...ingCtx.parts];
  if (imageBuffer) {
    parts.push({ inlineData: { mimeType, data: imageBuffer.toString("base64") } });
  }

  const styleMap = {
    "diecut-white": "crisp thick white die-cut vinyl sticker border, subtle glossy sheen, clean vector-illustration clarity",
    holographic: "iridescent holographic foil sticker with crisp white die-cut border and prismatic highlights",
    handdrawn: "warm hand-drawn ink & gouache sticker aesthetic with clean paper cut-out white border",
    "3d-vinyl": "chunky cute 3D matte vinyl toy sticker render with crisp clean edges",
    "clean-rgba": "clean isolated transparent graphic sticker with NO white border, crisp anti-aliased RGBA edges",
  };
  const styleDesc = styleMap[style] || styleMap["diecut-white"];
  const n = Math.max(1, Math.min(9, Number(count) || 4));
  const gridHint =
    n === 1
      ? "Generate ONE centered hero sticker filling ~75% of the frame."
      : `Generate a cleanly spaced grid of ${n} completely separate, non-touching stickers with generous transparent empty gaps between every sticker so each sticker can be cleanly sliced into its own PNG.`;

  parts.push({
    text: [
      ingCtx.note,
      `Create transparent RGBA stickers on a 100% empty fully transparent background (NO background rectangle, NO checkerboard, NO drop shadow cast onto a backdrop).`,
      gridHint,
      `Style: ${styleDesc}.`,
      prompt?.trim()
        ? `Subject / theme: ${prompt.trim()}.`
        : "Turn the input subject into expressive, varied sticker poses and props.",
    ]
      .filter(Boolean)
      .join(" "),
  });

  const json = await callGeminiModel(
    pluginConfigPath,
    null,
    {
      contents: [{ parts }],
      generationConfig: {
        responseModalities: ["IMAGE"],
        imageConfig: {
          background: "TRANSPARENT",
          aspectRatio: "1:1",
          imageSize: imageSize === "1K" ? "1K" : "2K",
        },
      },
    },
    180_000,
    { signal }
  );

  const extracted = extractParts(json);
  const out = extracted.images[0];
  if (!out) throw new Error(`贴纸生成未返回图像结果${formatMissingMediaDetail(extracted)}。`);
  const info = inspectPngBuffer(out.buffer);
  return {
    buffer: out.buffer,
    mimeType: out.mimeType,
    width: info?.width || 1024,
    height: info?.height || 1024,
    usage: extracted.usage,
  };
}

/**
 * 6. Form Fill: Sculpted material / object typography (like Flow's iconic red tomato "TOMATO").
 */
export async function runFormFill(
  pluginConfigPath,
  {
    text = "CRAFT",
    material = "glossy ripe red heirloom tomatoes with green stems",
    backgroundMode = "studio-dark",
    aspectRatio = "16:9",
    imageSize = "2K",
    extraPrompt = "",
    ingredients = [],
    signal = null,
  }
) {
  const ingCtx = buildIngredientContext(ingredients);
  const parts = [...ingCtx.parts];

  const bgPrompt =
    backgroundMode === "transparent"
      ? "Place the sculpted lettering on a 100% transparent RGBA background with zero backdrop."
      : backgroundMode === "cream-paper"
      ? "Studio macro tabletop shot on warm cream archival art paper with soft natural directional window shadows."
      : "High-fashion dark obsidian studio backdrop (#120809) with dramatic rim lighting and crisp specular reflections.";

  parts.push({
    text: [
      ingCtx.note,
      `Typography Form Fill sculpture: spell the EXACT text "${text.trim()}" in bold, unmistakable, legible letterforms physically constructed and sculpted entirely out of: ${material.trim()}.`,
      `Every letter must read clearly at a glance while showing tactile hyper-realistic material texture, subsurface detail, and cohesive sculptural silhouette.`,
      bgPrompt,
      extraPrompt?.trim() || "",
    ]
      .filter(Boolean)
      .join(" "),
  });

  const imageConfig = {
    aspectRatio: aspectRatio && aspectRatio !== "auto" ? aspectRatio : "16:9",
    imageSize: imageSize === "1K" ? "1K" : "2K",
    background: backgroundMode === "transparent" ? "TRANSPARENT" : "AUTO",
  };

  const json = await callGeminiModel(
    pluginConfigPath,
    null,
    {
      contents: [{ parts }],
      generationConfig: { responseModalities: ["IMAGE"], imageConfig },
    },
    180_000,
    { signal }
  );

  const extracted = extractParts(json);
  const out = extracted.images[0];
  if (!out) throw new Error(`Form Fill 材质塑字未返回图像结果${formatMissingMediaDetail(extracted)}。`);
  const info = inspectPngBuffer(out.buffer);
  return {
    buffer: out.buffer,
    mimeType: out.mimeType,
    width: info?.width || 1376,
    height: info?.height || 768,
    usage: extracted.usage,
  };
}

/**
 * 7. Image Brush: Multi-color sketch/doodle-guided creation or editing on a base image / blank canvas.
 */
export async function runImageBrush(
  pluginConfigPath,
  {
    baseBuffer = null,
    baseMime = "image/png",
    sketchBuffer,
    prompt = "",
    strength = "balanced",
    aspectRatio = "16:9",
    imageSize = "2K",
    ingredients = [],
    signal = null,
  }
) {
  if (!sketchBuffer && !baseBuffer) throw new Error("缺少画笔涂鸦图或底图。");
  const ingCtx = buildIngredientContext(ingredients);
  const parts = [...ingCtx.parts];

  if (baseBuffer) {
    parts.push({ inlineData: { mimeType: baseMime, data: baseBuffer.toString("base64") } });
  }
  if (sketchBuffer) {
    parts.push({ inlineData: { mimeType: "image/png", data: sketchBuffer.toString("base64") } });
  }

  const strengthHint =
    strength === "faithful"
      ? "Follow the painted brush positions, shapes, and color blocks very strictly."
      : strength === "creative"
      ? "Use the brush strokes as loose compositional inspiration and elevate into rich cinematic artwork."
      : "Follow the painted brush placement and colors faithfully while rendering realistic materials, depth, and lighting.";

  parts.push({
    text: [
      ingCtx.note,
      baseBuffer
        ? "Image Brush edit: the first image is the original scene and the second image shows colored hand-drawn brush strokes indicating where to paint or add/modify elements. Seamlessly render the painted areas into the scene while keeping un-brushed regions faithful."
        : "Sketch-to-Image creation: transform this colored brush composition sketch into a finished high-craft visual artwork.",
      strengthHint,
      prompt?.trim() ? `Creative direction: ${prompt.trim()}.` : "",
    ]
      .filter(Boolean)
      .join(" "),
  });

  const imageConfig = {
    imageSize: imageSize === "1K" ? "1K" : "2K",
    ...(aspectRatio && aspectRatio !== "auto" && !baseBuffer ? { aspectRatio } : {}),
  };

  const json = await callGeminiModel(
    pluginConfigPath,
    null,
    {
      contents: [{ parts }],
      generationConfig: { responseModalities: ["IMAGE"], imageConfig },
    },
    180_000,
    { signal }
  );

  const extracted = extractParts(json);
  const out = extracted.images[0];
  if (!out) throw new Error(`Image Brush 生成未返回图像结果${formatMissingMediaDetail(extracted)}。`);
  const info = inspectPngBuffer(out.buffer);
  return {
    buffer: out.buffer,
    mimeType: out.mimeType,
    width: info?.width || 1376,
    height: info?.height || 768,
    usage: extracted.usage,
  };
}

/**
 * 8A. Blueprint Editor — Extract 2D interactive floorplan JSON from a room/space photo.
 */
export async function runBlueprintAnalyze(pluginConfigPath, { imageBuffer, mimeType = "image/jpeg", signal = null }) {
  const json = await callGeminiModel(
    pluginConfigPath,
    VISION_MODEL,
    {
      contents: [
        {
          parts: [
            { inlineData: { mimeType, data: imageBuffer.toString("base64") } },
            {
              text: `Analyze this interior or architectural photograph and estimate a clean 2D top-down floorplan layout for interactive furniture editing.
Return STRICT JSON ONLY with this exact schema:
{
  "roomName": "short room name",
  "widthMeters": 5.2,
  "depthMeters": 4.4,
  "cameraWall": "bottom",
  "items": [
    {
      "id": "item_1",
      "name": "Armchair",
      "category": "seating|table|lighting|bed|storage|decor|plant|rug",
      "xPct": 58,
      "yPct": 52,
      "wPct": 22,
      "hPct": 20,
      "rotation": 0,
      "color": "#e04634"
    }
  ]
}
Include 3 to 10 key movable furniture/decor items visible in the room. Coordinates xPct/yPct represent top-left percentage (5..90) inside the 2D top-down room rectangle where bottom edge is closest to the camera and top edge is the far wall.`,
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: "application/json",
      },
    },
    60_000,
    { signal }
  );

  const extracted = extractParts(json);
  const raw = extracted.text.replace(/^```json\s*/i, "").replace(/```\s*$/, "").trim();
  const plan = JSON.parse(raw);
  if (!Array.isArray(plan.items)) plan.items = [];
  plan.items = plan.items.map((it, idx) => ({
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
  return plan;
}

/**
 * 8B. Blueprint Editor — Re-render the 3D room matching user's edited 2D floorplan!
 */
export async function runBlueprintRender(
  pluginConfigPath,
  {
    originalBuffer,
    originalMime = "image/jpeg",
    floorplanPngBuffer,
    planDiffSummary = "",
    prompt = "",
    imageSize = "2K",
    ingredients = [],
    signal = null,
  }
) {
  const ingCtx = buildIngredientContext(ingredients);
  const parts = [
    ...ingCtx.parts,
    { inlineData: { mimeType: originalMime, data: originalBuffer.toString("base64") } },
    { inlineData: { mimeType: "image/png", data: floorplanPngBuffer.toString("base64") } },
    {
      text: [
        ingCtx.note,
        "Architectural Blueprint Space Redesign: Image 1 is the original room photograph (keep its architecture, walls, windows, flooring material, camera angle, and mood consistent unless explicitly changed). Image 2 is the updated 2D top-down architectural floorplan showing the NEW positions, sizes, and orientations of furniture (bottom edge = camera side, top edge = far wall).",
        planDiffSummary ? `Exact furniture layout changes from the 2D floorplan: ${planDiffSummary}.` : "",
        prompt?.trim() ? `Style / lighting instructions: ${prompt.trim()}.` : "",
        "Re-render the photorealistic room strictly matching the updated 2D floorplan layout with accurate perspective, natural window lighting, reflections, and contact shadows.",
      ]
        .filter(Boolean)
        .join(" "),
    },
  ];

  const json = await callGeminiModel(
    pluginConfigPath,
    null,
    {
      contents: [{ parts }],
      generationConfig: {
        responseModalities: ["IMAGE"],
        imageConfig: { imageSize: imageSize === "1K" ? "1K" : "2K" },
      },
    },
    200_000,
    { signal }
  );

  const extracted = extractParts(json);
  const out = extracted.images[0];
  if (!out) throw new Error(`Blueprint 空间重绘未返回图像结果${formatMissingMediaDetail(extracted)}。`);
  const info = inspectPngBuffer(out.buffer);
  return {
    buffer: out.buffer,
    mimeType: out.mimeType,
    width: info?.width || 1376,
    height: info?.height || 768,
    usage: extracted.usage,
  };
}
