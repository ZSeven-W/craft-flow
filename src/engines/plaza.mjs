import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { proxyFetch } from "./http.mjs";
import {
  communityCatalog, communityInstallState, fetchCommunityPack, selectedCommunityItem,
} from "./community-catalog.mjs";
import {
  acquirePackLock,
  computePackTreeDigest,
  computeRawDirFingerprint,
  discoverFlowPacks,
  getBuiltinWorkflowIds,
  getBuiltinWorkflowsDir,
  isTrustedScriptEntry,
  loadWorkflowState,
  MAX_AUDIT_PREVIEW_BYTES,
  mutateWorkflowState,
  saveWorkflowState,
  USER_WORKFLOWS_DIR,
  validateStepList,
} from "./workflows.mjs";

const MAX_REMOTE_PACK_FILES = 20;
const MAX_IMPORT_BYTES = 8 * 1024 * 1024;

function sliceUtf8BufferByBytes(buf, maxBytes) {
  if (buf.length <= maxBytes) return buf.toString("utf8");
  let end = maxBytes;
  // Back up past any UTF-8 continuation bytes (10xxxxxx) so we slice cleanly on a character boundary
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end--;
  return buf.subarray(0, end).toString("utf8");
}

function expandHome(p) {
  if (!p || typeof p !== "string") return "";
  const trimmed = p.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/")) return path.join(os.homedir(), trimmed.slice(2));
  return trimmed;
}

export function getPlazaDir() {
  const baseDir =
    typeof __dirname !== "undefined" ? __dirname : path.resolve(process.cwd(), "dist");
  const candidates = [
    path.join(baseDir, "plaza"),
    path.join(baseDir, "..", "dist", "plaza"),
    path.join(baseDir, "..", "src", "plaza"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, "registry.json"))) return c;
  }
  return candidates[0];
}

function readBundledRegistry() {
  const plazaDir = getPlazaDir();
  const regPath = path.join(plazaDir, "registry.json");
  if (!fs.existsSync(regPath)) {
    return {
      schemaVersion: 1,
      registryName: "Craft Flow 首发工作流广场",
      updatedAt: "",
      categories: [{ id: "all", label: "全部精选" }],
      packs: [],
    };
  }
  return JSON.parse(fs.readFileSync(regPath, "utf8"));
}

function assertHttpsUrl(rawUrl, label = "远端链接") {
  const trimmed = String(rawUrl || "").trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${label}不是有效的 URL。`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`安全拦截：${label}仅支持 HTTPS（已拒绝 ${parsed.protocol}）。`);
  }
  return parsed.toString();
}

function optionalHttpsUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? parsed.toString() : "";
  } catch {
    return "";
  }
}

export async function loadPlazaCatalog(dataDir, options = {}) {
  const { remoteUrl = "", cwd = process.cwd() } = options;
  const base = readBundledRegistry();
  let remoteError = null;
  const packsMap = new Map();

  for (const p of base.packs || []) {
    const authorUrl = optionalHttpsUrl(p.authorUrl);
    const demoUrl = optionalHttpsUrl(p.demoUrl);
    packsMap.set(p.id, {
      ...p,
      ...(authorUrl ? { authorUrl } : {}),
      ...(demoUrl ? { demoUrl } : {}),
      noApiKey: Boolean(p.noApiKey),
      community: Boolean(p.community),
      origin: "official",
    });
  }

  const community = await communityCatalog(dataDir, options);
  for (const item of community.packs) {
    if (!packsMap.has(item.id)) packsMap.set(item.id, item);
  }

  if (remoteUrl && remoteUrl.trim()) {
    try {
      const safeUrl = assertHttpsUrl(remoteUrl, "远端广场注册表");
      const res = await proxyFetch(safeUrl, { timeoutMs: 15_000, maxBytes: 2 * 1024 * 1024, httpsOnly: true });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const remoteReg = res.json();
      if (Array.isArray(remoteReg?.packs)) {
        for (const rp of remoteReg.packs) {
          const cleanId = safeSlug(rp?.id);
          if (!cleanId) continue;
          // NEVER allow a remote registry entry to overwrite an official bundled entry!
          if (packsMap.has(cleanId)) continue;
          // SECURITY: Strip local/privileged fields (builtin, packDir, localDir, dir) from remote entries!
          const safeSourceUrl = rp?.sourceUrl ? assertHttpsUrl(rp.sourceUrl, `远端工作流 ${cleanId}`) : "";
          if (!safeSourceUrl) continue;
          const safeAuthorUrl = optionalHttpsUrl(rp.authorUrl);
          const safeDemoUrl = optionalHttpsUrl(rp.demoUrl);
          packsMap.set(cleanId, {
            id: cleanId,
            name: String(rp.name || cleanId),
            zhName: String(rp.zhName || rp.name || cleanId),
            badge: String(rp.badge || "FLOW").slice(0, 12),
            category: String(rp.category || "community"),
            author: String(rp.author || "Community"),
            ...(safeAuthorUrl ? { authorUrl: safeAuthorUrl } : {}),
            ...(safeDemoUrl ? { demoUrl: safeDemoUrl } : {}),
            community: true,
            noApiKey: Boolean(rp.noApiKey),
            version: String(rp.version || "1.0.0"),
            description: String(rp.description || ""),
            ...(rp.enDescription ? { enDescription: String(rp.enDescription) } : {}),
            ...(rp.useCase ? { useCase: String(rp.useCase) } : {}),
            ...(rp.enUseCase ? { enUseCase: String(rp.enUseCase) } : {}),
            tags: Array.isArray(rp.tags) ? rp.tags.slice(0, 12).map(String) : [],
            ...(Array.isArray(rp.enTags) ? { enTags: rp.enTags.slice(0, 12).map(String) } : {}),
            runtime: rp.runtime === "script" ? "script" : "declarative",
            sourceUrl: safeSourceUrl,
            origin: "remote",
            remoteRegistryUrl: safeUrl,
          });
        }
      }
    } catch (err) {
      remoteError = err?.message || String(err);
    }
  }

  const discovered = discoverFlowPacks(dataDir, cwd);
  const installedById = new Map(discovered.workflows.map((w) => [w.id, w]));

  const packs = Array.from(packsMap.values()).map((item) => {
    const inst = installedById.get(item.id);
    const communityState = item.origin === "community" ? communityInstallState(item, discovered, inst) : null;
    return {
      ...communityState,
      ...item,
      installed: Boolean(inst && !communityState?.localConflict),
      installedSource: inst?.source || null,
      installedPackSha256: inst?.packSha256 || null,
      installedValid: !communityState?.localConflict && (inst ? inst.valid : true),
      pinned: Boolean(inst?.pinned && !communityState?.localConflict),
      trusted: !communityState?.localConflict && (inst ? inst.trusted : item.runtime !== "script" || Boolean(item.builtin)),
      canUninstall: Boolean(inst && inst.source === "user" && !communityState?.localConflict),
    };
  });

  return {
    registryName: base.registryName || "Craft Flow 工作流广场",
    enRegistryName: base.enRegistryName || "Craft Flow Workflow Plaza",
    updatedAt: base.updatedAt || "",
    categories: base.categories || [{ id: "all", label: "全部精选", enLabel: "All Featured" }],
    packs,
    conflicts: discovered.conflicts || [],
    remoteError,
    communityStatus: community.status,
    userWorkflowsDir: USER_WORKFLOWS_DIR,
  };
}

export async function inspectCommunityFlowPack(dataDir, workflowId, options = {}) {
  const { item, bytes, manifest } = await fetchCommunityPack(dataDir, workflowId, options);
  validateManifestBeforeInstall(manifest, item.id);
  const manifestText = bytes.toString("utf8");
  return {
    ...item, source: "community", trusted: false, installed: false, canTrust: false,
    fileCount: 1, packSha256: item.sha256, hasBinaryFiles: false, hasTruncatedFiles: false,
    fullTextLoaded: true, manifestPath: item.sourceUrl, manifestText,
    files: [{ relPath: "flow.json", sizeBytes: bytes.length, sha256: item.sha256,
      isBinary: false, reviewable: true, truncated: false, totalChars: manifestText.length, content: manifestText }],
    scriptFilename: null, scriptSource: null,
  };
}

export function inspectFlowPackSource(dataDir, workflowId, cwd = process.cwd(), { fullText = false } = {}) {
  const discovered = discoverFlowPacks(dataDir, cwd).workflows;
  const inst = discovered.find((w) => w.id === workflowId);
  let packDir = inst?.dir || null;
  let sourceKind = inst?.source || "plaza";

  if (!packDir) {
    const plazaDir = getPlazaDir();
    const reg = readBundledRegistry();
    const entry = (reg.packs || []).find((p) => p.id === workflowId);
    if (entry?.packDir) {
      const candidate = path.resolve(plazaDir, entry.packDir);
      if (fs.existsSync(candidate)) packDir = candidate;
    } else if (entry?.builtin) {
      const candidate = path.join(getBuiltinWorkflowsDir(), workflowId);
      if (fs.existsSync(candidate)) {
        packDir = candidate;
        sourceKind = "builtin";
      }
    }
  }

  if (!packDir || !fs.existsSync(path.join(packDir, "flow.json"))) {
    throw new Error(`找不到工作流「${workflowId}」的源码清单。`);
  }

  // Single atomic read: hash AND preview buffers come from the exact same file read pass!
  const tree = computePackTreeDigest(packDir, { includeBuffers: true });
  const manifestFile = tree.files.find((f) => f.relPath === "flow.json");
  if (!manifestFile || !manifestFile.buffer) {
    throw new Error(`找不到工作流「${workflowId}」的源码清单。`);
  }
  const manifestPath = manifestFile.fullPath;
  const manifestText = manifestFile.buffer.toString("utf8");
  const manifest = JSON.parse(manifestText);
  let scriptFilename = null;
  let scriptSource = null;

  const files = tree.files.map((f) => {
    let content = null;
    let truncated = false;
    let totalChars = 0;
    if (!f.isBinary && f.buffer) {
      const raw = f.buffer.toString("utf8");
      totalChars = raw.length;
      // Unified byte-aligned truncation matching server trust enforcement (even for multibyte UTF-8)!
      if (!fullText && f.sizeBytes > MAX_AUDIT_PREVIEW_BYTES) {
        truncated = true;
        const headText = sliceUtf8BufferByBytes(f.buffer, MAX_AUDIT_PREVIEW_BYTES);
        content = `${headText}\n\n… [文件较长（${f.sizeBytes} B > ${MAX_AUDIT_PREVIEW_BYTES} B），当前展示前 ${MAX_AUDIT_PREVIEW_BYTES} 字节，请点击下方「加载全部完整源码」后方可授信]`;
      } else {
        content = raw;
      }
    }
    return {
      relPath: f.relPath,
      sizeBytes: f.sizeBytes,
      sha256: f.sha256,
      isBinary: f.isBinary,
      reviewable: !f.isBinary,
      truncated,
      totalChars,
      content,
    };
  });

  if (manifest.runtime === "script" && manifest.entry) {
    const entryNorm = String(manifest.entry).replace(/\\/g, "/").replace(/^\.\//, "");
    const match = files.find((f) => f.relPath === entryNorm);
    if (match) {
      scriptFilename = match.relPath;
      scriptSource = match.isBinary ? "[二进制文件 — 无法按源码预览，请谨慎评估]" : match.content;
    }
  }

  const wfState = loadWorkflowState(dataDir);
  const runtime = manifest.runtime === "script" ? "script" : "declarative";
  const hasBinaryFiles = files.some((f) => f.isBinary);
  const hasTruncatedFiles = files.some((f) => f.truncated);
  const trusted =
    sourceKind === "builtin" ||
    runtime === "declarative" ||
    Boolean(tree.digest && !hasBinaryFiles && isTrustedScriptEntry(wfState, workflowId, tree.digest));

  return {
    id: workflowId,
    name: manifest.name || manifest.zhName || workflowId,
    zhName: manifest.zhName || manifest.name || workflowId,
    version: String(manifest.version || "1.0.0"),
    author: String(manifest.author || ""),
    source: sourceKind,
    runtime,
    trusted,
    installed: Boolean(inst),
    packSha256: tree.digest,
    fileCount: files.length,
    hasBinaryFiles,
    hasTruncatedFiles,
    canTrust: !hasBinaryFiles && !hasTruncatedFiles,
    fullTextLoaded: Boolean(fullText || !hasTruncatedFiles),
    files,
    manifestPath,
    manifestText,
    scriptFilename,
    scriptSource,
  };
}

function parseGithubToRawBase(rawInput) {
  const safeHttps = assertHttpsUrl(rawInput, "工作流来源地址");
  const url = safeHttps.replace(/\/+$/, "");

  if (/^https:\/\/raw\.githubusercontent\.com\/.+\/flow\.json$/i.test(url)) {
    return {
      flowJsonUrl: url,
      baseDirUrl: url.slice(0, url.lastIndexOf("/")),
    };
  }
  const blobMatch = url.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+\/flow\.json|flow\.json)$/i);
  if (blobMatch) {
    const [, owner, repo, branch, filePath] = blobMatch;
    const flowJsonUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`;
    return {
      flowJsonUrl,
      baseDirUrl: flowJsonUrl.slice(0, flowJsonUrl.lastIndexOf("/")),
    };
  }
  const treeMatch = url.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/tree\/([^/]+)\/(.+)$/i);
  if (treeMatch) {
    const [, owner, repo, branch, subPath] = treeMatch;
    const baseDirUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${subPath}`;
    return { flowJsonUrl: `${baseDirUrl}/flow.json`, baseDirUrl };
  }
  const repoMatch = url.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)$/i);
  if (repoMatch) {
    const [, owner, repo] = repoMatch;
    const baseDirUrl = `https://raw.githubusercontent.com/${owner}/${repo}/main`;
    return { flowJsonUrl: `${baseDirUrl}/flow.json`, baseDirUrl };
  }
  const flowJsonUrl = url.endsWith("/flow.json") ? url : `${url}/flow.json`;
  return {
    flowJsonUrl,
    baseDirUrl: flowJsonUrl.slice(0, flowJsonUrl.lastIndexOf("/")),
  };
}

function safeSlug(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-|-$/g, "");
}

function assertSafeRelativeFilePath(relPath) {
  const norm = String(relPath || "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (
    !norm ||
    norm.startsWith("/") ||
    norm.includes("..") ||
    norm.includes("\0") ||
    norm.split("/").some((seg) => !seg || seg === "." || seg === ".." || seg.startsWith("."))
  ) {
    throw new Error(`工作流清单包含非法相对路径：${relPath}`);
  }
  return norm;
}

function validateManifestBeforeInstall(manifest, id, stagingDir = null) {
  if (!manifest || typeof manifest !== "object") {
    throw new Error("flow.json 内容不是有效的 JSON 对象。");
  }
  if (manifest.id && safeSlug(manifest.id) !== id) {
    throw new Error(`flow.json 中的 id（${manifest.id}）与目标包 ID（${id}）不一致。`);
  }
  if (getBuiltinWorkflowIds().has(id)) {
    throw new Error(`安全拦截：禁止覆盖官方内置工作流 ID「${id}」。`);
  }
  const rt = manifest.runtime === "script" ? "script" : "declarative";
  if (rt === "declarative") {
    if (!Array.isArray(manifest.steps) || manifest.steps.length === 0) {
      throw new Error("声明式 flow.json 缺少 steps[] 定义。");
    }
    const err = validateStepList(manifest.steps, "steps");
    if (err) throw new Error(err);
  } else {
    if (!manifest.entry || typeof manifest.entry !== "string") {
      throw new Error("脚本型 flow.json 缺少 entry 字段。");
    }
    const entryRel = assertSafeRelativeFilePath(manifest.entry);
    if (Array.isArray(manifest.preSteps) && manifest.preSteps.length > 0) {
      const err = validateStepList(manifest.preSteps, "preSteps");
      if (err) throw new Error(err);
    }
    if (stagingDir) {
      const realStage = fs.realpathSync(stagingDir);
      const entryFull = path.resolve(realStage, entryRel);
      if (!entryFull.startsWith(realStage + path.sep) || !fs.existsSync(entryFull)) {
        throw new Error(`工作流包缺少脚本入口文件：${entryRel}`);
      }
      const st = fs.lstatSync(entryFull);
      if (st.isSymbolicLink() || !st.isFile()) {
        throw new Error(`脚本入口必须为普通文件：${entryRel}`);
      }
    }
  }
}

function copyDirSafelyToStaging(srcFolder, stagingDir) {
  const tree = computePackTreeDigest(srcFolder);
  if (tree.totalBytes > MAX_IMPORT_BYTES) {
    throw new Error(`工作流包超过 ${Math.round(MAX_IMPORT_BYTES / 1024 / 1024)} MB 体积上限。`);
  }
  fs.mkdirSync(stagingDir, { recursive: true });
  for (const f of tree.files) {
    const dest = path.join(stagingDir, ...f.relPath.split("/"));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(f.fullPath, dest);
  }
  return tree;
}

function assertInstallTargetOverwriteSafe(
  targetDir,
  packId,
  { overwrite = false, expectedPrevSha = "", requirePrevSha = false } = {}
) {
  if (!fs.existsSync(targetDir)) {
    if (overwrite && expectedPrevSha) {
      throw new Error(
        `覆盖中止：目标本地工作流「${packId}」在确认覆盖期间已被删除或移动，已取消写入以防意外重建，请刷新后重新安装。`
      );
    }
    return null;
  }
  // Always compute full raw directory fingerprint (covering .git, node_modules, __pycache__, dotfiles, symlinks)
  // so NO file modification inside the user's directory can ever slip past overwrite confirmation!
  let prevDigest = "";
  try {
    prevDigest = computeRawDirFingerprint(targetDir);
  } catch (fpErr) {
    throw new Error(
      `无法校验已有本地工作流目录「${packId}」的当前版本指纹（${fpErr?.message || fpErr}），出于安全策略已拒绝覆盖。`
    );
  }
  if (!prevDigest) {
    throw new Error(`无法计算已有本地工作流「${packId}」的指纹摘要，已拒绝覆盖。`);
  }
  if (!overwrite) {
    const err = new Error(
      `工作流「${packId}」已存在于本地目录（${targetDir}），为防止覆盖你自行修改过的工作流已中止安装。如需覆盖更新，请显式确认（overwrite: true）。`
    );
    err.code = "PACK_EXISTS";
    err.workflowId = packId;
    err.existingSha = prevDigest;
    throw err;
  }
  if (requirePrevSha && !expectedPrevSha) {
    throw new Error(`覆盖中止：侧栏确认覆盖必须携带已核对的本地目录摘要 expectedPrevSha，已拒绝盲目覆盖「${packId}」。`);
  }
  if (expectedPrevSha && expectedPrevSha !== prevDigest) {
    throw new Error(
      `覆盖中止：本地工作流「${packId}」在确认覆盖后又发生了改动（预期 ${expectedPrevSha.slice(0, 16)}… ≠ 当前 ${prevDigest.slice(0, 16)}…），请重新检查。`
    );
  }
  return prevDigest;
}

function atomicSwapDirectory(
  stagingDir,
  targetDir,
  { packId = "", overwrite = false, expectedPrevSha = "", requirePrevSha = false } = {}
) {
  let backupDir = null;
  let backedUpTarget = false;
  let publishedTarget = false;
  const publishedDigest = computeRawDirFingerprint(stagingDir);

  const publishIntoFreshTarget = () => {
    if (fs.existsSync(targetDir)) {
      let existingSha = "";
      try {
        existingSha = computeRawDirFingerprint(targetDir);
      } catch {}
      const dup = new Error(
        `工作流「${packId || path.basename(targetDir)}」在安装暂存期间已被创建，为防止覆盖用户文件已中止安装。`
      );
      dup.code = "PACK_EXISTS";
      dup.workflowId = packId || path.basename(targetDir);
      dup.existingSha = existingSha;
      throw dup;
    }
    try {
      // Single atomic directory rename (ZERO empty-directory window where another writer's flow.json could be clobbered!)
      fs.renameSync(stagingDir, targetDir);
      publishedTarget = true;
    } catch (renErr) {
      if (renErr?.code === "EEXIST" || renErr?.code === "ENOTEMPTY" || renErr?.code === "EISDIR") {
        let existingSha = "";
        try {
          existingSha = computeRawDirFingerprint(targetDir);
        } catch {}
        const dup = new Error(
          `工作流「${packId || path.basename(targetDir)}」已存在于本地目录，为防止覆盖用户文件已中止安装。`
        );
        dup.code = "PACK_EXISTS";
        dup.workflowId = packId || path.basename(targetDir);
        dup.existingSha = existingSha;
        throw dup;
      }
      throw renErr;
    }
  };

  try {
    if (!overwrite) {
      publishIntoFreshTarget();
      return { backupDir: null, backedUpTarget: false, publishedTarget: true, publishedDigest };
    }

    // Re-verify target existence & full raw fingerprint IMMEDIATELY before swap (closes staging TOCTOU window!)
    const preSwapDigest = assertInstallTargetOverwriteSafe(targetDir, packId || path.basename(targetDir), {
      overwrite: true,
      expectedPrevSha,
      requirePrevSha,
    });

    if (preSwapDigest !== null) {
      const candidateBackup = path.join(
        path.dirname(targetDir),
        `.bak-${path.basename(targetDir)}-${crypto.randomBytes(4).toString("hex")}`
      );
      fs.renameSync(targetDir, candidateBackup);
      backupDir = candidateBackup;
      backedUpTarget = true;

      // Re-verify isolated backupDir fingerprint AFTER rename to close even microsecond TOCTOU races!
      const isolatedDigest = computeRawDirFingerprint(backupDir);
      const mustMatch = expectedPrevSha || preSwapDigest;
      if (isolatedDigest !== mustMatch) {
        fs.renameSync(backupDir, targetDir);
        backedUpTarget = false;
        backupDir = null;
        throw new Error(
          `覆盖中止：本地工作流「${packId || path.basename(targetDir)}」在替换瞬间发生了变动，已自动恢复原目录。`
        );
      }
      fs.renameSync(stagingDir, targetDir);
      publishedTarget = true;
    } else {
      // Target did not exist at pre-swap check (e.g. overwrite:true without expectedPrevSha); still guard against late arrival!
      publishIntoFreshTarget();
    }

    return { backupDir, backedUpTarget, publishedTarget, publishedDigest };
  } catch (err) {
    if (publishedTarget && fs.existsSync(targetDir)) {
      try {
        if (publishedDigest && computeRawDirFingerprint(targetDir) === publishedDigest) {
          fs.rmSync(targetDir, { recursive: true, force: true });
        }
      } catch {}
    }
    let restoreFailedNote = "";
    if (backedUpTarget && backupDir && !fs.existsSync(targetDir) && fs.existsSync(backupDir)) {
      try {
        fs.renameSync(backupDir, targetDir);
      } catch (restoreErr) {
        restoreFailedNote = `（自动回滚旧版本失败：${restoreErr?.message || restoreErr}；原版本备份已安全保留在：${backupDir}）`;
      }
    }
    if (restoreFailedNote) {
      throw new Error(`${err?.message || err}${restoreFailedNote}`);
    }
    throw err;
  }
}

export async function installFlowPack(
  dataDir,
  {
    workflowId = "",
    sourceUrl = "",
    localDir = "",
    remoteRegistryUrl = "",
    communitySha256 = "",
    communityRequest,
    signal,
    expectedId = "",
    overwrite = false,
    expectedPrevSha = "",
    requirePrevSha = false,
    pin = false,
    cwd = process.cwd(),
  } = {}
) {
  fs.mkdirSync(USER_WORKFLOWS_DIR, { recursive: true });

  let installedId = "";
  let installedDir = "";
  let manifest = null;
  let communityItem = null;
  let releasePackLock = null;
  let swapState = { backupDir: null, backedUpTarget: false, publishedTarget: false, publishedDigest: null };
  const stagingDir = path.join(USER_WORKFLOWS_DIR, `.staging-${crypto.randomBytes(5).toString("hex")}`);

  try {
    if (communitySha256) {
      if (sourceUrl || remoteRegistryUrl || localDir || !workflowId || (expectedId && expectedId !== workflowId)) {
        throw new Error("社区安装只接受当前卡片的 ID 和摘要，不能混用其他来源。");
      }
      const selected = selectedCommunityItem(dataDir, workflowId, communitySha256);
      const target = path.join(USER_WORKFLOWS_DIR, workflowId);
      const verifyTarget = () => {
        const discovered = discoverFlowPacks(dataDir, cwd);
        const installed = discovered.workflows.find(w => w.id === workflowId);
        const state = communityInstallState(selected, discovered, installed);
        if (state.localConflict) throw new Error("本机已有同名工作流或本地内容已修改，已保留原文件。");
        if (installed && !state.updateAvailable) throw new Error("已安装当前版本，无需重复安装。");
        if (overwrite && (!installed || discovered.state.communityInstalls?.[workflowId]?.fingerprint !== expectedPrevSha)) {
          throw new Error("本机工作流已变更，或缺少确认的目录摘要，请重新检查。");
        }
        assertInstallTargetOverwriteSafe(target, workflowId, { overwrite, expectedPrevSha, requirePrevSha: true });
      };
      // Report the usual PACK_EXISTS confirmation before downloading. Recheck
      // all mutable inputs under the same lock as ordinary pack installs.
      verifyTarget();
      const incoming = await fetchCommunityPack(dataDir, workflowId, { communitySha256, communityRequest, signal });
      communityItem = incoming.item;
      manifest = incoming.manifest;
      installedId = workflowId;
      installedDir = target;
      validateManifestBeforeInstall(manifest, installedId);
      fs.mkdirSync(stagingDir, { mode: 0o700 });
      fs.writeFileSync(path.join(stagingDir, "flow.json"), incoming.bytes, { flag: "wx", mode: 0o600 });
      releasePackLock = acquirePackLock(USER_WORKFLOWS_DIR, installedId);
      selectedCommunityItem(dataDir, workflowId, communitySha256);
      verifyTarget();
      signal?.throwIfAborted();
      swapState = atomicSwapDirectory(stagingDir, installedDir, {
        packId: installedId, overwrite, expectedPrevSha, requirePrevSha: true,
      });
    } else if (sourceUrl && sourceUrl.trim()) {
      const { flowJsonUrl, baseDirUrl } = parseGithubToRawBase(sourceUrl);
      const res = await proxyFetch(flowJsonUrl, { timeoutMs: 25_000, maxBytes: 1024 * 1024, httpsOnly: true });
      if (!res.ok) {
        throw new Error(`下载远端 flow.json 失败 (HTTP ${res.status})：${flowJsonUrl}`);
      }
      try {
        manifest = res.json();
      } catch {
        throw new Error("远端 flow.json 不是合法的 JSON 格式。");
      }
      if (expectedId) {
        if (typeof manifest.id !== "string" || !manifest.id.trim()) {
          throw new Error(`远端 flow.json 缺少显式 id 字段（预期：${expectedId}），已拒绝安装。`);
        }
        if (safeSlug(manifest.id) !== safeSlug(expectedId)) {
          throw new Error(`远端 flow.json 的 id（${manifest.id}）与注册表声明的预期 ID（${expectedId}）不一致，已拒绝安装。`);
        }
      }
      installedId = safeSlug(manifest.id || path.basename(baseDirUrl));
      if (!installedId) throw new Error("远端 flow.json 缺少有效的 id 字段。");
      validateManifestBeforeInstall(manifest, installedId);

      fs.mkdirSync(stagingDir, { recursive: true });
      fs.writeFileSync(path.join(stagingDir, "flow.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");

      const filesToDownload = new Set();
      if (manifest.runtime === "script" && manifest.entry) {
        const entryRel = assertSafeRelativeFilePath(manifest.entry);
        if (entryRel.includes("/") && !Array.isArray(manifest.files)) {
          throw new Error(
            `远端安装暂不支持未在 flow.json files[] 中声明的嵌套入口路径（${entryRel}），请在 flow.json 中列出 files[] 或改用本地目录安装。`
          );
        }
        filesToDownload.add(entryRel);
      }
      if (Array.isArray(manifest.files)) {
        for (const rel of manifest.files) {
          const cleanRel = assertSafeRelativeFilePath(rel);
          if (cleanRel !== "flow.json") filesToDownload.add(cleanRel);
        }
      }
      if (filesToDownload.size > MAX_REMOTE_PACK_FILES) {
        throw new Error(`远端包声明的文件数超过上限（>${MAX_REMOTE_PACK_FILES}）。`);
      }

      let downloadedBytes = 0;
      for (const relPath of filesToDownload) {
        const fileUrl = `${baseDirUrl}/${relPath}`;
        const sRes = await proxyFetch(fileUrl, { timeoutMs: 25_000, maxBytes: MAX_IMPORT_BYTES, httpsOnly: true });
        if (!sRes.ok) {
          throw new Error(`下载工作流文件 ${relPath} 失败 (HTTP ${sRes.status})：${fileUrl}`);
        }
        downloadedBytes += sRes.buffer.length;
        if (downloadedBytes > MAX_IMPORT_BYTES) {
          throw new Error(`远端工作流下载总大小超过 ${Math.round(MAX_IMPORT_BYTES / 1024 / 1024)} MB 上限。`);
        }
        const dest = path.join(stagingDir, ...relPath.split("/"));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, sRes.buffer);
      }

      // Verify manifest, entry existence, and tree digest inside staging BEFORE atomic swap
      validateManifestBeforeInstall(manifest, installedId, stagingDir);
      computePackTreeDigest(stagingDir);
      installedDir = path.join(USER_WORKFLOWS_DIR, installedId);
      releasePackLock = acquirePackLock(USER_WORKFLOWS_DIR, installedId);
      assertInstallTargetOverwriteSafe(installedDir, installedId, { overwrite, expectedPrevSha, requirePrevSha });
      swapState = atomicSwapDirectory(stagingDir, installedDir, {
        packId: installedId,
        overwrite,
        expectedPrevSha,
        requirePrevSha,
      });
    } else if (localDir && localDir.trim()) {
      const absSrc = path.resolve(expandHome(localDir));
      if (!fs.existsSync(absSrc)) {
        throw new Error(`找不到本地路径：${localDir}`);
      }
      const st = fs.lstatSync(absSrc);
      if (st.isSymbolicLink()) {
        throw new Error("安全拦截：不支持从符号链接路径导入工作流。");
      }
      const manifestFile = st.isFile() ? absSrc : path.join(absSrc, "flow.json");
      if (!fs.existsSync(manifestFile) || !fs.statSync(manifestFile).isFile()) {
        throw new Error(`找不到 flow.json：${localDir}`);
      }
      const srcFolder = path.dirname(manifestFile);
      try {
        manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
      } catch {
        throw new Error(`本地 flow.json 解析失败（非合法 JSON 文件）：${path.basename(manifestFile)}`);
      }
      installedId = safeSlug(manifest.id || path.basename(srcFolder));
      if (!installedId) throw new Error("本地 flow.json 缺少有效的 id 字段。");
      if (expectedId && safeSlug(expectedId) !== installedId) {
        throw new Error(`本地 flow.json 的 id（${installedId}）与确认覆盖的目标 ID（${expectedId}）不一致，已中止导入。`);
      }
      validateManifestBeforeInstall(manifest, installedId);

      installedDir = path.join(USER_WORKFLOWS_DIR, installedId);
      if (path.resolve(srcFolder) !== path.resolve(installedDir)) {
        releasePackLock = acquirePackLock(USER_WORKFLOWS_DIR, installedId);
        const preDigest = assertInstallTargetOverwriteSafe(installedDir, installedId, {
          overwrite,
          expectedPrevSha,
          requirePrevSha,
        });
        copyDirSafelyToStaging(srcFolder, stagingDir);
        const stagedManifest = JSON.parse(fs.readFileSync(path.join(stagingDir, "flow.json"), "utf8"));
        validateManifestBeforeInstall(stagedManifest, installedId, stagingDir);
        manifest = stagedManifest;
        swapState = atomicSwapDirectory(stagingDir, installedDir, {
          packId: installedId,
          overwrite,
          expectedPrevSha: expectedPrevSha || preDigest || "",
          requirePrevSha,
        });
      } else {
        validateManifestBeforeInstall(manifest, installedId, installedDir);
      }
    } else if (workflowId && workflowId.trim()) {
      const plazaDir = getPlazaDir();
      const catalog = await loadPlazaCatalog(dataDir, { remoteUrl: remoteRegistryUrl || "", cwd, community: "off" });
      const item = (catalog.packs || []).find((p) => p.id === workflowId.trim());
      if (!item) throw new Error(`广场中未找到工作流：${workflowId}`);
      if (item.origin === "official" && item.builtin) {
        installedId = item.id;
        installedDir = path.join(getBuiltinWorkflowsDir(), item.id);
        manifest = JSON.parse(fs.readFileSync(path.join(installedDir, "flow.json"), "utf8"));
      } else if (item.origin === "official" && item.packDir) {
        const srcFolder = path.resolve(plazaDir, item.packDir);
        if (!fs.existsSync(path.join(srcFolder, "flow.json"))) {
          throw new Error(`广场包文件缺失：${item.packDir}`);
        }
        installedId = safeSlug(item.id);
        installedDir = path.join(USER_WORKFLOWS_DIR, installedId);
        releasePackLock = acquirePackLock(USER_WORKFLOWS_DIR, installedId);
        const preDigest = assertInstallTargetOverwriteSafe(installedDir, installedId, {
          overwrite,
          expectedPrevSha,
          requirePrevSha,
        });
        manifest = JSON.parse(fs.readFileSync(path.join(srcFolder, "flow.json"), "utf8"));
        validateManifestBeforeInstall(manifest, installedId);
        copyDirSafelyToStaging(srcFolder, stagingDir);
        const stagedManifest = JSON.parse(fs.readFileSync(path.join(stagingDir, "flow.json"), "utf8"));
        validateManifestBeforeInstall(stagedManifest, installedId, stagingDir);
        manifest = stagedManifest;
        swapState = atomicSwapDirectory(stagingDir, installedDir, {
          packId: installedId,
          overwrite,
          expectedPrevSha: expectedPrevSha || preDigest || "",
          requirePrevSha,
        });
      } else if (item.sourceUrl) {
        return installFlowPack(dataDir, { sourceUrl: item.sourceUrl, expectedId: item.id, overwrite, expectedPrevSha, requirePrevSha, pin, cwd });
      } else {
        throw new Error(`广场条目「${workflowId}」缺少安装源。`);
      }
    } else {
      throw new Error("请提供 workflowId（广场安装）、sourceUrl（GitHub HTTPS 链接）或 localDir（本地目录）。");
    }

    // Persist workflow state via serialized cross-process mutateWorkflowState so concurrent untrust/pin across slugs is NEVER overwritten!
    if (installedId) {
      mutateWorkflowState(dataDir, (wfState) => {
        if (communityItem) {
          wfState.communityInstalls ??= {};
          wfState.communityInstalls[installedId] = {
            sourceUrl: communityItem.sourceUrl, version: communityItem.version,
            sha256: communityItem.sha256, fingerprint: swapState.publishedDigest,
          };
        } else if (swapState.publishedTarget && wfState.communityInstalls) {
          delete wfState.communityInstalls[installedId];
        }
        if (pin && !wfState.pinnedIds.includes(installedId)) {
          wfState.pinnedIds.push(installedId);
        }
        if (manifest?.runtime === "script" && installedDir !== path.join(getBuiltinWorkflowsDir(), installedId)) {
          delete wfState.trustedScripts[installedId];
        }
      });
    }
  } catch (err) {
    // Ownership-verified rollback: ONLY remove installedDir if we STILL hold our exclusive lock token AND content matches!
    const lockOwned = !releasePackLock || releasePackLock.isStillHeld();
    let targetOwnedByUs = false;
    if (swapState.publishedTarget && lockOwned && installedDir && fs.existsSync(installedDir)) {
      try {
        if (swapState.publishedDigest && computeRawDirFingerprint(installedDir) === swapState.publishedDigest) {
          fs.rmSync(installedDir, { recursive: true, force: true });
          targetOwnedByUs = true;
        }
      } catch {}
    }
    if (
      lockOwned &&
      swapState.backedUpTarget &&
      swapState.backupDir &&
      installedDir &&
      !fs.existsSync(installedDir) &&
      fs.existsSync(swapState.backupDir)
    ) {
      try {
        fs.renameSync(swapState.backupDir, installedDir);
      } catch (restoreErr) {
        if (err && typeof err === "object") {
          err.message = `${err.message}（自动回滚旧版本失败：${restoreErr?.message || restoreErr}；原版本备份已安全保留在：${swapState.backupDir}）`;
        }
      }
    } else if (swapState.publishedTarget && !targetOwnedByUs && installedDir && fs.existsSync(installedDir)) {
      if (err && typeof err === "object") {
        const bakHint =
          swapState.backedUpTarget && swapState.backupDir && fs.existsSync(swapState.backupDir)
            ? `；原版本备份保留于：${swapState.backupDir}`
            : "";
        err.message = `${err.message}（检测到目标目录已有其他并发提交或锁已移交，已保留最新目录文件未回滚删除${bakHint}）`;
      }
    }
    throw err;
  } finally {
    if (fs.existsSync(stagingDir)) {
      try {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {}
    }
    if (releasePackLock) releasePackLock();
  }

  if (swapState.backedUpTarget && swapState.backupDir && fs.existsSync(swapState.backupDir)) {
    try {
      fs.rmSync(swapState.backupDir, { recursive: true, force: true });
    } catch {}
  }

  return {
    id: installedId,
    dir: installedDir,
    name: manifest?.zhName || manifest?.name || installedId,
    runtime: manifest?.runtime || "declarative",
    requiresUserTrust: manifest?.runtime === "script" && !getBuiltinWorkflowIds().has(installedId),
  };
}

export function uninstallFlowPack(dataDir, workflowId) {
  const id = safeSlug(workflowId);
  if (!id) throw new Error("无效的工作流 ID。");
  const releaseLock = acquirePackLock(USER_WORKFLOWS_DIR, id);
  try {
    const targetDir = path.join(USER_WORKFLOWS_DIR, id);
    if (!fs.existsSync(targetDir)) {
      throw new Error(`「${workflowId}」是官方内置工作流或未安装在用户扩展目录，无需卸载。`);
    }
    const realBase = fs.realpathSync(USER_WORKFLOWS_DIR);
    const realTarget = fs.realpathSync(targetDir);
    if (path.dirname(realTarget) !== realBase) {
      throw new Error("安全拦截：卸载目标不在用户工作流目录下。");
    }
    // Stage directory aside BEFORE mutating shared state so PACK_LOCKED / EIO on workflows-state.json
    // can atomically restore the user's workflow directory without any data loss!
    const trashDir = path.join(
      realBase,
      `.uninstall-${id}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`
    );
    fs.renameSync(realTarget, trashDir);
    try {
      mutateWorkflowState(dataDir, (wfState) => {
        wfState.pinnedIds = wfState.pinnedIds.filter((x) => x !== id);
        delete wfState.trustedScripts[id];
        if (wfState.communityInstalls) delete wfState.communityInstalls[id];
      });
    } catch (stateErr) {
      if (releaseLock.isStillHeld() && !fs.existsSync(realTarget) && fs.existsSync(trashDir)) {
        try {
          fs.renameSync(trashDir, realTarget);
        } catch (restoreErr) {
          if (stateErr && typeof stateErr === "object") {
            stateErr.message = `${stateErr.message}（严重：回滚恢复工作流目录失败：${restoreErr?.message || restoreErr}；原工作流目录仍完整保留于：${trashDir}）`;
          }
        }
      }
      throw stateErr;
    }
    try {
      fs.rmSync(trashDir, { recursive: true, force: true });
    } catch {}
    return { id, removedDir: targetDir };
  } finally {
    releaseLock();
  }
}
