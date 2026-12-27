// Direct Google Flow driver for Chrome, Chromium, and Microsoft Edge on Linux
// using Node's built-in WebSocket client over Chrome DevTools Protocol (CDP).
//
// Zero external dependencies (no agent-browser or npm ws package). Works on
// Wayland and X11, backgrounded, with full ProseMirror contenteditable input
// and trusted CDP mouse clicks for Confirm generation.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { buildFlowPageScript, HOME_URL_RE, PROJECT_URL_RE } from "./flow-dom-adapter.mjs";
import { watchFlowOriginal } from "./flow-download.mjs";
import { defaultLinuxDownloads } from "./flow-linux-client.mjs";
import { failFlow as fail } from "./flow-mac.mjs";
import { canonicalProject } from "./flow-mac-start.mjs";
import { installedLinuxChrome, installedLinuxEdge } from "./runtime-env.mjs";

const FLOW_HOME = "https://flow.google.com/";
const FLOW_MUSIC_STUDIO = "https://www.flowmusic.app/session";
const LOCAL_WS_RE = /^ws:\/\/(?:127\.0\.0\.1|localhost):([1-9]\d{0,4})(\/devtools\/browser\/[\w-]+)$/i;
const PORT_RE = /^([1-9]\d{0,4})$/;
const FLATPAK_BROWSER_IDS = ["com.google.Chrome", "org.chromium.Chromium", "com.microsoft.Edge"];
const FLATPAK_EXPORT_RE = /(?:^|\/)flatpak\/exports\/bin\/(com\.google\.Chrome|org\.chromium\.Chromium|com\.microsoft\.Edge)$/;

export function isSnapChromium(browserBin, {
  realpath = fs.realpathSync,
  stat = fs.statSync,
  readFile = fs.readFileSync,
} = {}) {
  if (!browserBin || typeof browserBin !== "string") return false;
  if (browserBin.startsWith("/snap/")) return true;
  try {
    const real = realpath(browserBin);
    if (real.startsWith("/snap/") || real === "/usr/bin/snap") return true;
  } catch {}
  // Ubuntu's transitional /usr/bin/chromium-browser package is a small shell wrapper invoking Snap Chromium.
  if (path.basename(browserBin) === "chromium-browser") {
    try {
      const st = stat(browserBin);
      if (st.isFile() && st.size > 0 && st.size <= 8192) {
        const script = readFile(browserBin, "utf8");
        if (script.startsWith("#!") && /\/snap\/bin\/chromium|\bsnap\s+run\s+chromium\b/.test(script)) return true;
      }
    } catch {}
  }
  return false;
}

function flatpakBrowserId(browserBin) {
  if (!browserBin || typeof browserBin !== "string") return null;
  return FLATPAK_EXPORT_RE.exec(browserBin)?.[1] || null;
}

function snapChromiumCommonDir(home, { exists = fs.existsSync } = {}) {
  const standard = path.join(home, "snap", "chromium", "common");
  const hidden = path.join(home, ".snap", "data", "chromium", "common");
  if (!exists(standard) && exists(hidden)) return hidden;
  return standard;
}

export function resolveManagedProfileDir(dataDir, browserBin, {
  home = os.homedir(),
  exists = fs.existsSync,
  realpath = fs.realpathSync,
  stat = fs.statSync,
  readFile = fs.readFileSync,
} = {}) {
  if (!dataDir) return null;
  if (home && path.isAbsolute(home)) {
    if (isSnapChromium(browserBin, { realpath, stat, readFile })) {
      return path.join(snapChromiumCommonDir(home, { exists }), "craft-flow-cdp-profile");
    }
    const appId = flatpakBrowserId(browserBin);
    if (appId) {
      return path.join(home, ".var", "app", appId, "config", "craft-flow-cdp-profile");
    }
  }
  return path.join(dataDir, "cdp-profile");
}

function managedPortFiles(dataDir, home) {
  if (!dataDir) return [];
  const list = [path.join(dataDir, "cdp-profile", "DevToolsActivePort")];
  if (home && path.isAbsolute(home)) {
    list.push(
      path.join(home, "snap", "chromium", "common", "craft-flow-cdp-profile", "DevToolsActivePort"),
      path.join(home, ".snap", "data", "chromium", "common", "craft-flow-cdp-profile", "DevToolsActivePort"),
      ...FLATPAK_BROWSER_IDS.map((id) => path.join(home, ".var", "app", id, "config", "craft-flow-cdp-profile", "DevToolsActivePort")),
    );
  }
  return list;
}

function isValidPort(port) {
  return Number.isInteger(port) && port > 0 && port < 65536;
}

export function parseCdpEndpoint(raw) {
  const value = String(raw || "").trim();
  if (!value) return null;
  const wsMatch = LOCAL_WS_RE.exec(value);
  if (wsMatch) {
    const port = Number(wsMatch[1]);
    return isValidPort(port) ? { wsUrl: `ws://127.0.0.1:${port}${wsMatch[2]}`, port } : null;
  }
  const portMatch = PORT_RE.exec(value);
  if (portMatch) {
    const port = Number(portMatch[1]);
    return isValidPort(port) ? { port } : null;
  }
  return null;
}

export function readDevToolsActivePort(file) {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size <= 0 || st.size > 4096) return null;
    const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/);
    if (lines.length > 2) return null;
    const portParsed = parseCdpEndpoint(lines[0]);
    if (!portParsed?.port || portParsed.wsUrl) return null;
    const port = portParsed.port;
    if (lines.length === 1) return { port, source: file };
    const wsPath = lines[1];
    if (/\s/.test(wsPath)) return null;
    const parsed = parseCdpEndpoint(`ws://127.0.0.1:${port}${wsPath}`);
    if (!parsed?.wsUrl) return null;
    return { wsUrl: parsed.wsUrl, port: parsed.port, source: file };
  } catch {
    return null;
  }
}

export function detectLinuxCdpTargets(dataDir, { home = os.homedir() } = {}) {
  const envRaw = (process.env.CRAFT_FLOW_CHROME_CDP || process.env.CRAFT_FLOW_CDP || "").trim();
  if (envRaw) {
    const parsed = parseCdpEndpoint(envRaw);
    if (!parsed) fail("CONNECT");
    return [{ ...parsed, source: "env" }];
  }
  const validHome = typeof home === "string" && path.isAbsolute(home) ? home : "";
  const rawXdg = (process.env.XDG_CONFIG_HOME || "").trim();
  const xdgConfig = (rawXdg && path.isAbsolute(rawXdg) ? rawXdg : "") || (validHome ? path.join(validHome, ".config") : "");
  const candidates = [
    ...managedPortFiles(dataDir, validHome),
    ...(xdgConfig ? [
      path.join(xdgConfig, "google-chrome", "DevToolsActivePort"),
      path.join(xdgConfig, "chromium", "DevToolsActivePort"),
      path.join(xdgConfig, "microsoft-edge", "DevToolsActivePort"),
      path.join(xdgConfig, "microsoft-edge-beta", "DevToolsActivePort"),
      path.join(xdgConfig, "microsoft-edge-dev", "DevToolsActivePort"),
      path.join(xdgConfig, "google-chrome-beta", "DevToolsActivePort"),
      path.join(xdgConfig, "google-chrome-unstable", "DevToolsActivePort"),
    ] : []),
    ...(validHome ? [
      path.join(validHome, "snap", "chromium", "common", "chromium", "DevToolsActivePort"),
      path.join(validHome, ".snap", "data", "chromium", "common", "chromium", "DevToolsActivePort"),
      path.join(validHome, ".var", "app", "com.google.Chrome", "config", "google-chrome", "DevToolsActivePort"),
      path.join(validHome, ".var", "app", "org.chromium.Chromium", "config", "chromium", "DevToolsActivePort"),
      path.join(validHome, ".var", "app", "com.microsoft.Edge", "config", "microsoft-edge", "DevToolsActivePort"),
    ] : []),
  ].filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const file of candidates) {
    const entry = readDevToolsActivePort(file);
    if (!entry) continue;
    const key = entry.wsUrl || String(entry.port);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}

export async function resolveCdpWsUrl(target, { signal, fetchImpl = globalThis.fetch } = {}) {
  if (target?.wsUrl) {
    const parsed = parseCdpEndpoint(target.wsUrl);
    return parsed?.wsUrl || null;
  }
  if (!target?.port || !isValidPort(target.port)) return null;
  const timeout = AbortSignal.timeout(3_000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const res = await fetchImpl(`http://127.0.0.1:${target.port}/json/version`, { signal: stop });
  if (!res.ok) return null;
  const info = await res.json();
  const parsed = parseCdpEndpoint(info?.webSocketDebuggerUrl);
  return parsed?.wsUrl || null;
}

function minimalBrowserEnv() {
  const env = {};
  for (const name of [
    "HOME", "USER", "LOGNAME", "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR",
    "XDG_CURRENT_DESKTOP", "XDG_SESSION_TYPE", "XDG_SESSION_DESKTOP",
    "XDG_CONFIG_HOME", "XDG_DATA_HOME", "DESKTOP_SESSION",
    "DBUS_SESSION_BUS_ADDRESS", "PATH", "LANG", "LC_ALL",
  ]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return env;
}

export async function openCdpConnection(wsUrl, {
  WebSocketImpl = globalThis.WebSocket,
  connectTimeoutMs = 20_000,
  signal,
} = {}) {
  const parsed = parseCdpEndpoint(wsUrl);
  if (!parsed?.wsUrl) throw new Error("Invalid CDP WebSocket endpoint");
  const safeWsUrl = parsed.wsUrl;
  if (typeof WebSocketImpl !== "function") throw new Error("WebSocket unavailable");
  signal?.throwIfAborted();

  return await new Promise((resolve, reject) => {
    const ws = new WebSocketImpl(safeWsUrl);
    let nextId = 1;
    let opened = false;
    let closed = false;
    const pending = new Map();

    const failAll = (err) => {
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(err);
      }
      pending.clear();
    };

    const cleanupConnect = () => {
      clearTimeout(openTimer);
      signal?.removeEventListener("abort", onAbortConnect);
    };

    const onAbortConnect = () => {
      cleanupConnect();
      closed = true;
      try { ws.close(); } catch {}
      reject(signal.reason || new Error("Aborted"));
    };

    const openTimer = setTimeout(() => {
      cleanupConnect();
      closed = true;
      try { ws.close(); } catch {}
      reject(new Error("CDP connection timeout"));
    }, connectTimeoutMs);

    signal?.addEventListener("abort", onAbortConnect, { once: true });

    ws.addEventListener("open", () => {
      if (closed) {
        try { ws.close(); } catch {}
        return;
      }
      opened = true;
      cleanupConnect();
      resolve({
        wsUrl: safeWsUrl,
        isOpen: () => !closed && ws.readyState === 1,
        send(method, params = {}, { sessionId, timeoutMs = 30_000, signal: reqSignal } = {}) {
          if (closed || ws.readyState !== 1) {
            return Promise.reject(new Error("CDP connection closed"));
          }
          if (reqSignal?.aborted) {
            return Promise.reject(reqSignal.reason || new Error("Aborted"));
          }
          const id = nextId++;
          return new Promise((res, rej) => {
            const onReqAbort = () => {
              pending.delete(id);
              clearTimeout(timer);
              rej(reqSignal.reason || new Error("Aborted"));
            };
            const timer = setTimeout(() => {
              pending.delete(id);
              reqSignal?.removeEventListener("abort", onReqAbort);
              rej(new Error(`CDP timeout: ${method}`));
            }, timeoutMs);
            reqSignal?.addEventListener("abort", onReqAbort, { once: true });
            pending.set(id, {
              timer,
              resolve: (val) => {
                reqSignal?.removeEventListener("abort", onReqAbort);
                res(val);
              },
              reject: (err) => {
                reqSignal?.removeEventListener("abort", onReqAbort);
                rej(err);
              },
            });
            const frame = sessionId ? { id, sessionId, method, params } : { id, method, params };
            try {
              ws.send(JSON.stringify(frame));
            } catch (err) {
              pending.delete(id);
              clearTimeout(timer);
              reqSignal?.removeEventListener("abort", onReqAbort);
              rej(err);
            }
          });
        },
        close() {
          if (closed) return;
          closed = true;
          failAll(new Error("CDP connection closed"));
          try { ws.close(); } catch {}
        },
      });
    });

    ws.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (!msg || typeof msg.id !== "number") return;
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        entry.reject(new Error(msg.error.message || "CDP error"));
      } else {
        entry.resolve(msg.result);
      }
    });

    ws.addEventListener("error", () => {
      if (!opened) {
        cleanupConnect();
        closed = true;
        reject(new Error("CDP connection error"));
      }
    });

    ws.addEventListener("close", () => {
      closed = true;
      if (!opened) {
        cleanupConnect();
        reject(new Error("CDP connection closed"));
      } else {
        failAll(new Error("CDP connection closed"));
      }
    });
  });
}

function defaultFindBrowser() {
  return installedLinuxChrome() || installedLinuxEdge() || null;
}

export function createCdpFlowDriver({
  dataDir,
  folders,
  home = os.homedir(),
  watchOriginal = watchFlowOriginal,
  defaultDownloads = defaultLinuxDownloads,
  getBrowserBin = defaultFindBrowser,
  detectTargets = () => detectLinuxCdpTargets(dataDir, { home }),
  resolveWs = resolveCdpWsUrl,
  connect = openCdpConnection,
  WebSocketImpl = globalThis.WebSocket,
  startProcess = spawn,
  sleep = wait,
  now = Date.now,
} = {}) {
  const managedSources = new Set(managedPortFiles(dataDir, home));
  const canonical = (u) => canonicalProject(u);
  let activeConn = null;
  let exitHooked = false;
  let consentTimedOut = false;

  function failDetailed(code, message) {
    throw Object.assign(new Error(message), { macCode: code, detailed: true });
  }

  function dropConn() {
    const old = activeConn;
    activeConn = null;
    if (exitHooked) {
      exitHooked = false;
      process.off("exit", dropConn);
    }
    try { old?.close(); } catch {}
  }

  function setActiveConn(conn) {
    if (activeConn && activeConn !== conn) {
      try { activeConn.close(); } catch {}
    }
    activeConn = conn;
    if (conn && !exitHooked) {
      exitHooked = true;
      process.once("exit", dropConn);
    }
  }

  function hasLiveTargets() {
    try {
      return detectTargets().length > 0;
    } catch {
      return false;
    }
  }

  async function support() {
    if (typeof WebSocketImpl !== "function") return "unavailable";
    if (!getBrowserBin() && !hasLiveTargets()) return "chrome";
    return "ready";
  }

  async function attachExisting(signal, { connectTimeoutMs = 20_000 } = {}) {
    consentTimedOut = false;
    if (activeConn?.isOpen()) return activeConn;
    dropConn();
    const targets = detectTargets();
    for (const target of targets) {
      signal?.throwIfAborted();
      const isManaged = managedSources.has(target.source);
      let conn = null;
      try {
        const wsUrl = await resolveWs(target, { signal });
        if (!wsUrl) continue;
        // Dedicated Craft Flow profile connects immediately; user's regular
        // Chrome 144+ remote-debugging dialog may need time for user Allow click.
        conn = await connect(wsUrl, {
          WebSocketImpl,
          connectTimeoutMs: isManaged ? 5_000 : connectTimeoutMs,
          signal,
        });
        await conn.send("Target.getTargets", {}, { timeoutMs: 5_000, signal });
        setActiveConn(conn);
        return conn;
      } catch (err) {
        try { conn?.close(); } catch {}
        signal?.throwIfAborted();
        if (!isManaged && /timeout/i.test(String(err?.message || ""))) {
          consentTimedOut = true;
        }
      }
    }
    return null;
  }

  async function launchManaged(url, signal) {
    const browserBin = getBrowserBin();
    const activeProfileDir = resolveManagedProfileDir(dataDir, browserBin, { home });
    if (!browserBin || !activeProfileDir) fail("CONNECT");
    if (activeProfileDir !== path.join(dataDir, "cdp-profile")) {
      fs.mkdirSync(path.dirname(activeProfileDir), { recursive: true });
    }
    fs.mkdirSync(activeProfileDir, { recursive: true, mode: 0o700 });
    const portFile = path.join(activeProfileDir, "DevToolsActivePort");
    try { fs.rmSync(portFile, { force: true }); } catch {}

    await new Promise((resolve, reject) => {
      const child = startProcess(
        browserBin,
        [
          `--user-data-dir=${activeProfileDir}`,
          "--remote-debugging-port=0",
          "--no-first-run",
          "--no-default-browser-check",
          "--new-window",
          url,
        ],
        {
          env: minimalBrowserEnv(),
          stdio: "ignore",
          detached: true,
          shell: false,
        }
      );
      child.once("error", reject);
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    });

    const deadline = now() + 12_000;
    while (now() < deadline) {
      signal?.throwIfAborted();
      const entry = readDevToolsActivePort(portFile);
      if (entry) {
        let conn = null;
        try {
          const wsUrl = await resolveWs(entry, { signal });
          if (wsUrl) {
            conn = await connect(wsUrl, { WebSocketImpl, connectTimeoutMs: 4_000, signal });
            await conn.send("Target.getTargets", {}, { timeoutMs: 4_000, signal });
            setActiveConn(conn);
            return conn;
          }
        } catch {
          try { conn?.close(); } catch {}
          signal?.throwIfAborted();
        }
      }
      await sleep(200, undefined, { signal });
    }
    fail("WINDOW");
  }

  async function listTabs(conn, signal, timeoutMs = 8_000) {
    const res = await conn.send("Target.getTargets", {}, { timeoutMs, signal });
    const infos = Array.isArray(res?.targetInfos) ? res.targetInfos : [];
    return infos
      .filter((t) => t && t.type === "page" && typeof t.targetId === "string" && t.targetId)
      .map((t) => ({
        id: t.targetId,
        url: String(t.url || ""),
        title: String(t.title || ""),
      }));
  }

  async function withPageSession(conn, targetId, fn, signal, missingCode = "CLOSED", attachTimeoutMs = 8_000) {
    let attached;
    try {
      attached = await conn.send(
        "Target.attachToTarget",
        { targetId, flatten: true },
        { timeoutMs: attachTimeoutMs, signal }
      );
    } catch (err) {
      signal?.throwIfAborted();
      if (/no target with given id/i.test(String(err?.message || ""))) fail(missingCode);
      throw err;
    }
    const { sessionId } = attached || {};
    if (!sessionId) fail(missingCode);
    try {
      return await fn(sessionId);
    } finally {
      await conn.send("Target.detachFromTarget", { sessionId }, { timeoutMs: 3_000 }).catch(() => {});
    }
  }

  async function evalScript(conn, targetId, script, signal, timeoutMs = 35_000, missingCode = "CLOSED") {
    return await withPageSession(conn, targetId, async (sessionId) => {
      const reply = await conn.send(
        "Runtime.evaluate",
        {
          expression: script,
          awaitPromise: true,
          returnByValue: true,
        },
        { sessionId, timeoutMs, signal }
      );
      if (reply?.exceptionDetails) fail("PAGE");
      return reply?.result?.value;
    }, signal, missingCode);
  }

  async function dispatchTrustedClick(conn, sessionId, pos, signal) {
    await conn.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pos.x, y: pos.y }, { sessionId, timeoutMs: 5_000, signal });
    await conn.send(
      "Input.dispatchMouseEvent",
      { type: "mousePressed", x: pos.x, y: pos.y, button: "left", buttons: 1, clickCount: 1 },
      { sessionId, timeoutMs: 5_000, signal }
    );
    await conn.send(
      "Input.dispatchMouseEvent",
      { type: "mouseReleased", x: pos.x, y: pos.y, button: "left", buttons: 0, clickCount: 1 },
      { sessionId, timeoutMs: 5_000, signal }
    );
  }

  async function trustedClick(conn, targetId, clickId, signal, { expires, expectedUrl } = {}) {
    const remainingSubmitMs = () => {
      if (!Number.isSafeInteger(expires)) fail("CHANGED");
      const rem = expires - now();
      if (rem <= 0) fail("CHANGED");
      return rem;
    };
    let pressing = false;
    try {
      await conn.send(
        "Target.activateTarget",
        { targetId },
        { timeoutMs: Math.min(5_000, remainingSubmitMs()), signal }
      ).catch(() => {});
      remainingSubmitMs();
      return await withPageSession(conn, targetId, async (sessionId) => {
        const locateExpr = `(() => {
          if (${expectedUrl ? `typeof location === "object" && location && location.href !== ${JSON.stringify(expectedUrl)}` : "false"}) return null;
          const btn = document.querySelector('button[data-craft-flow-confirm=${JSON.stringify(clickId)}]');
          if (!btn || !btn.isConnected || btn.disabled || btn.getAttribute?.("aria-disabled") === "true") return null;
          btn.scrollIntoView?.({ block: "center", inline: "center" });
          const r = btn.getBoundingClientRect();
          if (!r || r.width <= 0 || r.height <= 0) return null;
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        })()`;
        const posReply = await conn.send(
          "Runtime.evaluate",
          { expression: locateExpr, returnByValue: true },
          { sessionId, timeoutMs: Math.min(5_000, remainingSubmitMs()), signal }
        );
        remainingSubmitMs();
        const pos = posReply?.result?.value;
        if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) fail("CHANGED");

        // Hover before the final live check so any hover side effects or delays
        // are caught before mousePressed is ever dispatched.
        await conn.send(
          "Input.dispatchMouseEvent",
          { type: "mouseMoved", x: pos.x, y: pos.y },
          { sessionId, timeoutMs: Math.min(5_000, remainingSubmitMs()), signal }
        );
        remainingSubmitMs();

        if (expectedUrl) {
          const liveTabsAfterHover = await listTabs(conn, signal, Math.min(5_000, remainingSubmitMs()));
          const liveAfterHover = liveTabsAfterHover.find((t) => t.id === targetId);
          if (!liveAfterHover || liveAfterHover.url !== expectedUrl) fail("CHANGED");
        }
        const liveReply = await conn.send(
          "Runtime.evaluate",
          { expression: locateExpr, returnByValue: true },
          { sessionId, timeoutMs: Math.min(5_000, remainingSubmitMs()), signal }
        );
        const livePos = liveReply?.result?.value;
        if (!livePos || !Number.isFinite(livePos.x) || !Number.isFinite(livePos.y)) fail("CHANGED");

        remainingSubmitMs();
        pressing = true;
        await conn.send(
          "Input.dispatchMouseEvent",
          { type: "mousePressed", x: livePos.x, y: livePos.y, button: "left", buttons: 1, clickCount: 1 },
          { sessionId, timeoutMs: 5_000, signal }
        );
        await conn.send(
          "Input.dispatchMouseEvent",
          { type: "mouseReleased", x: livePos.x, y: livePos.y, button: "left", buttons: 0, clickCount: 1 },
          { sessionId, timeoutMs: 5_000, signal }
        );
        const ack = await conn.send(
          "Runtime.evaluate",
          { expression: `(() => {
            const key = ${JSON.stringify("__craftFlowClickAck_" + clickId)};
            const decision = document[key];
            delete document[key];
            return decision;
          })()`, returnByValue: true },
          { sessionId, timeoutMs: 5_000, signal }
        );
        if (ack?.exceptionDetails) fail("UNCERTAIN");
        return ack?.result?.value;
      }, signal, "CLOSED", Math.min(8_000, remainingSubmitMs()));
    } catch (err) {
      if (pressing) fail("UNCERTAIN");
      signal?.throwIfAborted();
      const msg = String(err?.message || "");
      if (
        err?.macCode === "CHANGED" ||
        !Number.isSafeInteger(expires) ||
        now() >= expires ||
        (/CDP timeout/i.test(msg) && expires - now() <= 50)
      ) {
        fail("CHANGED");
      }
      fail("UNCERTAIN");
    }
  }

  // A launch never navigates an existing tab. Bind the newly opened tab once.
  async function launch(targetUrl, signal) {
    if (!targetUrl) fail("CHANGED");
    let conn = await attachExisting(signal);
    if (conn) {
      const created = await conn.send("Target.createTarget", { url: targetUrl }, { timeoutMs: 15_000, signal });
      if (!created?.targetId) fail("WINDOW");
      await conn.send("Target.activateTarget", { targetId: created.targetId }, { timeoutMs: 5_000, signal }).catch(() => {});
      return { id: created.targetId, url: targetUrl };
    }
    conn = await launchManaged(targetUrl, signal);
    const deadline = now() + 8_000;
    while (now() < deadline) {
      signal?.throwIfAborted();
      const tabs = await listTabs(conn, signal);
      const matches = tabs.filter(
        (t) =>
          t.url === targetUrl ||
          (canonical(targetUrl) && canonical(t.url) === canonical(targetUrl)) ||
          t.url.startsWith("https://accounts.google.com/") ||
          HOME_URL_RE.test(t.url) ||
          (targetUrl === FLOW_MUSIC_STUDIO && t.url.startsWith("https://www.flowmusic.app/"))
      );
      if (matches.length === 1) return matches[0];
      await sleep(200, undefined, { signal });
    }
    fail("WINDOW");
  }

  async function open(settings, url = FLOW_HOME) {
    if (!settings) await launch(url === FLOW_HOME ? FLOW_HOME : canonical(url));
  }

  async function downloadsDirectory() {
    const raw = folders?.resolve() ?? (
      defaultDownloads === defaultLinuxDownloads
        ? defaultDownloads({ home, browserBin: getBrowserBin() })
        : defaultDownloads()
    );
    if (typeof raw !== "string" || /[\x00-\x1f\x7f]/.test(raw)) fail("ORIGINAL");
    const cleaned = raw.replace(/\/+$/, "");
    if (
      !cleaned ||
      !cleaned.startsWith("/") ||
      cleaned.length > 4096 ||
      !path.posix.isAbsolute(cleaned) ||
      path.posix.normalize(cleaned) !== cleaned ||
      path.posix.parse(cleaned).root === cleaned
    ) {
      fail("ORIGINAL");
    }
    return cleaned;
  }

  async function watch(title, file, options) {
    return watchOriginal(title, file, { ...options, directory: await downloadsDirectory() });
  }

  function makeRef(tab) {
    return {
      pid: 1,
      window: "linux-cdp",
      doc: tab.id,
      url: canonical(tab.url) || tab.url,
      tabId: tab.id,
      browser: "chrome-cdp",
      transport: "cdp",
    };
  }

  async function probeTabActivity(conn, tab, signal) {
    try {
      const state = await evalScript(
        conn,
        tab.id,
        `(() => ({
          visibilityState: typeof document === "object" && document ? document.visibilityState : "unknown",
          hasFocus: typeof document === "object" && document && typeof document.hasFocus === "function"
            ? Boolean(document.hasFocus())
            : false,
        }))()`,
        signal,
        2_500
      );
      return {
        focused: Boolean(state?.hasFocus),
        visible: state?.visibilityState === "visible",
        visibilityState: state?.visibilityState || "unknown",
      };
    } catch {
      signal?.throwIfAborted();
      return { focused: false, visible: false, visibilityState: "unknown" };
    }
  }

  async function run(payload, signal) {
    const op = payload?.op;
    if (op === "support") return { mac: await support(signal) };
    if (op === "background") return { done: true };
    if (op === "wakeQueue") {
      const conn = await attachExisting(signal);
      if (!conn) return { raised: false, deferred: false };
      const tabs = await listTabs(conn, signal).catch(() => []);
      const requestedId = payload.target?.tabId ?? payload.target?.doc ?? payload.ref?.tabId ?? payload.ref?.doc;
      let tab = requestedId ? tabs.find((t) => t.id === requestedId) : null;
      if (!tab && payload.ref?.url) {
        const wanted = canonical(payload.ref.url);
        const urlMatches = wanted ? tabs.filter((t) => canonical(t.url) === wanted) : [];
        if (urlMatches.length === 1) tab = urlMatches[0];
      }
      if (!tab && !requestedId) {
        const projectTabs = tabs.filter((t) => PROJECT_URL_RE.test(t.url));
        if (projectTabs.length === 1) tab = projectTabs[0];
      }
      if (!tab || !tab.url.startsWith(FLOW_HOME)) return { raised: false, deferred: false };
      const state = await probeTabActivity(conn, tab, signal);
      const hidden = state.visibilityState === "hidden";
      const raised = state.focused && !hidden;
      // Non-disruptive visibility probe: never steal focus or replay clicks/submits.
      return { raised, deferred: hidden };
    }

    if (op === "window") {
      const tab = await launch(!payload.url || payload.url === FLOW_HOME ? FLOW_HOME : canonical(payload.url), signal);
      return {
        navigated: true,
        target: { pid: 1, window: "linux-cdp", tabId: tab.id, browser: "chrome-cdp", transport: "cdp" },
      };
    }

    const conn = await attachExisting(signal);
    if (!conn) {
      if (op === "accounts") return { refs: [] };
      if (op === "find") return { missing: true };
      if (consentTimedOut) {
        failDetailed(
          "CONNECT",
          "Chrome 正在等待「允许远程调试」确认。请在 Chrome 弹窗点击「允许」，或直接点「登录 Google Flow」启动无需确认的专用配置。"
        );
      }
      if (payload.target && !payload.ref) fail("WINDOW");
      fail("CONNECT");
    }

    if (op === "accounts") {
      const tabs = await listTabs(conn, signal);
      const found = tabs.filter((t) => PROJECT_URL_RE.test(t.url));
      return {
        refs: found.slice(0, 10).map((t) => ({
          url: canonical(t.url),
          doc: t.id,
          window: "linux-cdp",
          pid: 1,
          tabId: t.id,
          browser: "chrome-cdp",
          transport: "cdp",
        })),
        incomplete: found.length > 10,
      };
    }

    if (op === "find") {
      const targetUrl = canonical(payload.url);
      if (!targetUrl) fail("CHANGED");
      const tabs = await listTabs(conn, signal);
      const matches = tabs.filter((t) => canonical(t.url) === targetUrl);
      if (!matches.length) return { missing: true };
      if (matches.length > 1) fail("MULTIPLE");
      const tab = matches[0];
      const result = await evalScript(conn, tab.id, buildFlowPageScript({ ...payload, url: targetUrl }), signal);
      if (result?.error) fail(result.error);
      return {
        ref: { ...makeRef(tab), title: result.title, layout: result.layout },
        items: result.items || [],
        pending: result.pending || 0,
      };
    }

    if (op === "useWindow" || op === "connect") {
      const includeHome = op === "useWindow";
      const tabs = await listTabs(conn, signal);
      const candidates = tabs.filter((t) => PROJECT_URL_RE.test(t.url) || (includeHome && HOME_URL_RE.test(t.url)));
      if (!candidates.length) fail(includeHome ? "HOME" : "CONNECT");
      let tab = candidates.length === 1 ? candidates[0] : null;
      if (!tab && candidates.length > 1) {
        const explicitId = payload.target?.tabId ?? payload.target?.doc ?? payload.ref?.tabId ?? payload.ref?.doc;
        const explicitUrl = canonical(payload.url || payload.ref?.url);
        if (explicitId) {
          const idMatches = candidates.filter((t) => t.id === explicitId);
          if (idMatches.length === 1) tab = idMatches[0];
        } else if (explicitUrl) {
          const urlMatches = candidates.filter((t) => canonical(t.url) === explicitUrl);
          if (urlMatches.length === 1) tab = urlMatches[0];
        } else {
          const states = await Promise.all(
            candidates.map(async (c) => ({ tab: c, ...(await probeTabActivity(conn, c, signal)) }))
          );
          const focused = states.filter((s) => s.focused);
          if (focused.length === 1) {
            tab = focused[0].tab;
          } else if (focused.length === 0) {
            const visible = states.filter((s) => s.visible);
            if (visible.length === 1) tab = visible[0].tab;
          }
        }
      }
      if (!tab) {
        failDetailed(
          includeHome ? "HOME" : "CONNECT",
          includeHome
            ? "检测到多个 Google Flow 标签页。请只保留一个 Flow 窗口或首页标签页，再点「使用当前 Flow 窗口」。"
            : "检测到多个 Google Flow 项目标签页。请只保留一个 Flow 项目标签页，再点「连接当前项目」。"
        );
      }
      if (includeHome) {
        return { target: { pid: 1, window: "linux-cdp", tabId: tab.id, browser: "chrome-cdp", transport: "cdp" } };
      }
      const result = await evalScript(conn, tab.id, buildFlowPageScript({ ...payload, url: canonical(tab.url) }), signal);
      if (result?.error) fail(result.error);
      return {
        ref: { ...makeRef(tab), title: result.title, layout: result.layout },
        items: result.items || [],
        pending: result.pending || 0,
      };
    }

    const isOnboardingTarget = Boolean(payload.target && !payload.ref);
    const missingCode = isOnboardingTarget ? "WINDOW" : "CLOSED";
    const tabId = payload.target?.tabId ?? payload.target?.doc ?? payload.ref?.tabId ?? payload.ref?.doc;
    if (!tabId) fail(payload.ref ? "CHANGED" : "WINDOW");
    const tabs = await listTabs(conn, signal);
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) fail(missingCode);

    if (op === "show") {
      try {
        await conn.send("Target.activateTarget", { targetId: tab.id }, { timeoutMs: 5_000, signal });
        return { shown: true };
      } catch {
        signal?.throwIfAborted();
        return { shown: false };
      }
    }

    if (op === "follow" && !tab.url.startsWith(FLOW_HOME)) return { waiting: true };
    if (!tab.url.startsWith(FLOW_HOME) || (payload.ref && (!canonical(tab.url) || canonical(tab.url) !== canonical(payload.ref.url)))) {
      fail("CHANGED");
    }

    const clickId = op === "submit" ? randomUUID() : null;
    const timeoutMs = op === "submit" || op === "quote" ? 45_000 : 25_000;
    const result = await evalScript(
      conn,
      tab.id,
      buildFlowPageScript(op === "submit" ? { ...payload, clickId, clickAck: true } : payload),
      signal,
      timeoutMs,
      missingCode
    );
    if (result?.error) fail(result.error);

    if (op === "submit" && !result?.needsTrustedClick) fail("UNCERTAIN");
    if (result?.needsTrustedClick) {
      if (!clickId || result.clickId !== clickId || !Array.isArray(result.items)) fail("CHANGED");
      const liveTabs = await listTabs(conn, signal);
      const live = liveTabs.find((t) => t.id === tab.id);
      if (!live || live.url !== tab.url || !(now() < payload.expires)) fail("CHANGED");
      const decision = await trustedClick(conn, tab.id, clickId, signal, { expires: payload.expires, expectedUrl: tab.url });
      if (decision === "blocked") fail("CHANGED");
      if (decision !== "allowed") fail("UNCERTAIN");
      return { submitted: true, items: result.items };
    }

    if (op === "follow") {
      if (result?.waiting || result?.homeDoc) return result;
      return {
        ref: { ...makeRef(tab), title: result.title, layout: result.layout },
        items: result.items || [],
        pending: result.pending || 0,
      };
    }
    if (op === "account") {
      return {
        account: result.account,
        ref: { ...makeRef(tab), title: result.title, layout: result.layout },
        items: result.items || [],
        pending: result.pending || 0,
      };
    }
    return result;
  }

  const guarded = (fn) => async (...args) => {
    try {
      return await fn(...args);
    } catch (err) {
      if (err?.macCode || err?.name === "AbortError") throw err;
      dropConn();
      fail(args[0]?.op === "submit" ? "UNCERTAIN" : "CONNECT");
    }
  };

  const guardedOpenMusic = guarded(async (url, signal) => {
    await launch(url, signal);
  });

  async function openMusic(url = FLOW_MUSIC_STUDIO, signal) {
    if (url !== FLOW_MUSIC_STUDIO) throw new Error("Unexpected music URL");
    await guardedOpenMusic(FLOW_MUSIC_STUDIO, signal);
  }

  return {
    support,
    hasLiveTargets,
    wasConsentTimeout: () => consentTimedOut,
    close: dropConn,
    attachExisting,
    listTabs,
    withPageSession,
    dispatchTrustedClick,
    openMusic,
    downloadsDirectory,
    watch,
    run: guarded(run),
    open: guarded(open),
  };
}
