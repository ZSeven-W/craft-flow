import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { proxyFetch } from "./http.mjs";
import { acquirePackLock, computeRawDirFingerprint, USER_WORKFLOWS_DIR } from "./workflows.mjs";

const BASE = "https://raw.githubusercontent.com/ZSeven-W/craft-flow-community/main/";
export const COMMUNITY_REGISTRY_URL = BASE + "registry.json";
const CACHE = "community-registry-v1.json";
const MAX_REGISTRY = 1024 * 1024;
const MAX_FLOW = 48_000;
const VERSION = /^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/;
const HASH = /^[0-9a-f]{64}$/;
const METADATA = ["name", "zhName", "author", "description", "category", "version",
  "runtime", "noApiKey", "community", "enDescription", "authorUrl", "badge"];
const FLOW_FIELDS = ["id", ...METADATA, "schemaVersion", "inputs", "projectScope", "steps", "nextModule"];
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

function check(ok, message = "社区目录无效，请稍后重新同步。") {
  if (!ok) throw new Error(message);
}

function compare(a, b) {
  const [x, y, z] = a.split(".").map(Number);
  const [u, v, w] = b.split(".").map(Number);
  return x - u || y - v || z - w;
}

function parse(bytes) {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes), (key, value) => {
    check(!["__proto__", "prototype", "constructor"].includes(key));
    return value;
  });
}

// Re-validate even cached entries. Never pass a registry-supplied directory,
// URL, privileges, or execution parameters directly into the generic installer.
function cards(registry) {
  check(registry?.schemaVersion === 1 && Array.isArray(registry.packs) && registry.packs.length > 0 && registry.packs.length <= 500);
  const seen = new Set();
  return registry.packs.map(row => {
    const id = row?.id;
    check(typeof id === "string" && id.length <= 49 && /^community-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) && !seen.has(id));
    seen.add(id);
    const sourceUrl = BASE + "packs/" + id + "/flow.json";
    check(row.sourceUrl === sourceUrl && typeof row.sha256 === "string" && HASH.test(row.sha256));
    check(row.runtime === "declarative" && row.noApiKey === true && row.community === true);
    check(typeof row.version === "string" && VERSION.test(row.version));
    for (const key of ["name", "zhName", "author", "description", "category"]) {
      check(typeof row[key] === "string" && row[key].trim());
    }
    if (row.authorUrl !== undefined) check(typeof row.authorUrl === "string" &&
      /^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/?$/.test(row.authorUrl));
    const item = { id, sourceUrl, sha256: row.sha256, origin: "community" };
    for (const key of METADATA) {
      if (row[key] === undefined) continue;
      if (key !== "community" && key !== "noApiKey") {
        check(typeof row[key] === "string" && row[key].length <= 2048 && !/[\u0000-\u001f<>]/.test(row[key]));
      }
      item[key] = row[key];
    }
    return item;
  });
}

async function getBytes(url, maxBytes, { communityRequest = proxyFetch, signal }) {
  const response = await communityRequest(url, {
    timeoutMs: 15_000, maxBytes, httpsOnly: true, followRedirects: false,
    allowedHostPattern: /^raw\.githubusercontent\.com$/i, signal,
  });
  signal?.throwIfAborted();
  check(response.status === 200 && Buffer.isBuffer(response.buffer) && response.buffer.length <= maxBytes,
    "无法下载社区工作流，请稍后重新同步。");
  return response.buffer;
}

function readCache(file) {
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!st) return null;
  check(st.isFile() && st.nlink === 1 && st.size <= MAX_REGISTRY);
  return { packs: cards(parse(fs.readFileSync(file))), updatedAt: st.mtime.toISOString() };
}

function persist(dataDir, file, bytes, next) {
  const unlock = acquirePackLock(dataDir, "community-catalog");
  const tmp = file + "." + crypto.randomUUID();
  try {
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    check(!st || (st.isFile() && st.nlink === 1));
    // A damaged cache may be repaired by a fresh, validated response.
    let prior;
    try { prior = readCache(file); } catch {}
    const byId = new Map(prior?.packs.map(p => [p.id, p]));
    for (const item of next) {
      const previous = byId.get(item.id);
      if (!previous) continue;
      const order = compare(item.version, previous.version);
      check(order > 0 || (order === 0 && previous.sha256 === item.sha256 &&
        METADATA.every(key => previous[key] === item[key])));
    }
    fs.writeFileSync(tmp, bytes, { flag: "wx", mode: 0o600 });
    check(unlock.isStillHeld());
    fs.renameSync(tmp, file);
  } finally {
    try { fs.rmSync(tmp, { force: true }); } finally { unlock(); }
  }
}

// Only an explicit refresh goes online. Every other caller, including bootstrap,
// can use the last complete snapshot without waiting for a network connection.
export async function communityCatalog(dataDir, options) {
  const file = path.join(dataDir, CACHE);
  if (options.community === "off") return { packs: [], status: { state: "empty" } };
  let error;
  if (options.community === "refresh") {
    try {
      const bytes = await getBytes(COMMUNITY_REGISTRY_URL, MAX_REGISTRY, options);
      const next = cards(parse(bytes));
      persist(dataDir, file, bytes, next);
      return { packs: next, status: { state: "fresh", updatedAt: fs.statSync(file).mtime.toISOString() } };
    } catch {
      options.signal?.throwIfAborted();
      error = "社区同步失败，请稍后重试。";
    }
  }
  let cached;
  try { cached = readCache(file); } catch { error = "社区缓存不可用，请重新同步。"; }
  return {
    packs: cached?.packs || [],
    status: {
      state: error ? "error" : cached ? "cached" : "empty",
      ...(cached && { updatedAt: cached.updatedAt }), ...(error && { error }),
    },
  };
}

export function selectedCommunityItem(dataDir, workflowId, digest) {
  const item = readCache(path.join(dataDir, CACHE))?.packs.find(p => p.id === workflowId);
  check(item && item.sha256 === digest, "该工作流已变更或社区缓存已失效，请重新同步后再选择。");
  return item;
}

// Keep the first public profiles narrow even when a registry is compromised.
// In particular no embedded local path, extra file, script or cloud action may
// arrive via a community download. Custom sources follow their original rules.
function validateLocalSteps(flow) {
  const ensure = ok => check(ok, "社区工作流只允许单文件、本地处理的声明式步骤。");
  const keys = (obj, fields) => ensure(obj && typeof obj === "object" && !Array.isArray(obj) &&
    Object.keys(obj).every(k => fields.includes(k)));
  keys(flow, FLOW_FIELDS);
  ensure(Array.isArray(flow.inputs) && flow.inputs.length <= 16 &&
    Array.isArray(flow.steps) && flow.steps.length === 1);
  const safeId = id => typeof id === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(id) &&
    !(id in Object.prototype) && id !== "prototype";
  const safeLabel = label => typeof label === "string" && label.length <= 90 &&
    !/[{}<>\u0000-\u001f]/.test(label);
  const inputs = new Map();
  for (const input of flow.inputs) {
    const common = ["id", "label", "enLabel", "type", "required"];
    keys(input, input?.type === "image" ? common : [...common, "min", "max", "default", "step"]);
    ensure(safeId(input.id) && !inputs.has(input.id) && safeLabel(input.label) && safeLabel(input.enLabel));
    if (input.type === "image") ensure(input.required === true);
    else ensure(input.type === "number" && [input.min, input.max, input.default, input.step].every(Number.isFinite) &&
      input.min >= 0 && input.min <= input.default && input.default <= input.max && input.max <= 10 &&
      input.step >= 0.01 && input.step <= 10);
    inputs.set(input.id, input);
  }
  const used = new Set();
  function ref(value, type) {
    const id = typeof value === "string" && value.match(/^\{\{inputs\.([A-Za-z][A-Za-z0-9_-]*)\}\}$/)?.[1];
    const input = inputs.get(id);
    ensure(input?.type === type);
    used.add(id);
    return input;
  }
  function number(value, min, max) {
    if (Number.isFinite(value)) return ensure(value >= min && value <= max);
    const input = ref(value, "number");
    ensure(input.min >= min && input.max <= max);
  }
  const step = flow.steps[0];
  keys(step, ["id", "action", "args"]);
  ensure(safeId(step.id) && !inputs.has(step.id));
  const a = step.args;
  if (step.action === "timeline.render") {
    ensure(flow.projectScope === "new" && flow.nextModule === "timeline");
    keys(a, ["width", "height", "transitionSec", "clips"]);
    ensure([a.width, a.height].every(n => Number.isInteger(n) && !(n % 2) && n >= 160 && n <= 1920));
    number(a.transitionSec, 0, 0.8);
    ensure(Array.isArray(a.clips) && a.clips.length > 0 && a.clips.length <= 10);
    const seen = new Set();
    for (const clip of a.clips) {
      keys(clip, ["id", "label", "path", "motion", "durationSec"]);
      ensure(safeId(clip.id) && !seen.has(clip.id) && safeLabel(clip.label));
      seen.add(clip.id);
      ensure(["zoom-in", "zoom-out", "pan-left", "pan-right"].includes(clip.motion));
      ref(clip.path, "image");
      number(clip.durationSec, 1, 10);
    }
  } else {
    ensure(step.action === "compositor.parallax" && flow.projectScope === "active" && flow.nextModule === "parallax");
    keys(a, ["motion", "durationSec", "fps", "intensity"]);
    ensure(["orbit", "dolly-in", "pan-horizontal", "float-breathe", "dramatic-reveal"].includes(a.motion) &&
      [30, 60].includes(a.fps));
    number(a.durationSec, 1, 10);
    number(a.intensity, 0, 2);
  }
  return used.size === inputs.size;
}

// Apply the stricter public submission rules without limiting private sharing.
// A preview is advisory. The community repository validates the final bytes.
export function canSubmitRecipe(flow) {
  try {
    if (flow?.community !== true || flow.noApiKey !== true || flow.runtime !== "declarative" ||
        !/^community-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(flow.id) || flow.id.length > 49 ||
        !["film", "social", "publishing", "effects", "ecommerce"].includes(flow.category) ||
        !validateLocalSteps(flow) || Buffer.byteLength(JSON.stringify(flow, null, 2) + "\n") > MAX_FLOW) return false;
    const publicLabel = (s, limit) => typeof s === "string" && s.length > 0 && s.length <= limit && s.trim() === s &&
      !/[{}`<>\u0000-\u001f\u007f-\u009f]|[\w-]{32,}/u.test(s.normalize("NFKC"));
    return publicLabel(flow.badge, 6) && publicLabel(flow.description, 300) && publicLabel(flow.enDescription, 300) &&
      flow.inputs.every(i => publicLabel(i.label, 90) && publicLabel(i.enLabel, 90)) &&
      (flow.steps[0].args.clips || []).every(c => publicLabel(c.label, 90));
  } catch {
    return false;
  }
}

export async function fetchCommunityPack(dataDir, workflowId, options) {
  const item = selectedCommunityItem(dataDir, workflowId, options.communitySha256);
  const bytes = await getBytes(item.sourceUrl, MAX_FLOW, options);
  check(sha256(bytes) === item.sha256, "社区工作流内容已变更，请同步目录后再试。");
  const manifest = parse(bytes);
  check(manifest?.schemaVersion === 1 && manifest.id === item.id &&
    METADATA.every(key => item[key] === manifest[key]), "社区工作流信息与目录不一致。");
  validateLocalSteps(manifest);
  // A concurrent refresh may have changed this card during the download.
  const current = selectedCommunityItem(dataDir, item.id, item.sha256);
  check(METADATA.every(key => current[key] === item[key]), "社区工作流信息已变更，请重新选择。");
  return { item, bytes, manifest };
}

// Source ownership is stored in workflows-state.json, never in the untrusted
// workflow itself. A pre-upgrade writer can drop this receipt: fail closed.
export function communityInstallState(item, discovered, inst) {
  const target = path.join(USER_WORKFLOWS_DIR, item.id);
  const conflict = { installedVersion: inst?.version || null, updateAvailable: false, localConflict: true };
  try {
    if (discovered.conflicts.some(entry => entry.id === item.id)) return conflict;
    const st = fs.lstatSync(target, { throwIfNoEntry: false });
    if (!st && !inst) return { ...conflict, localConflict: false };
    const receipt = discovered.state.communityInstalls?.[item.id];
    if (!st?.isDirectory() || inst?.source !== "user" || !inst.valid || inst.dir !== target ||
        inst.runtime !== "declarative" || receipt?.sourceUrl !== item.sourceUrl ||
        receipt.version !== inst.version || !VERSION.test(inst.version) ||
        fs.readdirSync(target).length !== 1) return conflict;
    const file = path.join(target, "flow.json");
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_FLOW ||
        sha256(fs.readFileSync(file)) !== receipt.sha256 ||
        computeRawDirFingerprint(target) !== receipt.fingerprint) return conflict;
    const order = compare(item.version, inst.version);
    if (order < 0 || (order === 0 && item.sha256 !== receipt.sha256)) return conflict;
    return { ...conflict, localConflict: false, updateAvailable: order > 0 };
  } catch { return conflict; }
}
