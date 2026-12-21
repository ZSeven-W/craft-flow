// Hybrid GNU/Linux Flow driver combining native CDP/DOM (Chrome/Chromium/Edge
// with full ProseMirror prompt input and trusted clicks on Wayland & X11) and
// the AT-SPI2 accessibility bridge (zero remote-debugging setup).
//
// Invariant: once a connection or onboarding flow binds to either transport,
// every follow-up operation stays strictly on that transport. Never switch
// transports mid-session.
import { createCdpFlowDriver } from "./flow-cdp-driver.mjs";
import { linuxClient } from "./flow-linux-client.mjs";
import { createWindowsFlowDriver } from "./flow-windows.mjs";

export function linuxDriverMode(raw = process.env.CRAFT_FLOW_LINUX_DRIVER) {
  const value = String(raw || "auto").trim().toLowerCase();
  if (value === "cdp" || value === "dom") return "cdp";
  if (value === "atspi" || value === "a11y") return "atspi";
  return "auto";
}

export function createLinuxFlowDriver({
  dataDir,
  folders,
  mode = linuxDriverMode(),
  cdp = createCdpFlowDriver({ dataDir }),
  atspi = createWindowsFlowDriver({ withClient: linuxClient(), folders, platform: "linux" }),
} = {}) {
  const isCdpBound = (q) => q?.ref?.transport === "cdp" || q?.target?.transport === "cdp";
  const isAnyBound = (q) => Boolean(q?.ref || q?.target);

  async function support(signal) {
    if (mode === "cdp") return (await cdp.run({ op: "support" }, signal)).mac;
    if (mode === "atspi") return (await atspi.run({ op: "support" }, signal)).mac;
    const [cdpRes, atspiRes] = await Promise.all([
      cdp.run({ op: "support" }, signal).catch(() => ({ mac: "unavailable" })),
      atspi.run({ op: "support" }, signal).catch(() => ({ mac: "unavailable" })),
    ]);
    if (cdpRes.mac === "ready" || atspiRes.mac === "ready") return "ready";
    if (atspiRes.mac === "permission") return "permission";
    if (cdpRes.mac === "chrome" || atspiRes.mac === "chrome") return "chrome";
    return "unavailable";
  }

  async function run(q, signal) {
    const op = q?.op;
    if (op === "support") return { mac: await support(signal) };
    if (mode === "cdp") return cdp.run(q, signal);
    if (mode === "atspi") return atspi.run(q, signal);

    // Already bound to a specific tab/window: never cross transports mid-session.
    if (isCdpBound(q)) return cdp.run(q, signal);
    if (isAnyBound(q)) return atspi.run(q, signal);

    // Fresh sign-in / window launch prefers CDP (full ProseMirror write + Wayland support).
    if (op === "window") {
      const cdpStatus = (await cdp.run({ op: "support" }, signal).catch(() => ({ mac: "unavailable" }))).mac;
      if (cdpStatus === "ready") return cdp.run(q, signal);
      return atspi.run(q, signal);
    }

    // Discovery ops (connect, useWindow, find, accounts): prefer live CDP when present,
    // otherwise fall back cleanly to AT-SPI2 for regular non-CDP browser windows.
    let cdpError = null;
    if (cdp.hasLiveTargets?.()) {
      try {
        const res = await cdp.run(q, signal);
        if (op === "accounts" && (!res.refs || res.refs.length === 0)) {
          const fallback = await atspi.run(q, signal).catch(() => null);
          if (fallback?.refs?.length) return fallback;
        }
        if (op === "find" && res.missing) {
          const fallback = await atspi.run(q, signal).catch(() => null);
          if (fallback && !fallback.missing) return fallback;
        }
        return res;
      } catch (err) {
        if (err?.name === "AbortError") throw err;
        // Fall back to AT-SPI2 only if CDP couldn't connect or had no Flow tab.
        if (!["CONNECT", "HOME", "WINDOW"].includes(err?.macCode)) throw err;
        cdpError = err;
      }
    }
    try {
      return await atspi.run(q, signal);
    } catch (atspiErr) {
      if (cdpError?.detailed && ["CONNECT", "HOME", "WINDOW"].includes(atspiErr?.macCode)) {
        throw cdpError;
      }
      throw atspiErr;
    }
  }

  async function open(settings, url) {
    if (mode === "cdp") return cdp.open(settings, url);
    if (mode === "atspi") return atspi.open(settings, url);
    const cdpStatus = (await cdp.run({ op: "support" }).catch(() => ({ mac: "unavailable" }))).mac;
    if (cdpStatus === "ready") return cdp.open(settings, url);
    return atspi.open(settings, url);
  }

  return {
    run,
    open,
    watch: atspi.watch,
    downloadsDirectory: atspi.downloadsDirectory,
  };
}
