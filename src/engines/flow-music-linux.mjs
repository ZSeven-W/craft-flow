// Hybrid GNU/Linux Flow Music driver combining native CDP/DOM (Chrome, Chromium,
// Microsoft Edge with full <textarea> drafting, trusted clicks, and MP3 download)
// and the AT-SPI2 accessibility bridge fallback for non-CDP Chromium windows.
//
// Invariant: once a music session binds to either transport (CDP ref.window ===
// "linux-cdp" vs AT-SPI2), every follow-up operation stays strictly pinned to
// that transport. Never cross transports mid-session.
import { createCdpFlowDriver } from "./flow-cdp-driver.mjs";
import { linuxClient, openLinuxMusic } from "./flow-linux-client.mjs";
import { linuxDriverMode } from "./flow-linux-driver.mjs";
import { createMusicCdp } from "./flow-music-cdp.mjs";
import { createMusicWindows } from "./flow-music-windows.mjs";

const FLOW_MUSIC_STUDIO = "https://www.flowmusic.app/session";

function normalizeLinuxMusicError(err) {
  if (err?.macCode === "PERMISSION") {
    return Object.assign(
      new Error(
        "无法访问浏览器窗口。请点「打开 Flow Music」启动 Craft Flow 浏览器配置，或在 Chrome/Chromium/Edge 启用 chrome://inspect/#remote-debugging（AT-SPI2 备选需安装：Arch 为 python-gobject 与 at-spi2-core；Ubuntu 为 python3-gi 与 gir1.2-atspi-2.0）。"
      ),
      { macCode: "PERMISSION", beforeSend: true }
    );
  }
  return err;
}

export function createMusicLinux({
  dataDir,
  mode = linuxDriverMode(),
  cdp = createCdpFlowDriver({ dataDir }),
  cdpMusic = createMusicCdp({ cdp }),
  atspi = createMusicWindows({ withClient: linuxClient({ timeout: 45_000 }) }),
} = {}) {
  const isCdpBound = (q) => q?.ref?.window === "linux-cdp";

  async function runAtspi(q, signal, arm) {
    try {
      return await atspi(q, signal, arm);
    } catch (err) {
      throw normalizeLinuxMusicError(err);
    }
  }

  return async function requestLinuxMusic(q, signal, arm) {
    if (mode === "cdp") return cdpMusic(q, signal, arm);
    if (mode === "atspi") return runAtspi(q, signal, arm);

    // Pinned session: stay strictly on the transport that created ref.
    if (q?.ref) {
      return isCdpBound(q) ? cdpMusic(q, signal, arm) : runAtspi(q, signal, arm);
    }

    // Unbound discovery (inspect / locate): try live CDP first if available,
    // falling back cleanly to AT-SPI2 when CDP has no clean Flow Music tab.
    let cdpError = null;
    if (cdp?.hasLiveTargets?.()) {
      try {
        return await cdpMusic(q, signal, arm);
      } catch (err) {
        if (err?.name === "AbortError") throw err;
        if (err?.macCode !== "CONNECT") throw err;
        cdpError = err;
      }
    }
    try {
      return await runAtspi(q, signal, arm);
    } catch (atspiErr) {
      if (cdpError?.detailed && atspiErr?.macCode === "CONNECT") {
        throw cdpError;
      }
      throw atspiErr;
    }
  };
}

export async function openLinuxMusicHybrid(
  url,
  {
    cdp,
    mode = linuxDriverMode(),
    fallback = openLinuxMusic,
  } = {}
) {
  if (url !== FLOW_MUSIC_STUDIO) throw new Error("Unexpected music URL");
  if (mode !== "atspi" && cdp) {
    try {
      const sup = await cdp.support?.();
      if (sup === "ready") {
        await cdp.launchTab(FLOW_MUSIC_STUDIO);
        return;
      }
    } catch {
      if (mode === "cdp") throw new Error("Chrome, Chromium or Edge CDP unavailable");
    }
  }
  await fallback(FLOW_MUSIC_STUDIO);
}
