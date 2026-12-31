#!/usr/bin/env node
/**
 * Craft Flow Pack Validator CLI
 * Usage:
 *   node scripts/validate-flow-pack.mjs --all
 *   node scripts/validate-flow-pack.mjs <path/to/pack-dir>
 *
 * Enforces:
 * - flow.json schema, slug, bilingual fields, input definitions & step actions
 * - Strict zero-API-key guarantee: packs declaring noApiKey:true MUST NOT contain paid cloud steps
 * - Security hygiene: no symlinks, no __pycache__, no binary files, no private paths/credentials, <= 8 MB
 * - Script syntax verification (py_compile into tmp pycache / node --check)
 * - HTTPS-only authorUrl / sourceUrl / demoUrl
 * - Full cross-check against src/plaza/registry.json when running --all
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { computePackTreeDigest, KNOWN_PRIMITIVES, validateStepList } from "../src/engines/workflows.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const MAX_PACK_BYTES = 8 * 1024 * 1024;
const VALID_INPUT_TYPES = new Set(["text", "textarea", "select", "number", "boolean", "image"]);
const LOCAL_ONLY_ACTIONS = new Set(["compositor.parallax", "timeline.render"]);
const PRIVATE_INFO_RE =
  /(?:\/Users\/[^/\s]+\/|\/home\/(?!user\b)[^/\s]+\/|[a-z]:[\\/]Users[\\/][^\\/\s]+[\\/]|[\w.+-]+@(?:gmail|googlemail)\.com\b|[\w-]+\.apps\.googleusercontent\.com\b|-----BEGIN (?:\w+ )?PRIVATE KEY-----|https:\/\/flow\.google\.com\/(?:u\/\d+\/)?project\/[\da-f-]{36})/i;

function isHttpsUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return false;
  try {
    return new URL(raw.trim()).protocol === "https:";
  } catch {
    return false;
  }
}

export function validatePackDir(packDir) {
  const errors = [];
  const warnings = [];
  const absDir = path.resolve(packDir);
  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    return { ok: false, id: path.basename(absDir), errors: [`Directory not found: ${absDir}`], warnings };
  }

  const manifestPath = path.join(absDir, "flow.json");
  if (!fs.existsSync(manifestPath)) {
    return { ok: false, id: path.basename(absDir), errors: ["Missing flow.json"], warnings };
  }

  let tree;
  try {
    tree = computePackTreeDigest(absDir, { includeBuffers: true });
  } catch (err) {
    return { ok: false, id: path.basename(absDir), errors: [err?.message || String(err)], warnings };
  }

  if (tree.totalBytes > MAX_PACK_BYTES) {
    errors.push(`Pack total size ${tree.totalBytes} B exceeds 8 MB limit.`);
  }

  for (const f of tree.files) {
    if (f.isBinary) {
      errors.push(`Binary or non-UTF8 file disallowed in Flow Pack source: ${f.relPath}`);
      continue;
    }
    const text = f.buffer ? f.buffer.toString("utf8") : "";
    if (PRIVATE_INFO_RE.test(text)) {
      errors.push(`Possible local path, personal email, or private credential detected in ${f.relPath}`);
    }
    if (f.sizeBytes > 48_000) {
      warnings.push(`${f.relPath} is ${f.sizeBytes} B (> 48 KB audit preview threshold).`);
    }
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (err) {
    return { ok: false, id: path.basename(absDir), errors: [`Invalid flow.json JSON: ${err.message}`], warnings };
  }

  const id = String(manifest.id || "").trim();
  if (!/^[a-z0-9][a-z0-9_-]{1,48}$/.test(id)) {
    errors.push(`Invalid pack id "${id}" (use lowercase slug: a-z, 0-9, hyphens, 2-49 chars).`);
  }
  if (id && path.basename(absDir) !== id) {
    errors.push(`Directory name "${path.basename(absDir)}" must match flow.json id "${id}".`);
  }
  if (Number(manifest.schemaVersion) !== 1) {
    errors.push(`schemaVersion must be 1 (got ${JSON.stringify(manifest.schemaVersion)}).`);
  }
  for (const reqStr of ["name", "zhName", "author", "version", "description"]) {
    if (typeof manifest[reqStr] !== "string" || !manifest[reqStr].trim()) {
      errors.push(`Missing required non-empty string field: ${reqStr}`);
    }
  }
  if (typeof manifest.version === "string" && !/^\d+\.\d+\.\d+/.test(manifest.version)) {
    errors.push(`version "${manifest.version}" should follow semver (e.g. 1.0.0).`);
  }
  if (typeof manifest.badge !== "string" || !manifest.badge.trim() || manifest.badge.trim().length > 6) {
    errors.push(`badge must be 1-6 characters (got ${JSON.stringify(manifest.badge)}).`);
  }
  if (manifest.authorUrl !== undefined && manifest.authorUrl !== "" && !isHttpsUrl(manifest.authorUrl)) {
    errors.push(`authorUrl must be a valid https:// URL (got ${JSON.stringify(manifest.authorUrl)}).`);
  }
  if (manifest.demoUrl !== undefined && manifest.demoUrl !== "" && !isHttpsUrl(manifest.demoUrl)) {
    errors.push(`demoUrl must be a valid https:// URL (got ${JSON.stringify(manifest.demoUrl)}).`);
  }

  // Validate inputs
  if (manifest.inputs !== undefined) {
    if (!Array.isArray(manifest.inputs)) {
      errors.push("inputs must be an array.");
    } else {
      const seenInputIds = new Set();
      for (let i = 0; i < manifest.inputs.length; i++) {
        const inp = manifest.inputs[i];
        if (!inp || typeof inp !== "object" || typeof inp.id !== "string" || !inp.id.trim()) {
          errors.push(`inputs[${i}] missing valid id.`);
          continue;
        }
        if (seenInputIds.has(inp.id)) errors.push(`Duplicate input id: ${inp.id}`);
        seenInputIds.add(inp.id);
        if (!VALID_INPUT_TYPES.has(inp.type)) {
          errors.push(`inputs[${i}] (${inp.id}) has unsupported type "${inp.type}".`);
        }
        if (inp.type === "select" && (!Array.isArray(inp.options) || inp.options.length === 0)) {
          errors.push(`inputs[${i}] (${inp.id}) select field must define non-empty options[].`);
        }
      }
    }
  }

  // Validate runtime, steps, preSteps & strict noApiKey invariant
  const rt = manifest.runtime === "script" ? "script" : "declarative";
  const allSteps = [];
  if (rt === "declarative") {
    if (!Array.isArray(manifest.steps) || manifest.steps.length === 0) {
      errors.push("declarative pack requires non-empty steps[].");
    } else {
      const stepErr = validateStepList(manifest.steps, "steps");
      if (stepErr) errors.push(stepErr);
      allSteps.push(...manifest.steps);
    }
  } else {
    if (typeof manifest.entry !== "string" || !manifest.entry.trim()) {
      errors.push("script pack requires entry filename (e.g. run.py or run.mjs).");
    } else {
      const entryPath = path.resolve(absDir, manifest.entry);
      if (!entryPath.startsWith(absDir + path.sep) || !fs.existsSync(entryPath)) {
        errors.push(`script entry file not found or escapes pack dir: ${manifest.entry}`);
      } else if (entryPath.endsWith(".py")) {
        const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), "cf-pycheck-"));
        try {
          execFileSync(process.env.CRAFT_FLOW_PYTHON || (process.platform === "win32" ? "python" : "python3"), ["-m", "py_compile", entryPath], {
            env: { ...process.env, PYTHONPYCACHEPREFIX: tmpCache },
            stdio: "pipe",
            timeout: 10_000,
          });
        } catch (pyErr) {
          errors.push(`Python syntax error in ${manifest.entry}: ${String(pyErr.stderr || pyErr.message).trim()}`);
        } finally {
          fs.rmSync(tmpCache, { recursive: true, force: true });
        }
      } else if (entryPath.endsWith(".mjs") || entryPath.endsWith(".js")) {
        try {
          execFileSync(process.execPath, ["--check", entryPath], { stdio: "pipe", timeout: 10_000 });
        } catch (jsErr) {
          errors.push(`JS syntax error in ${manifest.entry}: ${String(jsErr.stderr || jsErr.message).trim()}`);
        }
      } else {
        errors.push(`Unsupported script entry extension: ${manifest.entry} (expected .py or .mjs).`);
      }
    }
    if (Array.isArray(manifest.preSteps) && manifest.preSteps.length > 0) {
      const preErr = validateStepList(manifest.preSteps, "preSteps");
      if (preErr) errors.push(preErr);
      allSteps.push(...manifest.preSteps);
    }
  }

  if (manifest.noApiKey === true) {
    for (const s of allSteps) {
      const act = String(s?.action || "").trim();
      if (act && KNOWN_PRIMITIVES.has(act) && !LOCAL_ONLY_ACTIONS.has(act)) {
        errors.push(
          `noApiKey:true pack "${id}" MUST NOT declare paid/cloud API step "${act}" (only local-only primitives or pure local scripts are allowed).`
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    id: id || path.basename(absDir),
    runtime: rt,
    noApiKey: Boolean(manifest.noApiKey === true),
    fileCount: tree.files.length,
    totalBytes: tree.totalBytes,
    digest: tree.digest,
    manifest,
    errors,
    warnings,
  };
}

export function validateAllRepoPacks(repoRoot = ROOT) {
  const results = [];
  const errors = [];
  const builtinsDir = path.join(repoRoot, "src", "workflows");
  const plazaPacksDir = path.join(repoRoot, "src", "plaza", "packs");
  const registryPath = path.join(repoRoot, "src", "plaza", "registry.json");

  // Read the shared release allowlist as data, including on hosts without Bash.
  const script = path.join(repoRoot, "scripts", "package-membership.sh");
  const text = fs.existsSync(script) ? fs.readFileSync(script, "utf8").replace(/\r\n/g, "\n") : "";
  const list = text.match(/<<'FILES'\n([\s\S]*?)\nFILES(?:\n|$)/)?.[1];
  if (!list) errors.push("Cannot read release list in scripts/package-membership.sh.");
  const shipped = new Map((list || "").split("\n").map(line => {
    const [name, source = name] = line.trim().split(/\s+/);
    return [name, source];
  }));
  function requireFile(file) {
    if (list && shipped.get(file) !== file) errors.push("Missing or misdirected release file: " + file);
  }
  requireFile("dist/plaza/registry.json");

  const byId = new Map();
  for (const dir of [builtinsDir, plazaPacksDir]) {
    if (!fs.existsSync(dir)) continue;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith(".")) continue;
      const res = validatePackDir(path.join(dir, ent.name));
      results.push({ ...res, relDir: path.relative(repoRoot, path.join(dir, ent.name)) });
      if (byId.has(res.id)) {
        errors.push(`Duplicate pack id "${res.id}" found across src/workflows and src/plaza/packs.`);
      }
      const packDir = path.resolve(dir, ent.name);
      const dest = "dist/" + path.relative(path.join(repoRoot, "src"), packDir).split(path.sep).join("/");
      requireFile(dest + "/flow.json");
      if (res.runtime === "script" && typeof res.manifest?.entry === "string") {
        requireFile(dest + "/" + res.manifest.entry);
      }
      byId.set(res.id, { ...res, packDir, isBuiltin: dir === builtinsDir });
      if (!res.ok) errors.push(...res.errors.map((e) => `[${res.id}] ${e}`));
    }
  }

  if (!fs.existsSync(registryPath)) {
    errors.push("Missing src/plaza/registry.json");
  } else {
    const reg = JSON.parse(fs.readFileSync(registryPath, "utf8"));
    const seenReg = new Set();
    for (const entry of reg.packs || []) {
      if (!entry.id) {
        errors.push("Registry entry missing id.");
        continue;
      }
      if (seenReg.has(entry.id)) errors.push(`Duplicate registry entry id: ${entry.id}`);
      seenReg.add(entry.id);
      if (entry.authorUrl && !isHttpsUrl(entry.authorUrl)) {
        errors.push(`[registry:${entry.id}] authorUrl must be HTTPS.`);
      }
      if (entry.demoUrl && !isHttpsUrl(entry.demoUrl)) {
        errors.push(`[registry:${entry.id}] demoUrl must be HTTPS.`);
      }
      if (entry.sourceUrl && !isHttpsUrl(entry.sourceUrl)) {
        errors.push(`[registry:${entry.id}] sourceUrl must be HTTPS.`);
      }
      const match = byId.get(entry.id);
      if (entry.builtin) {
        if (!match?.isBuiltin || path.basename(match.packDir) !== entry.id) {
          errors.push(`[registry:${entry.id}] declares builtin:true but src/workflows/${entry.id} not found.`);
        } else {
          if (Boolean(entry.noApiKey) !== Boolean(match.noApiKey)) {
            errors.push(`[registry:${entry.id}] noApiKey mismatch between registry.json and flow.json.`);
          }
          if (entry.runtime !== match.runtime) {
            errors.push(`[registry:${entry.id}] runtime mismatch between registry.json and flow.json.`);
          }
        }
      } else if (entry.packDir) {
        const target = path.resolve(path.dirname(registryPath), entry.packDir);
        if (!match || match.isBuiltin || match.packDir !== target) {
          errors.push(`[registry:${entry.id}] packDir "${entry.packDir}" does not match this workflow ID.`);
        } else if (Boolean(entry.noApiKey) !== Boolean(match.noApiKey)) {
          errors.push(`[registry:${entry.id}] noApiKey mismatch between registry.json and flow.json.`);
        }
      } else if (match) {
        errors.push(`[registry:${entry.id}] expected ${match.isBuiltin ? "builtin:true" : "packDir"} for bundled workflow.`);
      }
    }
    for (const id of byId.keys()) {
      if (!seenReg.has(id)) errors.push(`[${id}] missing from registry.json.`);
    }
  }

  return { ok: errors.length === 0, results, errors };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    console.log("Usage:\n  node scripts/validate-flow-pack.mjs --all\n  node scripts/validate-flow-pack.mjs <pack-dir>");
    process.exit(0);
  }
  if (args.includes("--all")) {
    const report = validateAllRepoPacks(ROOT);
    for (const r of report.results) {
      const badge = r.ok ? "PASS" : "FAIL";
      const keyTag = r.noApiKey ? " [noApiKey]" : "";
      console.log(`[${badge}] ${r.id} (${r.runtime}${keyTag}, ${r.fileCount} files, ${(r.totalBytes / 1024).toFixed(1)} KB) — ${r.relDir}`);
      for (const w of r.warnings) console.warn(`  WARN: ${w}`);
      for (const e of r.errors) console.error(`  ERR:  ${e}`);
    }
    if (!report.ok) {
      console.error(`\nValidation failed with ${report.errors.length} error(s):`);
      for (const e of report.errors) console.error(` - ${e}`);
      process.exit(1);
    }
    console.log(`\nAll ${report.results.length} Flow Packs + src/plaza/registry.json passed validation.`);
  } else {
    let anyFail = false;
    for (const target of args) {
      const r = validatePackDir(target);
      console.log(`[${r.ok ? "PASS" : "FAIL"}] ${r.id} (${r.runtime}${r.noApiKey ? " [noApiKey]" : ""})`);
      for (const w of r.warnings) console.warn(`  WARN: ${w}`);
      for (const e of r.errors) console.error(`  ERR:  ${e}`);
      if (!r.ok) anyFail = true;
    }
    if (anyFail) process.exit(1);
  }
}
