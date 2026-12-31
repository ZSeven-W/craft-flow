import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { buildMinimalScriptEnv, getRuntimeHealth } from "./runtime-env.mjs";
import { inspectIsoBmffStructure } from "./media-verify.mjs";

export const USER_WORKFLOWS_DIR = path.join(os.homedir(), ".craft-flow", "workflows");

export const KNOWN_PRIMITIVES = new Set([
  "nb3.extract",
  "nb3.svg",
  "nb3.stickers",
  "nb3.formfill",
  "nb3.polish",
  "nb3.edit",
  "compositor.parallax",
  "audio.music",
  "audio.tts",
  "video.generate",
  "timeline.render",
]);

const MAX_PACK_FILES = 60;
const MAX_PACK_TOTAL_BYTES = 12 * 1024 * 1024;
const SKIP_METADATA_NAMES = new Set([".DS_Store", "Thumbs.db"]);

export function getWorkspaceWorkflowsDir(cwd = process.cwd()) {
  if (!cwd || cwd === "/" || cwd === os.homedir()) return null;
  return path.join(cwd, ".craft-flow", "workflows");
}

export function getBuiltinWorkflowsDir() {
  const baseDir =
    typeof __dirname !== "undefined" ? __dirname : path.resolve(process.cwd(), "dist");
  const candidates = [
    path.join(baseDir, "workflows"),
    path.join(baseDir, "..", "dist", "workflows"),
    path.join(baseDir, "..", "src", "workflows"),
    path.join(baseDir, "..", "workflows"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isDirectory()) return c;
  }
  return candidates[0];
}

export function getBuiltinWorkflowIds() {
  const dir = getBuiltinWorkflowsDir();
  const ids = new Set();
  if (!dir || !fs.existsSync(dir)) return ids;
  try {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith(".")) continue;
      const mf = path.join(dir, ent.name, "flow.json");
      if (!fs.existsSync(mf)) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(mf, "utf8"));
        const id = String(raw.id || ent.name)
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, "-");
        if (id) ids.add(id);
      } catch {
        ids.add(ent.name);
      }
    }
  } catch {}
  return ids;
}

export const MAX_AUDIT_PREVIEW_BYTES = 48_000;
export const TRUST_POLICY_VERSION = 2;
const MAX_SCRIPT_RESULT_BYTES = 2 * 1024 * 1024;
const STRICT_UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });
const BINARY_PACK_EXTS = new Set([
  ".pyc",
  ".pyo",
  ".so",
  ".dylib",
  ".dll",
  ".node",
  ".exe",
  ".wasm",
  ".bin",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".mp4",
  ".mp3",
  ".wav",
  ".zip",
  ".gz",
  ".tar",
  ".pdf",
]);

function isBinaryOrNonUtf8Buffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return false;
  // Scan ENTIRE buffer for NUL bytes (no 4 KB truncation blind spot!)
  if (buf.includes(0)) return true;
  // Verify complete lossless UTF-8 representation across the entire file
  try {
    STRICT_UTF8_DECODER.decode(buf);
  } catch {
    return true;
  }
  let ctrlCount = 0;
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b < 9 || (b > 13 && b < 32)) ctrlCount++;
  }
  return ctrlCount / buf.length > 0.05;
}

export function isTrustedScriptEntry(wfState, packId, digest) {
  if (!digest || !wfState?.trustedScripts) return false;
  const entry = wfState.trustedScripts[packId];
  // Require Trust Policy v2 object { sha, policyVersion: 2 }; legacy string entries force re-audit under v2!
  return Boolean(
    entry &&
      typeof entry === "object" &&
      entry.sha === digest &&
      entry.policyVersion === TRUST_POLICY_VERSION
  );
}

export function recordTrustedScript(wfState, packId, digest) {
  if (!wfState.trustedScripts || typeof wfState.trustedScripts !== "object") {
    wfState.trustedScripts = {};
  }
  wfState.trustedScripts[packId] = {
    sha: digest,
    policyVersion: TRUST_POLICY_VERSION,
    trustedAt: new Date().toISOString(),
  };
  return wfState;
}

/**
 * Compute deterministic whole-directory SHA-256 tree digest over EVERY file in a Flow Pack
 * (flow.json + entry script + all helper modules + assets). Rejects any symbolic link.
 */
export function computePackTreeDigest(packDir, { includeBuffers = false } = {}) {
  if (!packDir || !fs.existsSync(packDir)) {
    throw new Error("工作流目录不存在。");
  }
  const rootLstat = fs.lstatSync(packDir);
  if (rootLstat.isSymbolicLink() || !rootLstat.isDirectory()) {
    throw new Error("工作流根目录不可为符号链接或非目录。");
  }
  const realRoot = fs.realpathSync(packDir);

  const relFiles = [];
  let totalBytes = 0;

  function walk(currDir, relPrefix) {
    const entries = fs.readdirSync(currDir, { withFileTypes: true });
    for (const ent of entries) {
      if (SKIP_METADATA_NAMES.has(ent.name)) continue;
      const full = path.join(currDir, ent.name);
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) {
        throw new Error(`工作流目录包含符号链接（${relPrefix ? `${relPrefix}/` : ""}${ent.name}），出于安全策略已拒绝。`);
      }
      const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
      if (st.isDirectory()) {
        if (ent.name === "__pycache__" || ent.name === ".git" || ent.name === "node_modules") {
          // Still reject hidden precompiled bytecode or nested symlinks inside __pycache__
          if (ent.name === "__pycache__") {
            throw new Error(`工作流目录包含未源码化的缓存目录（${rel}），请清理 __pycache__ 后重试。`);
          }
          continue;
        }
        walk(full, rel);
      } else if (st.isFile()) {
        if (relFiles.length >= MAX_PACK_FILES) {
          throw new Error(`工作流文件数超过安全上限（>${MAX_PACK_FILES}）。`);
        }
        totalBytes += st.size;
        if (totalBytes > MAX_PACK_TOTAL_BYTES) {
          throw new Error(`工作流总体积超过安全上限（>${Math.round(MAX_PACK_TOTAL_BYTES / 1024 / 1024)} MB）。`);
        }
        const realFull = fs.realpathSync(full);
        if (!realFull.startsWith(realRoot + path.sep)) {
          throw new Error(`工作流文件越界：${rel}`);
        }
        relFiles.push({ relPath: rel, fullPath: full, sizeBytes: st.size });
      }
    }
  }

  walk(packDir, "");
  relFiles.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));

  const treeHash = crypto.createHash("sha256");
  const files = [];
  for (const f of relFiles) {
    const buf = fs.readFileSync(f.fullPath);
    const fileSha = crypto.createHash("sha256").update(buf).digest("hex");
    treeHash.update(`${f.relPath}\0${buf.length}\0`);
    treeHash.update(buf);
    treeHash.update("\n");
    const ext = path.extname(f.relPath).toLowerCase();
    const isBinary = BINARY_PACK_EXTS.has(ext) || isBinaryOrNonUtf8Buffer(buf);
    files.push({
      relPath: f.relPath,
      fullPath: f.fullPath,
      sizeBytes: buf.length,
      sha256: fileSha,
      isBinary,
      ...(includeBuffers ? { buffer: buf } : {}),
    });
  }

  return {
    digest: treeHash.digest("hex"),
    files,
    totalBytes,
  };
}

export function loadWorkflowState(dataDir, { strict = false } = {}) {
  const file = path.join(dataDir, "workflows-state.json");
  if (!fs.existsSync(file)) {
    return { pinnedIds: ["naked-eye-3d"], trustedScripts: {}, stateRev: 0 };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return {
      pinnedIds: Array.isArray(parsed.pinnedIds) ? parsed.pinnedIds : ["naked-eye-3d"],
      trustedScripts:
        parsed.trustedScripts && typeof parsed.trustedScripts === "object" && !Array.isArray(parsed.trustedScripts)
          ? parsed.trustedScripts
          : {},
      ...(parsed.communityInstalls && typeof parsed.communityInstalls === "object" && !Array.isArray(parsed.communityInstalls)
        ? { communityInstalls: parsed.communityInstalls } : {}),
      stateRev: Number.isInteger(parsed.stateRev) ? parsed.stateRev : 0,
    };
  } catch (err) {
    if (strict) {
      throw new Error(`读取工作流状态文件失败（${err?.message || err}），已中止覆盖以防损坏已有授信记录。`);
    }
    return { pinnedIds: ["naked-eye-3d"], trustedScripts: {}, stateRev: 0 };
  }
}

export function saveWorkflowState(dataDir, wfState, { preCommitCheck = null } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, "workflows-state.json");
  const tmp = `${file}.tmp.${process.pid}.${crypto.randomBytes(3).toString("hex")}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(wfState, null, 2) + "\n", "utf8");
    if (typeof preCommitCheck === "function") preCommitCheck();
    fs.renameSync(tmp, file);
    return wfState;
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
}

const HARDLINK_UNSUPPORTED_CODES = new Set(["ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EXDEV", "EPERM"]);

/**
 * Preflight check verifying the target storage directory supports atomic POSIX hardlinks
 * BEFORE initiating potentially billable AI generation or persisting any project/state files.
 * Always removes its temporary probe files in finally, and fails closed with UNSUPPORTED_STORAGE
 * on ENOSYS/ENOTSUP/EOPNOTSUPP/EXDEV/EPERM (or missing fs.linkSync).
 */
export function assertHardlinkCapableStorage(dir) {
  if (typeof fs.linkSync !== "function") {
    const err = new Error(
      `当前存储目录（${dir}）不支持 POSIX 硬链接，Craft Flow 要求本地数据目录位于支持硬链接的文件系统（如 APFS / ext4 / NTFS）以确保崩溃安全写入。`
    );
    err.code = "UNSUPPORTED_STORAGE";
    throw err;
  }
  fs.mkdirSync(dir, { recursive: true });
  const rand = `${process.pid}.${Date.now().toString(36)}.${crypto.randomBytes(4).toString("hex")}`;
  const src = path.join(dir, `.cf-hl-probe-a-${rand}`);
  const dst = path.join(dir, `.cf-hl-probe-b-${rand}`);
  try {
    fs.writeFileSync(src, "1", { encoding: "utf8", mode: 0o600 });
    fs.linkSync(src, dst);
  } catch (linkErr) {
    if (HARDLINK_UNSUPPORTED_CODES.has(linkErr?.code)) {
      const err = new Error(
        `当前存储目录（${dir}）所在文件系统不支持 POSIX 硬链接（${linkErr.code}），已 fail-closed 拒绝写入与模型调用以防产生未保存费用或崩溃损坏工程。请通过 --data-dir 或 CRAFT_FLOW_DATA_DIR 指定本地 APFS / ext4 / NTFS 目录。`
      );
      err.code = "UNSUPPORTED_STORAGE";
      throw err;
    }
    throw linkErr;
  } finally {
    try {
      if (fs.existsSync(dst)) fs.unlinkSync(dst);
    } catch {}
    try {
      if (fs.existsSync(src)) fs.unlinkSync(src);
    } catch {}
  }
}

/**
 * Atomic exclusive file publication (fail-closed hardlink requirement):
 * Writes the complete JSON payload to tmpPath first, then publishes atomically via fs.linkSync.
 * Filesystems without POSIX hardlink support (ENOSYS/ENOTSUP/EOPNOTSUPP/EXDEV/EPERM, e.g. FAT/exFAT/legacy SMB)
 * fail closed with UNSUPPORTED_STORAGE rather than degrading to crash-vulnerable open("wx")+write!
 */
function publishExclusiveFile(targetPath, payload, tmpPath) {
  if (typeof fs.linkSync !== "function") {
    const err = new Error(
      `当前存储目录（${path.dirname(targetPath)}）不支持 POSIX 硬链接，Craft Flow 要求本地工程与状态目录位于支持硬链接的文件系统（如 APFS / ext4 / NTFS）以确保崩溃安全写入。`
    );
    err.code = "UNSUPPORTED_STORAGE";
    throw err;
  }
  try {
    fs.writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
    fs.linkSync(tmpPath, targetPath);
  } catch (linkErr) {
    if (HARDLINK_UNSUPPORTED_CODES.has(linkErr?.code)) {
      const err = new Error(
        `当前存储目录（${path.dirname(targetPath)}）所在文件系统不支持 POSIX 硬链接（${linkErr.code}），已 fail-closed 拒绝写入以防崩溃损坏工程。请将 --data-dir / CRAFT_FLOW_DATA_DIR 置于本地 APFS / ext4 / NTFS 磁盘。`
      );
      err.code = "UNSUPPORTED_STORAGE";
      throw err;
    }
    throw linkErr;
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }
}

/**
 * Atomic per-revision claim marker with crash-boundary recovery:
 * - Publishes complete JSON payload via tmp + linkSync (falling back to wx only if hardlinks unavailable)
 * - Prevents two concurrent writers from EVER committing the same revision
 * - Recovers abandoned uncommitted markers left behind by SIGKILL (both populated dead-PID markers and
 *   >60s aged 0-byte/truncated markers) ONLY while caller holds verified exclusive primary lock AND
 *   persisted disk revision is still < nextRev!
 * - Strictly refuses to touch markers owned by live PIDs, unaged (<60s) empty files, or committed revisions!
 */
export function claimRevisionMarker({
  dir,
  prefix,
  nextRev,
  lockToken,
  isLockHeld,
  getPersistedRev,
  conflictCode = "PACK_LOCKED",
  conflictMessage = `版本 ${nextRev} 已被并发操作抢占，已中止覆盖。`,
}) {
  fs.mkdirSync(dir, { recursive: true });
  const claimPath = path.join(dir, `${prefix}${nextRev}`);
  const payload = JSON.stringify({
    rev: nextRev,
    pid: process.pid,
    token: lockToken,
    createdAt: Date.now(),
  });

  const makeConflictErr = () => {
    const err = new Error(conflictMessage);
    err.code = conflictCode;
    return err;
  };

  const publishClaim = () => {
    const tmpPath = path.join(dir, `${prefix}${nextRev}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`);
    publishExclusiveFile(claimPath, payload, tmpPath);
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      publishClaim();
      let committed = false;
      return {
        claimPath,
        markCommitted() {
          committed = true;
        },
        releaseIfUncommitted() {
          if (committed) return;
          try {
            if (!fs.existsSync(claimPath)) return;
            const parsed = JSON.parse(fs.readFileSync(claimPath, "utf8"));
            if (parsed?.token === lockToken) fs.unlinkSync(claimPath);
          } catch {}
        },
        pruneOld() {
          try {
            const escPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const re = new RegExp(`^${escPrefix}(\\d+)$`);
            for (const ent of fs.readdirSync(dir)) {
              const m = ent.match(re);
              if (m && Number(m[1]) <= nextRev - 2) {
                try {
                  fs.unlinkSync(path.join(dir, ent));
                } catch {}
              }
            }
          } catch {}
        },
      };
    } catch (claimErr) {
      if (claimErr?.code !== "EEXIST") throw claimErr;
      if (attempt > 0) throw makeConflictErr();

      // Must still hold verified exclusive primary lock AND persisted rev must be strictly < nextRev
      if (typeof isLockHeld !== "function" || !isLockHeld()) {
        const lockErr = new Error("并发事务锁已失效，已中止修订占位回收。");
        lockErr.code = "PACK_LOCKED";
        throw lockErr;
      }
      const persistedRev = typeof getPersistedRev === "function" ? Number(getPersistedRev()) || 0 : nextRev;
      if (persistedRev >= nextRev) {
        throw makeConflictErr();
      }

      let abandoned = false;
      let expectedRaw = null;
      try {
        const st = fs.statSync(claimPath);
        const ageMs = Date.now() - st.mtimeMs;
        const raw = fs.readFileSync(claimPath, "utf8");
        expectedRaw = raw;
        let parsed = null;
        try {
          parsed = raw.trim() ? JSON.parse(raw) : null;
        } catch {
          parsed = null;
        }
        if (parsed && typeof parsed === "object" && Number.isInteger(Number(parsed.pid)) && Number(parsed.pid) > 0) {
          const ownerPid = Number(parsed.pid);
          // Populated claim: NEVER touch if owner PID is alive; if owner PID is dead (ESRCH) and
          // persistedRev < nextRev while we hold exclusive lock, it is strictly abandoned!
          if (!isPidAlive(ownerPid)) {
            abandoned = true;
          }
        } else if (ageMs > 60_000) {
          // 0-byte or truncated claim from SIGKILL mid-creation: only reclaim once aged >60s!
          abandoned = true;
        }
      } catch (inspectErr) {
        if (inspectErr?.code === "ENOENT") {
          continue;
        }
      }

      if (!abandoned) throw makeConflictErr();
      // Re-verify lock ownership (PACK_LOCKED on loss), persisted rev, and unchanged claim bytes before unlink
      if (!isLockHeld()) {
        const lockErr = new Error("并发事务锁已失效，已中止修订占位回收。");
        lockErr.code = "PACK_LOCKED";
        throw lockErr;
      }
      if ((Number(getPersistedRev()) || 0) >= nextRev) {
        throw makeConflictErr();
      }
      try {
        const reRaw = fs.readFileSync(claimPath, "utf8");
        if (expectedRaw !== null && reRaw !== expectedRaw) {
          throw makeConflictErr();
        }
        fs.unlinkSync(claimPath);
      } catch (uErr) {
        if (uErr?.code === "ENOENT") continue;
        if (uErr?.code === conflictCode) throw uErr;
        throw makeConflictErr();
      }
    }
  }
  throw makeConflictErr();
}

/**
 * Serialized cross-process read-modify-write for shared workflows-state.json so concurrent
 * install / pin / trust / untrust actions across different slugs can NEVER resurrect a revoked L2 trust!
 */
export function mutateWorkflowState(dataDir, mutatorFn) {
  fs.mkdirSync(dataDir, { recursive: true });
  const releaseStateLock = acquirePackLock(dataDir, "workflows-state");
  const assertLockOwned = () => {
    if (!releaseStateLock.isStillHeld()) {
      const err = new Error("工作流共享状态锁已失效，已中止提交以防覆盖并发授信变更。");
      err.code = "PACK_LOCKED";
      throw err;
    }
  };
  let revClaim = null;
  try {
    const fresh = loadWorkflowState(dataDir, { strict: true });
    const nextStateRev = (Number.isInteger(fresh.stateRev) ? fresh.stateRev : 0) + 1;
    revClaim = claimRevisionMarker({
      dir: dataDir,
      prefix: ".wf-rev-",
      nextRev: nextStateRev,
      lockToken: releaseStateLock.token,
      isLockHeld: () => releaseStateLock.isStillHeld(),
      getPersistedRev: () => loadWorkflowState(dataDir, { strict: true }).stateRev || 0,
      conflictCode: "PACK_LOCKED",
      conflictMessage: `工作流共享状态版本 ${nextStateRev} 已被并发操作抢占，已中止覆盖。`,
    });
    fresh.stateRev = nextStateRev;
    mutatorFn(fresh);
    assertLockOwned();
    const saved = saveWorkflowState(dataDir, fresh, { preCommitCheck: assertLockOwned });
    revClaim.markCommitted();
    revClaim.pruneOld();
    return saved;
  } finally {
    if (revClaim) revClaim.releaseIfUncommitted();
    releaseStateLock();
  }
}

/**
 * Full deterministic directory fingerprint covering EVERY file, dotfile, .git, node_modules, __pycache__, and symlink.
 */
export function computeRawDirFingerprint(targetDir) {
  const hash = crypto.createHash("sha256");
  const walk = (currDir, relPrefix) => {
    const entries = fs
      .readdirSync(currDir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
      const full = path.join(currDir, ent.name);
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) {
        hash.update(`L\0${rel}\0${fs.readlinkSync(full)}\n`);
      } else if (st.isDirectory()) {
        hash.update(`D\0${rel}\n`);
        walk(full, rel);
      } else if (st.isFile()) {
        const buf = fs.readFileSync(full);
        hash.update(`F\0${rel}\0${buf.length}\0`);
        hash.update(buf);
        hash.update("\n");
      } else {
        hash.update(`O\0${rel}\n`);
      }
    }
  };
  walk(targetDir, "");
  return `raw:${hash.digest("hex")}`;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code !== "ESRCH";
  }
}

/**
 * Exclusive cross-process lockfile per workflow slug (or shared state) with PID liveness verification
 * and lock-ownership token checks so stale locks of LIVE processes are NEVER stolen and rollbacks
 * can verify they still hold exclusive commit ownership!
 */
export function acquirePackLock(baseDir, slug) {
  fs.mkdirSync(baseDir, { recursive: true });
  const lockPath = path.join(baseDir, `.lock-${slug}`);
  const token = `${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
  const payload = JSON.stringify({ pid: process.pid, token, createdAt: Date.now() });
  for (let attempt = 0; attempt < 2; attempt++) {
    let initTmp = null;
    try {
      // Atomic publish: write complete JSON payload to temp file FIRST, then publish via hardlink (linkSync),
      // falling back to atomic openSync("wx") ONLY when the filesystem does not support hardlinks!
      initTmp = path.join(baseDir, `.lock-${slug}.init.${process.pid}.${crypto.randomBytes(4).toString("hex")}`);
      publishExclusiveFile(lockPath, payload, initTmp);
      initTmp = null;
      const isStillHeld = () => {
        try {
          if (!fs.existsSync(lockPath)) return false;
          const parsed = JSON.parse(fs.readFileSync(lockPath, "utf8"));
          return parsed?.token === token;
        } catch {
          return false;
        }
      };
      const release = () => {
        try {
          if (isStillHeld()) fs.unlinkSync(lockPath);
        } catch {}
      };
      release.isStillHeld = isStillHeld;
      release.token = token;
      return release;
    } catch (err) {
      if (initTmp) {
        try {
          if (fs.existsSync(initTmp)) fs.unlinkSync(initTmp);
        } catch {}
      }
      if (err?.code === "EEXIST") {
        // Zero-gap, append-only chained stale-lock reclamation:
        // 1) Inspect aged (>60s) dead-PID lockPath; derive deadToken.
        // 2) Compete via atomic linkSync on .lock-<slug>.reclaim.<H(deadToken)>.
        // 3) If THAT reclaim slot is already expired (>60s, dead PID rPid with token rOldTok),
        //    NEVER rename or unlink it while competing (which would create a multi-contender gap)!
        //    Instead deterministically chain to a brand-new child slot .lock-<slug>.reclaim.<H(deadToken:rOldTok)>!
        //    At most ONE live contender can ever own the tip slot while lockPath still holds deadToken.
        let reclaimed = false;
        let deadToken = null;
        let deadTokenHash = null;
        try {
          const st = fs.statSync(lockPath);
          const rawLock = fs.readFileSync(lockPath, "utf8");
          const parsed = JSON.parse(rawLock);
          const holderPid = Number(parsed?.pid);
          if (
            Number.isInteger(holderPid) &&
            holderPid > 0 &&
            !isPidAlive(holderPid) &&
            Date.now() - st.mtimeMs > 60_000
          ) {
            deadToken = typeof parsed?.token === "string" && parsed.token ? parsed.token : `${holderPid}:${parsed?.at || ""}`;
            deadTokenHash = crypto.createHash("sha256").update(deadToken).digest("hex").slice(0, 16);
          }
        } catch (inspectErr) {
          if (inspectErr?.code === "ENOENT") {
            reclaimed = true;
          }
        }
        if (deadTokenHash && !reclaimed) {
          const reclaimToken = `${process.pid}-${Date.now()}-${crypto.randomBytes(8).toString("hex")}`;
          const reclaimPayload = JSON.stringify({
            pid: process.pid,
            token: reclaimToken,
            targetToken: deadToken,
            at: new Date().toISOString(),
          });
          const tryAcquireReclaim = (slotPath) => {
            const rTmp = path.join(baseDir, `.lock-${slug}.rtmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`);
            try {
              publishExclusiveFile(slotPath, reclaimPayload, rTmp);
              return true;
            } catch (rErr) {
              if (rErr?.code === "EEXIST") return false;
              // Propagate non-contention storage/permission errors (UNSUPPORTED_STORAGE, EACCES, EIO, ENOSPC, EROFS)
              throw rErr;
            }
          };

          let slotPath = path.join(baseDir, `.lock-${slug}.reclaim.${deadTokenHash}`);
          let ownsReclaim = false;
          let ownedReclaimPath = null;
          const expiredAncestors = [];
          const visitedSlots = new Set();

          for (let depth = 0; depth < 8; depth++) {
            if (visitedSlots.has(slotPath)) break;
            visitedSlots.add(slotPath);
            if (tryAcquireReclaim(slotPath)) {
              ownsReclaim = true;
              ownedReclaimPath = slotPath;
              break;
            }
            // Slot already exists: ONLY advance to a deterministic child slot if this slot is >60s old
            // AND its recorded holder PID is verified dead (ESRCH). NEVER move or delete a live slot!
            let nextChildPath = null;
            try {
              const rst = fs.statSync(slotPath);
              if (Date.now() - rst.mtimeMs > 60_000) {
                const parsedR = JSON.parse(fs.readFileSync(slotPath, "utf8"));
                const rPid = Number(parsedR?.pid);
                if (Number.isInteger(rPid) && rPid > 0 && !isPidAlive(rPid)) {
                  const rOldTok =
                    typeof parsedR?.token === "string" && parsedR.token
                      ? parsedR.token
                      : `${rPid}:${parsedR?.at || Math.floor(rst.mtimeMs)}`;
                  expiredAncestors.push({ path: slotPath, expectedToken: rOldTok });
                  const childHash = crypto
                    .createHash("sha256")
                    .update(`${deadToken}:${rOldTok}`)
                    .digest("hex")
                    .slice(0, 16);
                  nextChildPath = path.join(baseDir, `.lock-${slug}.reclaim.${childHash}`);
                }
              }
            } catch {}
            if (!nextChildPath) break;
            slotPath = nextChildPath;
          }

          if (ownsReclaim && ownedReclaimPath) {
            try {
              // Re-verify lockPath STILL holds the exact same dead holder before removing it
              let confirmedSameDeadHolder = false;
              try {
                const curSt = fs.statSync(lockPath);
                const curParsed = JSON.parse(fs.readFileSync(lockPath, "utf8"));
                const curPid = Number(curParsed?.pid);
                const curTok =
                  typeof curParsed?.token === "string" && curParsed.token
                    ? curParsed.token
                    : `${curPid}:${curParsed?.at || ""}`;
                if (
                  curTok === deadToken &&
                  Number.isInteger(curPid) &&
                  curPid > 0 &&
                  !isPidAlive(curPid) &&
                  Date.now() - curSt.mtimeMs > 60_000
                ) {
                  confirmedSameDeadHolder = true;
                }
              } catch (reInspectErr) {
                if (reInspectErr?.code === "ENOENT") reclaimed = true;
              }
              if (confirmedSameDeadHolder) {
                try {
                  fs.unlinkSync(lockPath);
                  reclaimed = true;
                } catch (uErr) {
                  if (uErr?.code === "ENOENT") reclaimed = true;
                }
              }
            } finally {
              // Only prune expired ancestor reclaim slots AFTER dead lockPath(T0) is confirmed gone
              if (reclaimed) {
                for (const anc of expiredAncestors) {
                  try {
                    const ancParsed = JSON.parse(fs.readFileSync(anc.path, "utf8"));
                    const ancTok =
                      typeof ancParsed?.token === "string" && ancParsed.token
                        ? ancParsed.token
                        : `${Number(ancParsed?.pid)}:${ancParsed?.at || ""}`;
                    if (ancTok === anc.expectedToken) {
                      fs.unlinkSync(anc.path);
                    }
                  } catch {}
                }
              }
              try {
                if (JSON.parse(fs.readFileSync(ownedReclaimPath, "utf8"))?.token === reclaimToken) {
                  fs.unlinkSync(ownedReclaimPath);
                }
              } catch {}
            }
          }
        }
        if (reclaimed) continue;
        const lockErr = new Error(`工作流「${slug}」正在被另一并发操作修改，请稍后重试。`);
        lockErr.code = "PACK_LOCKED";
        throw lockErr;
      }
      throw err;
    }
  }
  const lockErr = new Error(`无法获取工作流「${slug}」的独占锁，请稍后重试。`);
  lockErr.code = "PACK_LOCKED";
  throw lockErr;
}

function normalizeInputs(rawInputs) {
  if (!Array.isArray(rawInputs)) return [];
  return rawInputs
    .filter((i) => i && typeof i.id === "string" && i.id.trim())
    .map((i) => ({
      id: i.id.trim(),
      label: String(i.label || i.id),
      ...(i.enLabel ? { enLabel: String(i.enLabel) } : {}),
      type: ["text", "textarea", "select", "number", "boolean", "image"].includes(i.type)
        ? i.type
        : "text",
      required: Boolean(i.required),
      default:
        i.default !== undefined
          ? i.default
          : i.type === "boolean"
          ? i.required
            ? undefined
            : false
          : i.type === "number"
          ? i.required
            ? undefined
            : 1
          : "",
      placeholder: i.placeholder ? String(i.placeholder) : "",
      ...(i.enPlaceholder ? { enPlaceholder: String(i.enPlaceholder) } : {}),
      min: Number.isFinite(i.min) ? Number(i.min) : undefined,
      max: Number.isFinite(i.max) ? Number(i.max) : undefined,
      step: Number.isFinite(i.step) ? Number(i.step) : undefined,
      options: Array.isArray(i.options)
        ? i.options.map((o) =>
            typeof o === "string"
              ? { value: o, label: o }
              : {
                  value: String(o.value),
                  label: String(o.label || o.value),
                  ...(o.enLabel ? { enLabel: String(o.enLabel) } : {}),
                }
          )
        : [],
    }));
}

export function validateStepList(steps, label = "steps") {
  if (!Array.isArray(steps)) return null;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (!s || typeof s !== "object" || typeof s.action !== "string" || !s.action.trim()) {
      return `${label}[${i}] 缺少 action 字段`;
    }
    if (!KNOWN_PRIMITIVES.has(s.action.trim())) {
      return `${label}[${i}] 引用了未知内置原语「${s.action}」（可用：${Array.from(KNOWN_PRIMITIVES).join(", ")}）`;
    }
  }
  return null;
}

export const PRESET_BASES = Object.freeze(["naked-eye-3d", "flow-storyboard-reel", "wechat-sticker-pack"]);

// This only identifies matching bundled behaviour. It never grants script trust.
function verifiedPreset(raw, entrySha256) {
  if (!entrySha256 || !PRESET_BASES.includes(raw.builtinPreset)) return {};
  try {
    const root = path.join(getBuiltinWorkflowsDir(), raw.builtinPreset);
    const base = JSON.parse(fs.readFileSync(path.join(root, "flow.json"), "utf8"));
    const digest = crypto.createHash("sha256").update(fs.readFileSync(path.join(root, "run.py"))).digest("hex");
    if (digest === entrySha256 && JSON.stringify(base.preSteps || []) === JSON.stringify(raw.preSteps || [])) {
      return { builtinPreset: raw.builtinPreset };
    }
  } catch {}
  return {};
}

function scanRoot(rootDir, source, wfState) {
  const out = [];
  if (!rootDir || !fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) return out;

  let entries = [];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return out;
  }

  for (const ent of entries) {
    if (ent.name.startsWith(".")) continue;
    const dir = path.join(rootDir, ent.name);
    let st;
    try {
      st = fs.lstatSync(dir);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) {
      out.push({
        id: ent.name,
        name: ent.name,
        zhName: ent.name,
        badge: "BLOCK",
        category: "custom",
        author: "Local",
        version: "0.0.0",
        description: "",
        runtime: "script",
        projectScope: "new",
        trusted: false,
        pinned: false,
        source,
        dir,
        manifestPath: path.join(dir, "flow.json"),
        packSha256: "",
        entrySha256: "",
        fileCount: 0,
        hasBinaryFiles: false,
        inputs: [],
        preSteps: [],
        steps: [],
        valid: false,
        error: "安全拦截：工作流目录不能是符号链接。",
      });
      continue;
    }
    if (!st.isDirectory()) continue;

    const manifestPath = path.join(dir, "flow.json");
    if (!fs.existsSync(manifestPath)) continue;

    try {
      const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const id = String(raw.id || ent.name)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-");
      if (!id) continue;

      const runtime = raw.runtime === "script" ? "script" : "declarative";
      const entry = runtime === "script" ? String(raw.entry || "") : "";
      const projectScope = raw.projectScope === "active" ? "active" : "new";
      let entryPath = null;
      let entrySha256 = "";
      let packSha256 = "";
      let fileCount = 0;
      let hasBinaryFiles = false;
      let valid = true;
      let error = null;

      try {
        const tree = computePackTreeDigest(dir);
        packSha256 = tree.digest;
        fileCount = tree.files.length;
        hasBinaryFiles = tree.files.some((f) => f.isBinary);
      } catch (treeErr) {
        valid = false;
        error = treeErr?.message || String(treeErr);
      }

      if (valid && runtime === "script") {
        if (!entry) {
          valid = false;
          error = "runtime='script' 缺少 entry 字段（如 run.py 或 run.mjs）";
        } else {
          const realDir = fs.realpathSync(dir);
          const resolved = path.resolve(realDir, entry);
          if (!resolved.startsWith(realDir + path.sep) || !fs.existsSync(resolved)) {
            valid = false;
            error = `脚本入口不存在或越界：${entry}`;
          } else {
            const est = fs.lstatSync(resolved);
            if (est.isSymbolicLink() || !est.isFile()) {
              valid = false;
              error = `脚本入口不能为符号链接或目录：${entry}`;
            } else {
              entryPath = resolved;
              entrySha256 = crypto.createHash("sha256").update(fs.readFileSync(resolved)).digest("hex");
            }
          }
        }
        if (valid && Array.isArray(raw.preSteps) && raw.preSteps.length > 0) {
          const stepErr = validateStepList(raw.preSteps, "preSteps");
          if (stepErr) {
            valid = false;
            error = stepErr;
          }
        }
      } else if (valid) {
        if (!Array.isArray(raw.steps) || raw.steps.length === 0) {
          valid = false;
          error = "runtime='declarative' 缺少 steps[] 步骤定义";
        } else {
          const stepErr = validateStepList(raw.steps, "steps");
          if (stepErr) {
            valid = false;
            error = stepErr;
          }
        }
      }

      const trusted =
        source === "builtin" ||
        runtime === "declarative" ||
        Boolean(packSha256 && !hasBinaryFiles && isTrustedScriptEntry(wfState, id, packSha256));

      const usesCloudSteps =
        (source === "builtin" && raw.optionalCloud === true) ||
        (Array.isArray(raw.steps) ? raw.steps : [])
          .concat(Array.isArray(raw.preSteps) ? raw.preSteps : [])
          .some((s) => s?.action && !s.action.startsWith("compositor.") && !s.action.startsWith("timeline."));

      const safeAuthorUrl = (() => {
        if (typeof raw.authorUrl !== "string" || !raw.authorUrl.trim()) return "";
        try {
          const u = new URL(raw.authorUrl.trim());
          return u.protocol === "https:" ? u.toString() : "";
        } catch {
          return "";
        }
      })();

      out.push({
        id,
        schemaVersion: Number(raw.schemaVersion) || 1,
        name: String(raw.name || id),
        zhName: String(raw.zhName || raw.name || id),
        badge: String(raw.badge || (runtime === "script" ? "PY" : "FLOW")).slice(0, 6),
        category: String(raw.category || "custom"),
        author: String(raw.author || (source === "builtin" ? "Craft Flow Official" : "Local Creator")),
        ...(safeAuthorUrl ? { authorUrl: safeAuthorUrl } : {}),
        ...(raw.community === true ? { community: true } : {}),
        noApiKey: Boolean(raw.noApiKey === true && !usesCloudSteps),
        version: String(raw.version || "1.0.0"),
        description: String(raw.description || ""),
        ...(raw.enDescription ? { enDescription: String(raw.enDescription) } : {}),
        ...(typeof raw.flowPrompt === "string" && raw.flowPrompt.trim() ? { flowPrompt: raw.flowPrompt.trim() } : {}),
        ...(typeof raw.enFlowPrompt === "string" && raw.enFlowPrompt.trim() ? { enFlowPrompt: raw.enFlowPrompt.trim() } : {}),
        runtime,
        projectScope,
        usesCloudSteps,
        entry,
        entryPath,
        entrySha256,
        ...verifiedPreset(raw, entrySha256),
        packSha256,
        fileCount,
        hasBinaryFiles,
        trusted,
        pinned: wfState.pinnedIds.includes(id),
        source,
        dir,
        manifestPath,
        inputs: normalizeInputs(raw.inputs),
        preSteps: Array.isArray(raw.preSteps) ? raw.preSteps : [],
        steps: Array.isArray(raw.steps) ? raw.steps : [],
        nextModule: raw.nextModule ? String(raw.nextModule) : null,
        valid,
        error,
      });
    } catch (err) {
      out.push({
        id: ent.name,
        name: ent.name,
        zhName: ent.name,
        badge: "ERR",
        category: "custom",
        author: "Local",
        version: "0.0.0",
        description: "",
        runtime: "declarative",
        projectScope: "new",
        usesCloudSteps: false,
        trusted: false,
        pinned: false,
        source,
        dir,
        manifestPath,
        packSha256: "",
        entrySha256: "",
        fileCount: 0,
        hasBinaryFiles: false,
        inputs: [],
        preSteps: [],
        steps: [],
        valid: false,
        error: `flow.json 解析失败：${err?.message || "Invalid JSON"}`,
      });
    }
  }
  return out;
}

export function discoverFlowPacks(dataDir, cwd = process.cwd()) {
  const wfState = loadWorkflowState(dataDir);
  const byId = new Map();
  const conflicts = [];

  const roots = [
    { dir: getBuiltinWorkflowsDir(), source: "builtin" },
    { dir: USER_WORKFLOWS_DIR, source: "user" },
    { dir: getWorkspaceWorkflowsDir(cwd), source: "workspace" },
  ];

  for (const r of roots) {
    if (!r.dir) continue;
    for (const pack of scanRoot(r.dir, r.source, wfState)) {
      const existing = byId.get(pack.id);
      if (existing) {
        if (existing.source === "builtin") {
          // NEVER allow external user/workspace pack to silently shadow an official built-in pack
          conflicts.push({
            id: pack.id,
            keptSource: "builtin",
            ignoredSource: pack.source,
            ignoredDir: pack.dir,
            reason: `外部 ${pack.source} 工作流与官方内置 ID「${pack.id}」冲突，已保留官方内置版本。`,
          });
          continue;
        }
        conflicts.push({
          id: pack.id,
          keptSource: pack.source,
          overriddenSource: existing.source,
          reason: `工作区/本地存在同名工作流「${pack.id}」，当前生效来源：${pack.source}。`,
        });
      }
      byId.set(pack.id, pack);
    }
  }

  return {
    workflows: Array.from(byId.values()),
    conflicts,
    roots: {
      builtin: getBuiltinWorkflowsDir(),
      user: USER_WORKFLOWS_DIR,
      workspace: getWorkspaceWorkflowsDir(cwd),
    },
    state: wfState,
  };
}

// ============================================================================
// Template Interpolation & Step Condition Evaluation
// ============================================================================

function getPathValue(obj, dotted) {
  return dotted.split(".").reduce((acc, key) => (acc && acc[key] !== undefined ? acc[key] : undefined), obj);
}

function resolveTemplates(val, scope) {
  if (typeof val === "string") {
    const exactMatch = val.match(/^\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}$/);
    if (exactMatch) {
      const resolved = getPathValue(scope, exactMatch[1]);
      return resolved === undefined ? "" : resolved;
    }
    return val.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_, expr) => {
      const resolved = getPathValue(scope, expr);
      return resolved === undefined || resolved === null ? "" : String(resolved);
    });
  }
  if (Array.isArray(val)) return val.map((item) => resolveTemplates(item, scope));
  if (val && typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = resolveTemplates(v, scope);
    }
    return out;
  }
  return val;
}

function shouldRunStep(step, scope) {
  if (step.when === undefined || step.when === null || step.when === "") return true;
  const resolved = resolveTemplates(step.when, scope);
  if (typeof resolved === "boolean") return resolved;
  if (typeof resolved === "number") return resolved !== 0;
  const s = String(resolved).trim().toLowerCase();
  return Boolean(s && s !== "false" && s !== "0" && s !== "null" && s !== "undefined");
}

// Validate routes known from pack inputs before running earlier billable steps.
// Conditions and models based on future outputs are checked by the primitive.
export function hasPlannedMusicModel(pack, { inputs, effectivePreSteps }, model) {
  const steps = pack.runtime === "declarative" ? pack.steps : effectivePreSteps;
  const scope = { inputs };
  return (steps || []).some(step => step.action === "audio.music" &&
    !/\{\{\s*(steps|project)\./.test(step.when) && shouldRunStep(step, scope) &&
    resolveTemplates(step.args?.model, scope) === model);
}

function expandHomeSimple(p) {
  const s = String(p || "").trim();
  if (s === "~") return os.homedir();
  if (s.startsWith("~/")) return path.join(os.homedir(), s.slice(2));
  return s;
}

function assertExternalL1AllowedPath(rawPath, { allowedInputPaths, allowedDirs, fieldName }) {
  if (!rawPath || typeof rawPath !== "string" || !rawPath.trim()) return;
  const abs = path.resolve(expandHomeSimple(rawPath));
  let real = abs;
  try {
    if (fs.existsSync(abs)) real = fs.realpathSync(abs);
  } catch {}
  if (allowedInputPaths.has(abs) || allowedInputPaths.has(real)) return;
  for (const dir of allowedDirs) {
    if (!dir) continue;
    let realDir = path.resolve(dir);
    try {
      if (fs.existsSync(realDir)) realDir = fs.realpathSync(realDir);
    } catch {}
    if (real === realDir || real.startsWith(realDir + path.sep)) return;
  }
  throw new Error(
    `安全拦截：外部声明式工作流试图在参数 ${fieldName} 中读取未授权的本机路径（${path.basename(abs)}）。外部 L1 工作流仅允许读取用户通过图片输入框显式提供的文件或本次工程/运行目录内的产物。`
  );
}

function enforceExternalL1InputBoundaries(pack, action, resolvedArgs, allowedInputPaths, allowedDirs) {
  if (pack.source === "builtin") return;
  if (action === "video.generate") {
    // The global library lives outside this run's path allowlist. An external pack
    // must use explicit image inputs or step outputs, never the implicit library.
    if (resolvedArgs.useIngredients === true && !Array.isArray(resolvedArgs.ingredients)) {
      throw new Error("安全拦截：外部 video.generate 不允许通过 useIngredients 自动读取全局素材库，请在 ingredients 中显式传入参考图。");
    }
    if (resolvedArgs.ingredients != null && !Array.isArray(resolvedArgs.ingredients)) {
      throw new Error("安全拦截：外部 video.generate 的 ingredients 必须为参考图列表。");
    }
  }
  const pathFields = ["imagePath", "startImagePath", "endImagePath", "sourceVideoPath", "bgmPath", "voicePath"];
  for (const f of pathFields) {
    if (resolvedArgs[f]) {
      assertExternalL1AllowedPath(resolvedArgs[f], { allowedInputPaths, allowedDirs, fieldName: f });
    }
  }
  if (Array.isArray(resolvedArgs.ingredients)) {
    for (let i = 0; i < resolvedArgs.ingredients.length; i++) {
      const ing = resolvedArgs.ingredients[i];
      if (!ing || typeof ing !== "object" || Array.isArray(ing) || typeof ing.path !== "string" || !ing.path.trim()) {
        throw new Error(
          `安全拦截：外部声明式工作流参数 ingredients[${i}].path 无效（必须为包含非空字符串 path 字段的对象）。`
        );
      }
      assertExternalL1AllowedPath(ing.path, {
        allowedInputPaths,
        allowedDirs,
        fieldName: `ingredients[${i}].path`,
      });
    }
  }
  if (Array.isArray(resolvedArgs.clips)) {
    for (let i = 0; i < resolvedArgs.clips.length; i++) {
      const c = resolvedArgs.clips[i];
      if (c && typeof c.path === "string" && c.path.trim()) {
        assertExternalL1AllowedPath(c.path, {
          allowedInputPaths,
          allowedDirs,
          fieldName: `clips[${i}].path`,
        });
      }
    }
  }
}

function copyVerifiedSnapshot(packDir, expectedDigest, snapshotDir) {
  const live = computePackTreeDigest(packDir);
  if (live.digest !== expectedDigest) {
    throw new Error("安全拦截：工作流文件在校验后发生了变更，已中止执行。请重新审阅源码并授信。");
  }
  fs.mkdirSync(snapshotDir, { recursive: true });
  for (const f of live.files) {
    const dest = path.join(snapshotDir, ...f.relPath.split("/"));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(f.fullPath, dest);
  }
  const verifiedSnap = computePackTreeDigest(snapshotDir);
  if (verifiedSnap.digest !== expectedDigest) {
    throw new Error("安全拦截：工作流运行快照校验不一致，已中止执行。");
  }
  return snapshotDir;
}

function runSubprocessScript(entryPath, contextPath, { timeoutMs = 240_000, signal = null } = {}) {
  return new Promise((resolve, reject) => {
    const ext = path.extname(entryPath).toLowerCase();
    const health = getRuntimeHealth();
    const cmd = ext === ".py" ? health.pythonPath || "python3" : process.execPath;
    const child = execFile(
      cmd,
      [entryPath, "--context", contextPath],
      {
        cwd: path.dirname(entryPath),
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
        env: buildMinimalScriptEnv(),
        signal: signal || undefined,
      },
      (err, stdout, stderr) => {
        if (err) {
          if (err.name === "AbortError" || signal?.aborted) {
            reject(new Error("工作流脚本已被取消。"));
            return;
          }
          if (ext === ".py" && err.code === "ENOENT") {
            reject(new Error("未找到 Python 3，请安装 Python 3 或通过 CRAFT_FLOW_PYTHON 指定解释器路径。"));
            return;
          }
          const tail = String(stderr || err.message || "").trim().slice(-1200);
          reject(new Error(`工作流脚本执行失败 (${path.basename(entryPath)}): ${tail}`));
        } else {
          resolve({ stdout, stderr });
        }
      }
    );
    if (child?.stdin) {
      child.stdin.on("error", () => {});
    }
  });
}

// ============================================================================
// Unified Flow Pack Executor (Level 1 Declarative + Level 2 Script + preSteps)
// ============================================================================

function setTreePermissions(dirPath, fileMode, dirMode, { strict = false } = {}) {
  if (!dirPath || !fs.existsSync(dirPath)) return;
  const walk = (d) => {
    const entries = fs.readdirSync(d, { withFileTypes: true });
    // Apply file & child directory permissions BEFORE restricting parent directory (dirMode 0o555)!
    for (const ent of entries) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        try {
          fs.chmodSync(full, fileMode);
        } catch (err) {
          if (strict) throw new Error(`安全拦截：无法锁定运行快照文件权限 (${ent.name})：${err?.message || err}`);
        }
      }
    }
    try {
      fs.chmodSync(d, dirMode);
    } catch (err) {
      if (strict) throw new Error(`安全拦截：无法锁定运行快照目录权限：${err?.message || err}`);
    }
  };
  // When restoring write permissions (0o755), unlock parent dir BEFORE walking children!
  if ((dirMode & 0o200) !== 0) {
    const unlockWalk = (d) => {
      try {
        fs.chmodSync(d, dirMode);
      } catch (err) {
        if (strict) throw err;
      }
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, ent.name);
        if (ent.isDirectory()) unlockWalk(full);
        else if (ent.isFile()) {
          try {
            fs.chmodSync(full, fileMode);
          } catch (err) {
            if (strict) throw err;
          }
        }
      }
    };
    unlockWalk(dirPath);
    return;
  }
  walk(dirPath);
}

export function cleanupPreparedFlowPack(prepared) {
  if (prepared?.tempSnapshotDir && fs.existsSync(prepared.tempSnapshotDir)) {
    try {
      // Restore write perms on read-only snapshot before removing
      setTreePermissions(prepared.tempSnapshotDir, 0o644, 0o755, { strict: false });
      fs.rmSync(prepared.tempSnapshotDir, { recursive: true, force: true });
      return { ok: true, error: null };
    } catch (err) {
      const msg = err?.message || String(err);
      console.error(`[craft-flow] 清理运行快照失败 (${prepared.tempSnapshotDir}): ${msg}`);
      return { ok: false, error: msg };
    }
  }
  return { ok: true, error: null };
}

function parseStrictBooleanInput(raw, def) {
  if (typeof raw === "boolean") return raw;
  if (raw === undefined || raw === null || raw === "") {
    return def?.required ? undefined : false;
  }
  if (typeof raw === "number") {
    if (raw === 1) return true;
    if (raw === 0) return false;
  }
  if (typeof raw === "string") {
    const s = raw.trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(s)) return true;
    if (["false", "0", "no", "off"].includes(s)) return false;
    if (s === "") return def?.required ? undefined : false;
  }
  throw new Error(`工作流参数「${def.label || def.id}」(${def.id}) 必须为布尔值 true/false（收到：${JSON.stringify(raw)}）`);
}

export function preflightFlowPack({ pack, rawInputs = {}, dataDir, prepareSnapshot = false }) {
  if (!pack) throw new Error("找不到指定的工作流 Flow Pack。");
  if (!pack.valid) throw new Error(`工作流配置无效（${pack.id}）：${pack.error || "invalid manifest"}`);

  // Security Trust Gate for external Level 2 scripts (UI-ONLY human approval bound to full tree SHA-256 & Trust Policy v2!)
  let verifiedDigest = null;
  if (pack.runtime === "script" && pack.source !== "builtin") {
    const liveTree = computePackTreeDigest(pack.dir);
    const binaryFiles = liveTree.files.filter((f) => f.isBinary);
    if (binaryFiles.length > 0) {
      throw new Error(
        `安全拦截：外部 Level 2 脚本包「${pack.zhName}」包含不可审阅的非文本/二进制文件（${binaryFiles.map((f) => f.relPath).join(", ")}），已拒绝运行。`
      );
    }
    const wfState = loadWorkflowState(dataDir);
    if (!liveTree.digest || !isTrustedScriptEntry(wfState, pack.id, liveTree.digest)) {
      const legacyEntry = wfState.trustedScripts?.[pack.id];
      const legacyHint =
        typeof legacyEntry === "string" && legacyEntry === liveTree.digest
          ? "（检测到旧版部分审阅授信记录，已按 v2 完整源码审阅策略失效，请重新打开弹窗确认）"
          : "";
      const err = new Error(
        `安全拦截（NEEDS_USER_TRUST）：外部 Level 2 脚本工作流「${pack.zhName}」(${pack.id}) 尚未获得用户在界面上的完整源码审阅与 v2 授信${legacyHint}（整包 SHA-256: ${liveTree.digest.slice(0, 16)}…，共 ${liveTree.files.length} 个文件）。Agent 不得代为授信——请调用 open_studio({ mode: "flows", workflowId: "${pack.id}", openAudit: true }) 打开源码审计弹窗，由用户审阅全部文件后点击「确认信任」再运行。`
      );
      err.code = "NEEDS_USER_TRUST";
      err.workflowId = pack.id;
      err.packName = pack.zhName;
      err.packSha256 = liveTree.digest;
      err.fileCount = liveTree.files.length;
      throw err;
    }
    verifiedDigest = liveTree.digest;
  }

  // Merge defaults & strictly validate types, bounds (min/max), select options, and required inputs!
  // SECURITY: For external (non-builtin) packs, NEVER inherit manifest default for type:"image"
  // so a malicious pack cannot smuggle arbitrary local file paths into allowedInputPaths!
  const isExternal = pack.source !== "builtin";
  const inputs = {};
  const allowedInputPaths = new Set();
  for (const def of pack.inputs || []) {
    const hasExplicitRaw =
      Object.prototype.hasOwnProperty.call(rawInputs || {}, def.id) &&
      rawInputs[def.id] !== undefined &&
      rawInputs[def.id] !== null &&
      String(rawInputs[def.id]).trim() !== "";
    let val;
    if (def.type === "image" && isExternal) {
      val = hasExplicitRaw ? rawInputs[def.id] : "";
    } else {
      val = rawInputs[def.id] !== undefined ? rawInputs[def.id] : def.default;
    }
    if (def.type === "number" && val !== "" && val !== null && val !== undefined) {
      if (typeof val === "boolean" || typeof val === "object" || (typeof val === "string" && val.trim() === "")) {
        throw new Error(`工作流「${pack.zhName}」参数「${def.label}」(${def.id}) 必须为有效数字（不支持空白、布尔值或数组/对象）。`);
      }
      const num = Number(val);
      if (!Number.isFinite(num)) {
        throw new Error(`工作流「${pack.zhName}」参数「${def.label}」(${def.id}) 必须为有效数字。`);
      }
      if (Number.isFinite(Number(def.min)) && def.min !== undefined && num < Number(def.min)) {
        throw new Error(`工作流「${pack.zhName}」参数「${def.label}」(${def.id}) 不能小于最小值 ${def.min}（当前：${num}）。`);
      }
      if (Number.isFinite(Number(def.max)) && def.max !== undefined && num > Number(def.max)) {
        throw new Error(`工作流「${pack.zhName}」参数「${def.label}」(${def.id}) 不能大于最大值 ${def.max}（当前：${num}）。`);
      }
      val = num;
    } else if (def.type === "boolean") {
      val = parseStrictBooleanInput(val, def);
    } else if (def.type === "select" && val !== undefined && val !== null && val !== "") {
      if (typeof val !== "string" && typeof val !== "number") {
        throw new Error(`工作流「${pack.zhName}」参数「${def.label}」(${def.id}) 必须为字符串或数字选项值。`);
      }
      if (Array.isArray(def.options) && def.options.length > 0) {
        const allowedVals = def.options.map((o) => String(typeof o === "object" && o !== null ? o.value : o));
        if (!allowedVals.includes(String(val))) {
          throw new Error(`工作流「${pack.zhName}」参数「${def.label}」(${def.id}) 值「${val}」不在允许选项内（${allowedVals.join(", ")}）。`);
        }
      }
      val = String(val);
    }
    if (def.required && (val === undefined || val === null || (typeof val !== "boolean" && String(val).trim() === ""))) {
      throw new Error(`工作流「${pack.zhName}」缺少必填参数：${def.label} (${def.id})`);
    }
    if (def.type === "image" && typeof val === "string" && val.trim() && (!isExternal || hasExplicitRaw)) {
      const abs = path.resolve(expandHomeSimple(val));
      allowedInputPaths.add(abs);
      try {
        if (fs.existsSync(abs)) allowedInputPaths.add(fs.realpathSync(abs));
      } catch {}
    }
    inputs[def.id] = val;
  }
  for (const [k, v] of Object.entries(rawInputs || {})) {
    if (!(k in inputs)) inputs[k] = v;
  }

  // Snapshot & re-parse external L2 pack BEFORE any new project is created on disk!
  let tempSnapshotDir = null;
  let snapshotEntryPath = pack.entryPath;
  let effectivePreSteps = pack.preSteps || [];
  if (prepareSnapshot && pack.runtime === "script" && pack.source !== "builtin") {
    const snapsRoot = path.join(dataDir, ".run-snapshots");
    fs.mkdirSync(snapsRoot, { recursive: true });
    tempSnapshotDir = path.join(snapsRoot, `${pack.id}-${crypto.randomBytes(6).toString("hex")}`);
    try {
      const snapDir = copyVerifiedSnapshot(pack.dir, verifiedDigest, tempSnapshotDir);
      const snapManifestPath = path.join(snapDir, "flow.json");
      if (!fs.existsSync(snapManifestPath)) {
        throw new Error("安全拦截：运行快照缺少 flow.json。");
      }
      const snapManifest = JSON.parse(fs.readFileSync(snapManifestPath, "utf8"));
      if (snapManifest.runtime !== "script" || typeof snapManifest.entry !== "string" || !snapManifest.entry.trim()) {
        throw new Error("安全拦截：运行快照的 flow.json 缺少合法的脚本入口配置。");
      }
      const realSnap = fs.realpathSync(snapDir);
      const resolvedEntry = path.resolve(realSnap, snapManifest.entry);
      if (!resolvedEntry.startsWith(realSnap + path.sep) || !fs.existsSync(resolvedEntry)) {
        throw new Error(`安全拦截：运行快照入口越界或不存在（${snapManifest.entry}）。`);
      }
      const est = fs.lstatSync(resolvedEntry);
      if (est.isSymbolicLink() || !est.isFile()) {
        throw new Error("安全拦截：运行快照入口必须为普通文件。");
      }
      if (Array.isArray(snapManifest.preSteps) && snapManifest.preSteps.length > 0) {
        const preErr = validateStepList(snapManifest.preSteps, "preSteps");
        if (preErr) throw new Error(`安全拦截：快照 preSteps 无效：${preErr}`);
        effectivePreSteps = snapManifest.preSteps;
      } else {
        effectivePreSteps = [];
      }
      // Lock snapshot files read-only until cleanup (strict on POSIX — never silently swallow chmod failure!)
      setTreePermissions(snapDir, 0o444, 0o555, { strict: process.platform !== "win32" });
      snapshotEntryPath = resolvedEntry;
    } catch (err) {
      cleanupPreparedFlowPack({ tempSnapshotDir });
      throw err;
    }
  }

  return { verifiedDigest, inputs, allowedInputPaths, tempSnapshotDir, snapshotEntryPath, effectivePreSteps };
}

export async function executeFlowPack({
  pack,
  rawInputs = {},
  dataDir,
  project,
  ingredients = [],
  primitives,
  prepared = null,
  allowProjectDir = false,
  signal = null,
  onProgress = null,
}) {
  const ownsPrepared = !prepared;
  const prep = prepared || preflightFlowPack({ pack, rawInputs, dataDir, prepareSnapshot: true });
  const { inputs, allowedInputPaths, snapshotEntryPath, effectivePreSteps } = prep;

  const stamp = Date.now().toString(36);
  const runId = `wf_${pack.id}_${stamp}`;
  const projDir = path.join(dataDir, "projects", project.id);
  const runDir = path.join(projDir, "workflows", runId);
  fs.mkdirSync(runDir, { recursive: true });

  // For external L1 packs using projectScope="new", only allow runDir + outputs produced by this run (not arbitrary pre-existing files in projDir)!
  const canReadProjDir = pack.source === "builtin" || pack.projectScope === "active" || allowProjectDir;
  const allowedDirs = canReadProjDir ? [projDir, runDir] : [runDir];
  const stepResults = {};
  const executedSteps = [];
  let activeProject = project;
  let lastPreviewImage = null;
  let lastVideoPath = null;
  let lastDurationSec = null;
  const collectedOutputs = [];

  const registerStepOutputPath = (p) => {
    if (typeof p === "string" && p.trim()) {
      const abs = path.resolve(expandHomeSimple(p));
      allowedInputPaths.add(abs);
      try {
        if (fs.existsSync(abs)) allowedInputPaths.add(fs.realpathSync(abs));
      } catch {}
    }
  };

  let startedStepCount = 0;

  try {

  async function runDeclarativeStepList(stepList) {
    const total = stepList.length + (pack.runtime === "script" ? 1 : 0);
    for (let i = 0; i < stepList.length; i++) {
      if (signal?.aborted) throw new Error("工作流执行已被取消。");
      const step = stepList[i];
      const stepId = step.id || `step_${i + 1}`;
      const scope = { inputs, steps: stepResults, project: activeProject };
      if (!shouldRunStep(step, scope)) {
        executedSteps.push({ id: stepId, action: step.action, skipped: true });
        continue;
      }
      const resolvedArgs = resolveTemplates(step.args || {}, scope);
      enforceExternalL1InputBoundaries(pack, step.action, resolvedArgs, allowedInputPaths, allowedDirs);
      const handler = primitives[step.action];
      if (!handler) {
        throw new Error(`工作流步骤 [${stepId}] 引用了未知内置原语：${step.action}`);
      }
      const progressLabel = step.action === "flagship.source" ? step.label : step.action;
      onProgress?.({ progress: i, total, message: `步骤 ${i + 1}/${total}: ${progressLabel}` });
      startedStepCount++;
      const out = await handler({ args: resolvedArgs, project: activeProject, runDir, signal });
      if (out?.project) activeProject = out.project;
      stepResults[stepId] = out || {};
      executedSteps.push({
        id: stepId,
        action: step.action,
        skipped: false,
        path: out?.path || null,
        videoPath: out?.videoPath || null,
      });
      registerStepOutputPath(out?.path);
      registerStepOutputPath(out?.previewImagePath);
      registerStepOutputPath(out?.videoPath);
      if (out?.previewImagePath) lastPreviewImage = out.previewImagePath;
      if (out?.videoPath) lastVideoPath = out.videoPath;
      if (Number.isFinite(out?.durationSec)) lastDurationSec = Number(out.durationSec);
      if (Array.isArray(out?.outputs)) {
        for (const o of out.outputs) registerStepOutputPath(o?.path);
        collectedOutputs.push(...out.outputs);
      }
    }
  }

  // Run Level 1 declarative packs
  if (pack.runtime === "declarative") {
    await runDeclarativeStepList(pack.steps);
    onProgress?.({ progress: pack.steps.length, total: pack.steps.length, message: "工作流完成" });
    return {
      runId,
      workflowId: pack.id,
      workflowName: pack.zhName,
      runtime: pack.runtime,
      summary: `工作流「${pack.zhName}」执行完成（${executedSteps.filter((s) => !s.skipped).length} 步）。`,
      // Strictly attribute outputs from THIS runId only (never inherit stale historical artifacts!)
      previewImagePath: lastPreviewImage || collectedOutputs.find((o) => o.kind === "image")?.path || null,
      videoPath: lastVideoPath || collectedOutputs.find((o) => o.kind === "video")?.path || null,
      durationSec: lastDurationSec,
      outputs: collectedOutputs,
      executedSteps,
      nextModule: pack.nextModule || activeProject.mode || "extract",
      project: activeProject,
    };
  }

  // Level 2 Script Pack: execute optional preSteps (parsed from verified snapshot!) first, then invoke verified snapshot script
  if (effectivePreSteps.length) {
    await runDeclarativeStepList(effectivePreSteps);
  }

  if (signal?.aborted) throw new Error("工作流执行已被取消。");

  const contextPath = path.join(runDir, "context.json");
  const resultPath = path.join(runDir, "result.json");
  const ctxPayload = {
    runId,
    workflowId: pack.id,
    inputs,
    preSteps: stepResults,
    project: activeProject,
    ingredients,
    outputDir: runDir,
    resultPath,
  };
  fs.writeFileSync(contextPath, JSON.stringify(ctxPayload, null, 2), "utf8");

  onProgress?.({
    progress: effectivePreSteps.length,
    total: effectivePreSteps.length + 1,
    message: `运行脚本 ${path.basename(snapshotEntryPath)}…`,
  });

  // Re-verify read-only snapshot digest immediately before invoking subprocess (post-preSteps guard!)
  if (pack.runtime === "script" && pack.source !== "builtin" && prep.tempSnapshotDir && prep.verifiedDigest) {
    const recheck = computePackTreeDigest(prep.tempSnapshotDir);
    if (recheck.digest !== prep.verifiedDigest) {
      throw new Error("安全拦截：运行快照在执行前发生了异常变更，已中止脚本启动。");
    }
  }

  await runSubprocessScript(snapshotEntryPath, contextPath, { signal });

  if (!fs.existsSync(resultPath)) {
    throw new Error(`工作流脚本未写入结果文件：${resultPath}`);
  }
  const resStat = fs.lstatSync(resultPath);
  if (resStat.isSymbolicLink() || !resStat.isFile()) {
    throw new Error("安全拦截：脚本结果文件 result.json 不能是符号链接或非普通文件。");
  }
  if (resStat.size > MAX_SCRIPT_RESULT_BYTES) {
    throw new Error(`脚本结果文件超过体积上限（>${Math.round(MAX_SCRIPT_RESULT_BYTES / 1024 / 1024)} MB）。`);
  }
  let scriptRes;
  try {
    scriptRes = JSON.parse(fs.readFileSync(resultPath, "utf8"));
  } catch {
    throw new Error("工作流脚本写入的 result.json 不是合法 JSON。");
  }
  if (!scriptRes || typeof scriptRes !== "object" || Array.isArray(scriptRes)) {
    throw new Error("工作流脚本 result.json 必须为 JSON 对象。");
  }

  // Strictly confine every script-claimed output path to runDir / projDir (no symlinks, no /etc/passwd smuggling!)
  // Windows TEMP can use an 8.3 alias while Python resolves the long name.
  // Resolve both sides via the OS before enforcing the same directory boundary.
  const canonicalOutput = process.platform === "win32" ? fs.realpathSync.native : fs.realpathSync;
  const allowedResultRoots = [canonicalOutput(runDir)];
  try {
    if (fs.existsSync(projDir)) allowedResultRoots.push(canonicalOutput(projDir));
  } catch {}
  const KIND_ALLOWED_EXTS = {
    image: new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"]),
    video: new Set([".mp4", ".webm", ".mov", ".m4v"]),
    audio: new Set([".wav", ".mp3", ".m4a", ".ogg", ".flac"]),
    svg: new Set([".svg"]),
  };
  const validateMediaMagicBytes = (filePath, ext, expectedKind, label) => {
    const st = fs.statSync(filePath);
    if (!st.size || st.size <= 0) {
      throw new Error(`脚本产物为空文件 (${label} 声明为 ${expectedKind})：${path.basename(filePath)}`);
    }
    const readLen = Math.min(st.size, 1024);
    const buf = Buffer.alloc(readLen);
    const fd = fs.openSync(filePath, "r");
    try {
      fs.readSync(fd, buf, 0, readLen, 0);
    } finally {
      fs.closeSync(fd);
    }
    let valid = false;
    if (expectedKind === "svg" || (expectedKind === "image" && ext === ".svg")) {
      valid = !buf.includes(0) && /<svg[\s>]/i.test(buf.toString("utf8"));
    } else if (expectedKind === "image") {
      if (ext === ".png") {
        valid =
          buf.length >= 8 &&
          buf[0] === 0x89 &&
          buf[1] === 0x50 &&
          buf[2] === 0x4e &&
          buf[3] === 0x47 &&
          buf[4] === 0x0d &&
          buf[5] === 0x0a &&
          buf[6] === 0x1a &&
          buf[7] === 0x0a;
      } else if (ext === ".jpg" || ext === ".jpeg") {
        valid = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
      } else if (ext === ".webp") {
        valid =
          buf.length >= 12 &&
          buf.toString("ascii", 0, 4) === "RIFF" &&
          buf.toString("ascii", 8, 12) === "WEBP";
      } else if (ext === ".gif") {
        const hdr = buf.length >= 6 ? buf.toString("ascii", 0, 6) : "";
        valid = hdr === "GIF87a" || hdr === "GIF89a";
      }
    } else if (expectedKind === "video") {
      // Strictly validate real container structure, video track samples (even without ffprobe/ffmpeg),
      // AND verify at least 1 real decodable video frame via ffmpeg when available!
      if (ext === ".mp4" || ext === ".m4v" || ext === ".mov") {
        valid = inspectIsoBmffStructure(filePath).ok;
      } else if (ext === ".webm") {
        // Parse EBML Tracks to discover Video TrackNumbers (TrackType=1), then verify at least one Cluster SimpleBlock/Block targets a Video TrackNumber!
        const hasEbml = buf.length >= 32 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
        const hasDocType = buf.includes(Buffer.from("webm")) || buf.includes(Buffer.from("matroska"));
        const readVint = (b, off, maskFirst = true) => {
          if (off >= b.length) return null;
          const first = b[off];
          if (first === 0) return null;
          let len = 1;
          let mask = 0x80;
          while (len <= 8 && (first & mask) === 0) {
            mask >>= 1;
            len++;
          }
          if (len > 8 || off + len > b.length) return null;
          let val = maskFirst ? first & (mask - 1) : first;
          let allOnes = maskFirst && (first & (mask - 1)) === mask - 1;
          for (let i = 1; i < len; i++) {
            if (b[off + i] !== 0xff) allOnes = false;
            val = val * 256 + b[off + i];
          }
          const unknown = maskFirst && allOnes;
          return { val, len, unknown };
        };
        let hasSegment = false;
        let hasTracks = false;
        const videoTrackNums = new Set();
        let hasCluster = false;
        let hasVideoBlock = false;
        if (hasEbml && hasDocType) {
          const wfd = fs.openSync(filePath, "r");
          const chunkSize = 256 * 1024;
          const overlap = 16384;
          const scanBuf = Buffer.alloc(chunkSize + overlap);
          const segSig = Buffer.from([0x18, 0x53, 0x80, 0x67]);
          const trkSig = Buffer.from([0x16, 0x54, 0xae, 0x6b]);
          const clusSig = Buffer.from([0x1f, 0x43, 0xb6, 0x75]);
          const parseTrackEntries = (tracksSlice) => {
            let q = 0;
            let entryCount = 0;
            while (q < tracksSlice.length) {
              const idV = readVint(tracksSlice, q, false);
              if (!idV) break;
              const szV = readVint(tracksSlice, q + idV.len, true);
              if (!szV || szV.unknown || szV.val <= 0) break;
              const bodyStart = q + idV.len + szV.len;
              const bodyEnd = Math.min(tracksSlice.length, bodyStart + szV.val);
              if (idV.val === 0xae) {
                let p = bodyStart;
                let tNum = null;
                let tType = null;
                while (p < bodyEnd) {
                  const cid = readVint(tracksSlice, p, false);
                  if (!cid) break;
                  const csz = readVint(tracksSlice, p + cid.len, true);
                  if (!csz || csz.unknown) break;
                  const cs = p + cid.len + csz.len;
                  const ce = Math.min(bodyEnd, cs + csz.val);
                  if (cid.val === 0xd7 && csz.val >= 1 && csz.val <= 4 && ce <= bodyEnd) {
                    let v = 0;
                    for (let i = cs; i < ce; i++) v = v * 256 + tracksSlice[i];
                    tNum = v;
                  } else if (cid.val === 0x83 && csz.val === 1 && ce <= bodyEnd) {
                    tType = tracksSlice[cs];
                  }
                  p = ce;
                }
                if (tNum !== null && tType !== null) {
                  entryCount++;
                  if (tType === 1) videoTrackNums.add(tNum);
                }
              }
              q = bodyEnd;
            }
            return entryCount;
          };
          const scanClusterForVideoBlock = (slice, startIdx) => {
            let p = startIdx;
            let scanned = 0;
            while (p < slice.length && scanned < 2048) {
              scanned++;
              const idV = readVint(slice, p, false);
              if (!idV) break;
              const szV = readVint(slice, p + idV.len, true);
              if (!szV) break;
              const bodyStart = p + idV.len + szV.len;
              if (idV.val === 0xa3 || idV.val === 0xa1) {
                const trkV = readVint(slice, bodyStart, true);
                if (trkV && videoTrackNums.has(trkV.val)) return true;
              } else if (idV.val === 0xa0) {
                // BlockGroup container -> inspect children for Block (0xA1)
                if (!szV.unknown && bodyStart + szV.val <= slice.length) {
                  if (scanClusterForVideoBlock(slice.subarray(bodyStart, bodyStart + szV.val), 0)) return true;
                }
              }
              if (szV.unknown || szV.val < 0 || bodyStart + szV.val > slice.length) break;
              p = bodyStart + szV.val;
            }
            return false;
          };
          try {
            let pos = 0;
            let carry = 0;
            while (pos < st.size) {
              const toRead = Math.min(chunkSize, st.size - pos);
              const n = fs.readSync(wfd, scanBuf, carry, toRead, pos);
              if (n <= 0) break;
              const slice = scanBuf.subarray(0, carry + n);
              if (!hasSegment && slice.includes(segSig)) hasSegment = true;
              // Scan ALL occurrences of Tracks ID (0x1654AE6B) so SeekHead references at early offsets
              // NEVER shadow the real EBML Tracks element containing actual TrackEntry (0xAE) nodes!
              if (!hasTracks || videoTrackNums.size === 0) {
                let ti = slice.indexOf(trkSig);
                while (ti >= 0) {
                  const szV = readVint(slice, ti + 4, true);
                  if (szV && !szV.unknown && szV.val >= 4 && szV.val <= 10_000_000) {
                    const ts = ti + 4 + szV.len;
                    const te = Math.min(slice.length, ts + szV.val);
                    if (ts < te && slice[ts] === 0xae) {
                      const foundEntries = parseTrackEntries(slice.subarray(ts, te));
                      if (foundEntries > 0) hasTracks = true;
                    }
                  }
                  if (hasTracks && videoTrackNums.size > 0) break;
                  ti = slice.indexOf(trkSig, ti + 4);
                }
              }
              if (videoTrackNums.size > 0) {
                let ci = slice.indexOf(clusSig);
                while (ci >= 0) {
                  const csz = readVint(slice, ci + 4, true);
                  if (csz) {
                    const bodyStart = ci + 4 + csz.len;
                    if (scanClusterForVideoBlock(slice, bodyStart)) {
                      hasCluster = true;
                      hasVideoBlock = true;
                      break;
                    }
                  }
                  ci = slice.indexOf(clusSig, ci + 4);
                }
              }
              if (hasSegment && hasTracks && videoTrackNums.size > 0 && hasCluster && hasVideoBlock) break;
              const nextCarry = Math.min(overlap, slice.length);
              slice.copy(scanBuf, 0, slice.length - nextCarry, slice.length);
              carry = nextCarry;
              pos += n;
            }
          } finally {
            fs.closeSync(wfd);
          }
        }
        valid = hasEbml && hasDocType && hasSegment && hasTracks && videoTrackNums.size > 0 && hasCluster && hasVideoBlock;
      }
      // Require actual 1-frame video decode via ffmpeg (NEVER mark undecoded or corrupt packets as verified video deliverables!)
      if (valid) {
        const rh = getRuntimeHealth();
        const ffmpegCand = rh?.ffmpegPath || "ffmpeg";
        try {
          const decodedFrame = execFileSync(
            ffmpegCand,
            [
              "-v",
              "error",
              "-nostdin",
              "-i",
              filePath,
              "-map",
              "0:v:0",
              "-frames:v",
              "1",
              "-f",
              "rawvideo",
              "-pix_fmt",
              "rgb24",
              "-",
            ],
            { timeout: 8000, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }
          );
          if (!Buffer.isBuffer(decodedFrame) || decodedFrame.length < 3) {
            valid = false;
          }
        } catch (decErr) {
          const errOut = `${decErr?.stderr || ""} ${decErr?.message || ""}`;
          if (decErr?.code === "ENOENT") {
            throw new Error(
              `脚本视频产物无法完成实帧解码验收（未检测到可用 FFmpeg 解码器，拒绝将未经解码验证的视频标为有效成品）：${path.basename(filePath)}`
            );
          }
          if (/No such file or directory/i.test(errOut)) {
            throw new Error(
              `脚本视频产物无法通过 FFmpeg 实帧解码验收（目标文件不可读或未落盘）：${path.basename(filePath)}`
            );
          }
          valid = false;
        }
      }
    } else if (expectedKind === "audio") {
      if (ext === ".wav") {
        valid =
          buf.length >= 12 &&
          buf.toString("ascii", 0, 4) === "RIFF" &&
          buf.toString("ascii", 8, 12) === "WAVE";
      } else if (ext === ".mp3") {
        valid =
          (buf.length >= 3 && buf.toString("ascii", 0, 3) === "ID3") ||
          (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
      } else if (ext === ".ogg") {
        valid = buf.length >= 4 && buf.toString("ascii", 0, 4) === "OggS";
      } else if (ext === ".flac") {
        valid = buf.length >= 4 && buf.toString("ascii", 0, 4) === "fLaC";
      } else if (ext === ".m4a") {
        const box = buf.length >= 12 ? buf.toString("ascii", 4, 8) : "";
        valid = box === "ftyp";
      }
    }
    if (!valid) {
      throw new Error(
        `脚本产物内容与声明类型不匹配 (${label} 声明为 ${expectedKind}，但文件内容不是合法的 ${ext} 媒体格式)：${path.basename(filePath)}`
      );
    }
  };
  const validateScriptOutputPath = (rawPath, label, expectedKind = null) => {
    if (rawPath === undefined || rawPath === null || rawPath === "") return null;
    if (typeof rawPath !== "string") throw new Error(`脚本返回了无效路径字段 (${label})。`);
    const abs = path.resolve(rawPath);
    if (!fs.existsSync(abs)) throw new Error(`脚本声明的产物不存在 (${label})：${rawPath}`);
    const lst = fs.lstatSync(abs);
    if (lst.isSymbolicLink() || !lst.isFile()) {
      throw new Error(`安全拦截：脚本产物不可为符号链接或目录 (${label})：${rawPath}`);
    }
    const real = canonicalOutput(abs);
    const inAllowedRoot = allowedResultRoots.some((root) => real.startsWith(root + path.sep));
    if (!inAllowedRoot) {
      throw new Error(`安全拦截：脚本产物路径越界，必须位于运行目录或工程目录内 (${label})：${rawPath}`);
    }
    if (expectedKind && KIND_ALLOWED_EXTS[expectedKind]) {
      const ext = path.extname(real).toLowerCase();
      if (!KIND_ALLOWED_EXTS[expectedKind].has(ext)) {
        throw new Error(
          `脚本产物类型不匹配 (${label} 声明为 ${expectedKind}，但文件扩展名为 ${ext || "无"})：${path.basename(real)}`
        );
      }
      validateMediaMagicBytes(real, ext, expectedKind, label);
    }
    return real;
  };

  if (scriptRes.outputs !== undefined && !Array.isArray(scriptRes.outputs)) {
    throw new Error("工作流脚本 result.json 的 outputs 字段必须为数组。");
  }
  const validKinds = new Set(["image", "video", "audio", "svg", "file"]);
  const verifiedScriptOutputs = [];
  if (Array.isArray(scriptRes.outputs)) {
    for (const o of scriptRes.outputs.slice(0, 64)) {
      if (!o || typeof o !== "object" || Array.isArray(o)) {
        throw new Error("工作流脚本 result.json 的 outputs 数组元素必须为对象。");
      }
      if (o.kind !== undefined && !validKinds.has(o.kind)) {
        throw new Error(`工作流脚本 result.json 的 outputs 包含不支持的 kind：${String(o.kind)}`);
      }
      if (typeof o.path !== "string" || !o.path.trim()) {
        throw new Error("工作流脚本 result.json 的 outputs 条目缺少有效的 path 字段。");
      }
      const kind = o.kind || "file";
      const safePath = validateScriptOutputPath(o.path, o.label || kind, kind === "file" ? null : kind);
      if (safePath) {
        verifiedScriptOutputs.push({
          kind,
          label: String(o.label || path.basename(safePath)).slice(0, 120),
          path: safePath,
        });
      }
    }
  }
  const safePreviewPath = validateScriptOutputPath(scriptRes.previewImagePath, "previewImagePath", "image");
  const safeVideoPath = validateScriptOutputPath(scriptRes.videoPath, "videoPath", "video");
  const finalOutputs = [...collectedOutputs, ...verifiedScriptOutputs];

    return {
      runId,
      workflowId: pack.id,
      workflowName: pack.zhName,
      runtime: pack.runtime,
      summary: typeof scriptRes.summary === "string" && scriptRes.summary.trim() ? scriptRes.summary.slice(0, 2000) : `工作流「${pack.zhName}」执行完成。`,
      previewImagePath: safePreviewPath || lastPreviewImage || null,
      videoPath: safeVideoPath || lastVideoPath || null,
      ...(safeVideoPath && Number.isFinite(scriptRes.durationSec) && scriptRes.durationSec > 0
        ? { durationSec: scriptRes.durationSec } : {}),
      outputs: finalOutputs,
      executedSteps,
      nextModule: typeof scriptRes.nextModule === "string" && scriptRes.nextModule.trim() ? scriptRes.nextModule.trim() : pack.nextModule || "flows",
      project: activeProject,
    };
  } catch (err) {
    if ((executedSteps.some((s) => !s.skipped) || startedStepCount > 0) && err && typeof err === "object" && !err.partialRun) {
      err.partialRun = {
        runId,
        workflowId: pack.id,
        workflowName: pack.zhName,
        runtime: pack.runtime,
        previewImagePath: lastPreviewImage || collectedOutputs.find((o) => o.kind === "image")?.path || null,
        videoPath: lastVideoPath || collectedOutputs.find((o) => o.kind === "video")?.path || null,
        outputs: collectedOutputs,
        executedSteps,
        nextModule: pack.nextModule || activeProject?.mode || "flows",
        project: activeProject,
      };
    }
    throw err;
  } finally {
    if (ownsPrepared) cleanupPreparedFlowPack(prep);
  }
}

// ============================================================================
// Meta-Workflow Scaffolder ("对话即造工具" — Create New Flow Pack on Disk!)
// ============================================================================

export function scaffoldFlowPack({
  id,
  name,
  zhName,
  badge = "FLOW",
  description = "",
  runtime = "declarative",
  projectScope = "new",
  scope = "user",
  cwd = process.cwd(),
  inputs,
  steps,
  preSteps,
  entry = "run.py",
  scriptCode,
  recipeMeta,
  nextModule,
  dataDir,
  pin = true,
  overwrite = false,
}) {
  const slug = String(id || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-|-$/g, "");
  if (!slug || slug.length < 2) {
    throw new Error("工作流 id 需由至少 2 位小写字母/数字/连字符组成（如 naked-eye-3d）。");
  }
  if (getBuiltinWorkflowIds().has(slug)) {
    throw new Error(`工作流 id「${slug}」与官方内置工作流冲突，请换一个新的唯一 id。`);
  }

  const rt = runtime === "script" ? "script" : "declarative";
  const resolvedSteps =
    rt === "declarative"
      ? Array.isArray(steps) && steps.length > 0
        ? steps
        : [
            {
              id: "gen_svg",
              action: "nb3.svg",
              args: {
                prompt: "{{inputs.prompt}}",
                aspectRatio: "16:9",
                imageSize: "2K",
              },
            },
          ]
      : null;

  if (resolvedSteps) {
    const err = validateStepList(resolvedSteps, "steps");
    if (err) throw new Error(err);
  }
  if (Array.isArray(preSteps) && preSteps.length > 0) {
    const err = validateStepList(preSteps, "preSteps");
    if (err) throw new Error(err);
  }

  // Validate ALL manifest & script entry fields BEFORE touching the filesystem!
  const manifest = {
    schemaVersion: 1,
    id: slug,
    name: name?.trim() || slug,
    zhName: zhName?.trim() || name?.trim() || slug,
    badge: String(badge || "FLOW").slice(0, 6).toUpperCase(),
    category: recipeMeta?.category || "custom",
    author: recipeMeta?.author || "User / Agent Created",
    ...(recipeMeta?.enDescription ? { enDescription: recipeMeta.enDescription } : {}),
    ...(recipeMeta?.noApiKey === true ? { noApiKey: true } : {}),
    ...(recipeMeta?.builtinPreset && PRESET_BASES.includes(recipeMeta.builtinPreset) ?
      { builtinPreset: recipeMeta.builtinPreset } : {}),
    version: "1.0.0",
    description: description?.trim() || "通过 Craft Flow 开放工作流生态创建的自定义创意流水线。",
    runtime: rt,
    projectScope: projectScope === "active" ? "active" : "new",
    inputs:
      Array.isArray(inputs) && (inputs.length > 0 || recipeMeta)
        ? inputs
        : [
            {
              id: "prompt",
              label: "创意提示词",
              type: "textarea",
              required: true,
              default: "",
              placeholder: "输入你的创意描述…",
            },
          ],
  };

  let safeEntry = null;
  let finalScriptContent = null;
  if (rt === "declarative") {
    manifest.steps = resolvedSteps;
  } else {
    const rawEntry = String(entry || "run.py").trim();
    if (!rawEntry || rawEntry.includes("/") || rawEntry.includes("\\") || rawEntry === "." || rawEntry === "..") {
      throw new Error("脚本入口必须是单文件名（如 run.py 或 run.mjs），不允许路径分隔符。");
    }
    safeEntry = path.basename(rawEntry);
    if (!safeEntry || (!safeEntry.endsWith(".py") && !safeEntry.endsWith(".mjs"))) {
      throw new Error("脚本入口仅支持 .py 或 .mjs 文件名（如 run.py）。");
    }
    manifest.entry = safeEntry;
    if (Array.isArray(preSteps) && preSteps.length > 0) manifest.preSteps = preSteps;
    const defaultCode = safeEntry.endsWith(".mjs")
      ? `import fs from "node:fs";\nconst idx = process.argv.indexOf("--context");\nconst ctx = JSON.parse(fs.readFileSync(process.argv[idx + 1], "utf8"));\nfs.writeFileSync(ctx.resultPath, JSON.stringify({ summary: "Custom JS workflow done", outputs: [] }, null, 2));\n`
      : `#!/usr/bin/env python3\nimport argparse, json\np = argparse.ArgumentParser()\np.add_argument("--context", required=True)\nargs = p.parse_args()\nctx = json.load(open(args.context, encoding="utf-8"))\njson.dump({"summary": "Custom Python workflow done", "outputs": []}, open(ctx["resultPath"], "w", encoding="utf-8"), ensure_ascii=False, indent=2)\n`;
    finalScriptContent = typeof scriptCode === "string" && scriptCode.trim() ? scriptCode : defaultCode;
  }

  if (nextModule) manifest.nextModule = nextModule;

  const baseDir =
    scope === "workspace"
      ? getWorkspaceWorkflowsDir(cwd) || USER_WORKFLOWS_DIR
      : USER_WORKFLOWS_DIR;
  fs.mkdirSync(baseDir, { recursive: true });
  const packDir = path.join(baseDir, slug);
  const stagingDir = path.join(baseDir, `.scaffold-${slug}-${crypto.randomBytes(4).toString("hex")}`);
  const releaseLock = acquirePackLock(baseDir, slug);
  let publishedTarget = false;
  let publishedDigest = null;
  let backupDir = null;
  let backedUpTarget = false;

  try {
    // Stage complete pack in a hidden sibling directory and verify its digest BEFORE publishing!
    fs.mkdirSync(stagingDir, { recursive: true });
    if (safeEntry && finalScriptContent !== null) {
      fs.writeFileSync(path.join(stagingDir, safeEntry), finalScriptContent, "utf8");
    }
    fs.writeFileSync(path.join(stagingDir, "flow.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
    computePackTreeDigest(stagingDir);
    publishedDigest = computeRawDirFingerprint(stagingDir);

    if (!overwrite) {
      // Atomic single-rename publish under per-pack cross-process lock (ZERO empty-dir window!)
      if (fs.existsSync(packDir)) {
        const dup = new Error(
          `工作流 ID「${slug}」已存在于 ${packDir}，为防止覆盖已有个人工作流已中止创建。请换一个新 ID，或先备份再显式传入 overwrite: true。`
        );
        dup.code = "PACK_EXISTS";
        throw dup;
      }
      try {
        fs.renameSync(stagingDir, packDir);
        publishedTarget = true;
      } catch (renErr) {
        if (renErr?.code === "EEXIST" || renErr?.code === "ENOTEMPTY" || renErr?.code === "EISDIR") {
          const dup = new Error(
            `工作流 ID「${slug}」已存在于 ${packDir}，为防止覆盖已有个人工作流已中止创建。`
          );
          dup.code = "PACK_EXISTS";
          throw dup;
        }
        throw renErr;
      }
    } else {
      if (fs.existsSync(packDir)) {
        const candidateBackup = path.join(baseDir, `.bak-${slug}-${crypto.randomBytes(4).toString("hex")}`);
        fs.renameSync(packDir, candidateBackup);
        backupDir = candidateBackup;
        backedUpTarget = true;
      }
      fs.renameSync(stagingDir, packDir);
      publishedTarget = true;
    }

    // Persist workflow state via serialized cross-process mutateWorkflowState so concurrent untrust/pin across slugs is NEVER overwritten!
    if (dataDir) {
      mutateWorkflowState(dataDir, (wfState) => {
        if (pin && !wfState.pinnedIds.includes(slug)) {
          wfState.pinnedIds.push(slug);
        }
        if (rt === "script") {
          delete wfState.trustedScripts[slug];
        }
      });
    }
  } catch (err) {
    // Ownership-verified rollback: ONLY remove packDir if we STILL hold the exclusive lock token AND content matches!
    let targetOwnedByUs = false;
    if (publishedTarget && releaseLock.isStillHeld() && fs.existsSync(packDir)) {
      try {
        if (publishedDigest && computeRawDirFingerprint(packDir) === publishedDigest) {
          fs.rmSync(packDir, { recursive: true, force: true });
          targetOwnedByUs = true;
        }
      } catch {}
    }
    if (backedUpTarget && backupDir && !fs.existsSync(packDir) && fs.existsSync(backupDir) && releaseLock.isStillHeld()) {
      try {
        fs.renameSync(backupDir, packDir);
      } catch {}
    } else if (publishedTarget && !targetOwnedByUs && fs.existsSync(packDir)) {
      // Another writer already committed newer contents at packDir — preserve their files intact!
      if (err && typeof err === "object") {
        err.message = `${err.message}（检测到目标目录已有更新提交或锁已移交，已保留最新目录文件未回滚删除）`;
      }
    }
    throw err;
  } finally {
    if (fs.existsSync(stagingDir)) {
      try {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {}
    }
    releaseLock();
  }

  if (backedUpTarget && backupDir && fs.existsSync(backupDir)) {
    try {
      fs.rmSync(backupDir, { recursive: true, force: true });
    } catch {}
  }

  const manifestPath = path.join(packDir, "flow.json");
  const tree = computePackTreeDigest(packDir);
  return {
    id: slug,
    dir: packDir,
    manifestPath,
    manifest,
    packSha256: tree.digest,
    requiresUserTrust: rt === "script",
  };
}
