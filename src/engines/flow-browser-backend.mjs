// Browser backend persistence and multiplexer for Craft Flow on macOS.
// Keeps Chrome (AX/osascript) as default while letting users switch to
// Microsoft Edge (via agent-browser) or Ego-lite (via ego-browser).
import fs from "node:fs";
import path from "node:path";

export const BROWSER_BACKENDS = ["chrome", "edge", "ego-lite"];
const FILE_NAME = "browser-backend.json";

export function normalizeBackend(value) {
  const s = String(value || "").trim().toLowerCase();
  if (s === "edge" || s === "msedge" || s === "microsoft-edge") return "edge";
  if (s === "ego" || s === "ego-lite" || s === "egolite" || s === "ego-browser") return "ego-lite";
  return "chrome";
}

export function createBrowserBackendStore(dataDir, writeJson) {
  const file = path.join(dataDir, FILE_NAME);
  function hasExplicit() {
    if (process.env.CRAFT_FLOW_BROWSER) return true;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      return Boolean(parsed && typeof parsed.backend === "string" && BROWSER_BACKENDS.includes(parsed.backend));
    } catch {
      return false;
    }
  }
  function read() {
    if (process.env.CRAFT_FLOW_BROWSER) {
      return normalizeBackend(process.env.CRAFT_FLOW_BROWSER);
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      if (parsed && typeof parsed.backend === "string" && BROWSER_BACKENDS.includes(parsed.backend)) {
        return parsed.backend;
      }
    } catch {}
    return "chrome";
  }
  function save(backend) {
    const normalized = normalizeBackend(backend);
    if (!BROWSER_BACKENDS.includes(normalized)) throw new Error("不支持的浏览器后端。");
    writeJson(file, { backend: normalized }, 0o600);
    return normalized;
  }
  return { read, save, hasExplicit, file };
}

/**
 * Wraps the three desktop drivers behind the exact same interface as createMacFlow.
 * Switching backends requires no active pending recovery/tracking job.
 */
export function createBrowserMultiplexer({ store, drivers, onSwitch, switchBlocked }) {
  let current = store.read();
  let autoSelected = false;
  const getDriver = (name = current) => drivers[name] || drivers.chrome;

  function active() {
    for (const name of BROWSER_BACKENDS) {
      if (drivers[name]?.active()) return true;
    }
    return false;
  }

  function activeBackend() {
    for (const name of BROWSER_BACKENDS) {
      if (drivers[name]?.active()) return name;
    }
    return current;
  }

  async function statuses(signal) {
    const entries = await Promise.all(BROWSER_BACKENDS.map(async (name) => {
      if (!drivers[name]) return [name, "unavailable"];
      try {
        return [name, await drivers[name].support(signal)];
      } catch {
        signal?.throwIfAborted();
        return [name, "unavailable"];
      }
    }));
    const out = Object.fromEntries(entries);
    // On first launch with no explicit saved choice, automatically prefer an
    // available non-Chrome backend when regular Google Chrome is missing.
    if (!autoSelected && !store.hasExplicit?.() && !active() && !switchBlocked?.() && out[current] === "chrome") {
      const fallback = ["ego-lite", "edge"].find((name) => out[name] === "ready");
      if (fallback) {
        store.save(fallback);
        current = fallback;
        autoSelected = true;
        onSwitch?.(fallback);
      }
    }
    return out;
  }

  async function support(signal) {
    return getDriver().support(signal);
  }

  async function setBackend(next, signal) {
    const target = normalizeBackend(next);
    if (!drivers[target]) throw new Error("该浏览器后端在当前平台不可用。");
    if (!BROWSER_BACKENDS.includes(next)) throw new Error("请选择可用的浏览器。");
    if (target !== current) {
      // Refuse switching while a different backend has an active link or pending recovery.
      if ((drivers[current]?.switchBlocked?.() ?? drivers[current]?.active()) || switchBlocked?.()) {
        throw new Error("请先断开当前浏览器连接并完成待取回任务，再切换浏览器。");
      }
      if (process.env.CRAFT_FLOW_BROWSER) throw new Error("浏览器已由 CRAFT_FLOW_BROWSER 指定。");
      store.save(target);
      current = target;
      autoSelected = true;
      onSwitch?.(target);
    }
    const backends = await statuses(signal);
    return {
      backend: current,
      mac: backends[current] || "unavailable",
      backends,
    };
  }

  async function request(args, options) {
    if (args?.action === "macSetBackend") {
      return setBackend(args.backend, options?.signal);
    }
    const isStatusLike = args?.action === "status" || args?.action === "disconnect" || args?.action === "macForget";
    if (isStatusLike && !active()) {
      const backends = await statuses(options?.signal);
      const target = drivers[current] ? current : "chrome";
      const result = await getDriver(target).request(args, options);
      if (result && typeof result === "object") {
        return {
          ...result,
          mac: backends[target] || result.mac,
          backend: target,
          backends,
        };
      }
      return result;
    }
    const target = drivers[current] ? current : "chrome";
    const result = await getDriver(target).request(args, options);
    if (result && typeof result === "object" && isStatusLike) {
      const backends = await statuses(options?.signal);
      return {
        ...result,
        mac: backends[target] || result.mac,
        backend: target,
        backends,
      };
    }
    if (result?.connected) return { ...result, backend: target };
    return result;
  }

  return {
    getBackend: () => current,
    activeBackend,
    setBackend,
    statuses,
    support,
    active,
    request,
  };
}
