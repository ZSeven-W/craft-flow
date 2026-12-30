import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import {
  createCdpFlowDriver,
  readDevToolsActivePort,
} from "../src/engines/flow-cdp-driver.mjs";
import { isSnapChromium } from "../src/engines/flow-linux-client.mjs";
import {
  buildMusicAxTree,
  collectMusicDomMarkers,
  createMusicCdp,
} from "../src/engines/flow-music-cdp.mjs";
import { createHash } from "node:crypto";

const SESSION_ID = "12345678-1234-4234-8234-123456789abc";
const SONG_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const SONG_ID_2 = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
const VIRTUAL_SESSION_URL = `https://www.flowmusic.app/session/${SESSION_ID}`;
const PROMPT_TEXT = "Dark ambient forest soundtrack, soft woodwinds";

function findBrowserBin() {
  const dirs = String(process.env.PATH || "/usr/local/bin:/usr/bin:/bin")
    .split(path.delimiter)
    .filter(Boolean);
  for (const name of ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser"]) {
    for (const dir of dirs) {
      const candidate = path.join(dir, name);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        if (fs.statSync(candidate).isFile() && !isSnapChromium(candidate)) return fs.realpathSync(candidate);
      } catch {}
    }
  }
  return null;
}

const FLOW_FIXTURE_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Google Flow – Real CDP Fixture</title></head>
<body>
  <main>
    <div contenteditable="true" role="textbox" aria-label="Prompt">paper boat</div>
    <button type="button">Generate</button>
  </main>
</body>
</html>`;

const MUSIC_FIXTURE_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Google Flow Music – Real CDP Fixture</title></head>
<body>
  <a href="/alice" aria-label="Profile">Profile</a>
  <div id="song-${SONG_ID}">
    <button type="button" aria-label="Play Paper Boat">
      <a href="/song/${SONG_ID}">Paper Boat</a>
      <span>01:30 • Lyria 4</span>
    </button>
  </div>
  <div id="__next-route-announcer__" role="alert">Google Flow Music</div>
</body>
</html>`;

const MUSIC_SESSION_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Google Flow Music – Session Fixture</title></head>
<body>
  <a href="https://www.flowmusic.app/alice" aria-label="Profile">Profile</a>
  <button type="button" id="btn-settings" aria-label="Settings menu" aria-haspopup="menu">Settings menu</button>
  <button type="button" id="btn-producer" aria-label="Producer settings" aria-haspopup="dialog">Producer settings</button>
  <div id="thread">
    <div id="msg-1">
      <span>${PROMPT_TEXT}</span>
      <div>
        <button type="button" aria-label="Copy message">Copy message</button>
        <button type="button" aria-label="More actions" aria-haspopup="menu">More actions</button>
      </div>
    </div>
    <div id="reply-1">
      <div>
        <span>Here are two takes</span>
        <div>
          <button type="button" aria-label="React">React</button>
          <button type="button" aria-label="Reply to message">Reply to message</button>
        </div>
        <button type="button" aria-label="More actions" aria-haspopup="menu">More actions</button>
      </div>
      <div class="clip-list">
        <div id="song-${SONG_ID}">
          <div role="button" tabindex="0" aria-label="Play Obsidian Woods">
            <a href="https://www.flowmusic.app/song/${SONG_ID}">Obsidian Woods</a>
            <span>3:17 • Dark ambient</span>
            <button type="button" aria-label="Remix Obsidian Woods">Remix Obsidian Woods</button>
            <button type="button" id="more-1" aria-label="More options for Obsidian Woods" aria-haspopup="menu" aria-expanded="false">More options for Obsidian Woods</button>
          </div>
        </div>
        <div id="song-${SONG_ID_2}">
          <div role="button" tabindex="0" aria-label="Play Obsidian Forest">
            <a href="https://www.flowmusic.app/song/${SONG_ID_2}">Obsidian Forest</a>
            <span>2:28 • Dark ambient</span>
            <button type="button" aria-label="Remix Obsidian Forest">Remix Obsidian Forest</button>
            <button type="button" id="more-2" aria-label="More options for Obsidian Forest" aria-haspopup="menu" aria-expanded="false">More options for Obsidian Forest</button>
          </div>
        </div>
      </div>
      <div>
        <span>Enjoy both takes</span>
        <div>
          <button type="button" aria-label="React">React</button>
          <button type="button" aria-label="Reply to message">Reply to message</button>
        </div>
        <button type="button" aria-label="More actions" aria-haspopup="menu">More actions</button>
      </div>
    </div>
  </div>
  <div>Producer is AI and can make mistakes.</div>
  <div id="composer">
    <textarea aria-label="Chat message" placeholder="Chat message"></textarea>
    <button type="button" aria-label="Add audio or image" aria-haspopup="menu" aria-expanded="false">Add audio or image</button>
    <button type="button" aria-label="Voice mode">Voice mode</button>
    <button type="button" id="btn-send" aria-label="Send message" disabled>Send message</button>
  </div>
  <div id="__next-route-announcer__" role="alert">Google Flow Music</div>
  <script>
    window.__mp3Clicked = 0;
    const composer = document.querySelector("#composer textarea");
    const sendBtn = document.querySelector("#btn-send");
    composer.addEventListener("input", () => { sendBtn.disabled = !composer.value.trim(); });

    const rootIds = () => Array.from(document.body.children);
    let savedNodes = null;
    function swapToPanel(panel) {
      if (!savedNodes) savedNodes = rootIds().filter(el => el.tagName !== "SCRIPT");
      savedNodes.forEach(el => el.remove());
      document.body.insertBefore(panel, document.body.querySelector("script"));
    }
    function restorePage() {
      if (!savedNodes) return;
      Array.from(document.body.children).filter(el => el.tagName !== "SCRIPT").forEach(el => el.remove());
      savedNodes.forEach(el => document.body.insertBefore(el, document.body.querySelector("script")));
      savedNodes = null;
    }

    document.querySelector("#btn-settings").addEventListener("click", () => {
      const menu = document.createElement("div");
      menu.setAttribute("role", "menu");
      menu.setAttribute("aria-label", "Settings menu");
      const plan = document.createElement("div");
      plan.setAttribute("role", "menuitem");
      plan.textContent = "avatar alice MEMBER";
      const credits = document.createElement("div");
      credits.setAttribute("role", "menuitem");
      credits.textContent = "2,500 credits";
      menu.append(plan, credits);
      swapToPanel(menu);
      const onKey = (e) => {
        if (e.key === "Escape") { document.removeEventListener("keydown", onKey); restorePage(); }
      };
      document.addEventListener("keydown", onKey);
    });

    document.querySelector("#btn-producer").addEventListener("click", () => {
      const dlg = document.createElement("div");
      dlg.setAttribute("role", "dialog");
      dlg.setAttribute("aria-label", "Producer settings");
      const model = document.createElement("button");
      model.setAttribute("aria-label", "Music model, Lyria 4");
      model.textContent = "Music model, Lyria 4";
      const close = document.createElement("button");
      close.setAttribute("aria-label", "Close");
      close.textContent = "Close";
      close.addEventListener("click", () => restorePage());
      dlg.append(model, close);
      swapToPanel(dlg);
    });

    function openTrackMenu(title) {
      const outer = document.createElement("div");
      outer.setAttribute("role", "menu");
      outer.setAttribute("aria-label", "More options for " + title);
      const share = document.createElement("div");
      share.setAttribute("role", "menuitem");
      share.textContent = "Share";
      const dl = document.createElement("div");
      dl.setAttribute("role", "menuitem");
      dl.setAttribute("tabindex", "0");
      dl.setAttribute("aria-expanded", "false");
      dl.id = "dl-item";
      dl.textContent = "Download";
      let subOpen = false;
      function openSub() {
        if (subOpen) return;
        subOpen = true;
        dl.setAttribute("aria-expanded", "true");
        const sub = document.createElement("div");
        sub.setAttribute("role", "menu");
        sub.setAttribute("aria-labelledby", "dl-item");
        ["M4A", "MP3", "WAV", "As stems"].forEach(fmt => {
          const item = document.createElement("div");
          item.setAttribute("role", "menuitem");
          item.textContent = fmt;
          if (fmt === "MP3") {
            item.addEventListener("click", () => { window.__mp3Clicked++; });
          }
          sub.appendChild(item);
        });
        outer.appendChild(sub);
      }
      // Exercise ArrowRight fallback: only expand on keyboard ArrowRight
      dl.addEventListener("keydown", (e) => { if (e.key === "ArrowRight") openSub(); });
      outer.append(share, dl);
      swapToPanel(outer);
    }

    document.querySelector("#more-1").addEventListener("click", () => openTrackMenu("Obsidian Woods"));
    document.querySelector("#more-2").addEventListener("click", () => openTrackMenu("Obsidian Forest"));
  </script>
</body>
</html>`;

async function startFixtureServer() {
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    if (pathname === "/music") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(MUSIC_FIXTURE_HTML);
      return;
    }
    if (pathname === "/music-session") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(MUSIC_SESSION_HTML);
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(FLOW_FIXTURE_HTML);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

async function waitForPortFile(portFile, chrome, timeoutMs = 20_000) {
  let failure;
  let log = "";
  chrome.stderr.setEncoding("utf8");
  chrome.stderr.on("data", chunk => { log = (log + chunk).slice(-1500); });
  chrome.once("error", error => { failure = error; });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (failure) throw failure;
    if (chrome.exitCode !== null || chrome.signalCode !== null) {
      throw new Error(`Headless Chrome exited before CDP startup (${chrome.signalCode ?? chrome.exitCode}): ${log}`);
    }
    const parsed = readDevToolsActivePort(portFile);
    if (parsed?.wsUrl) return parsed;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for DevToolsActivePort at ${portFile}: ${log}`);
}

const browserBin = findBrowserBin();
const hostedLinux = process.platform === "linux" && process.env.GITHUB_ACTIONS === "true"
  && process.env.RUNNER_ENVIRONMENT === "github-hosted";

test(
  "real headless Chrome CDP smoke: flow-cdp-driver & flow-music-cdp AX/DOM markers over Node WebSocket",
  { skip: !browserBin && !hostedLinux ? "No Chrome/Chromium binary available" : false, timeout: 50_000 },
  async () => {
    assert.ok(browserBin, "The hosted Linux job must exercise a real Chrome binary");
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cf-real-cdp-"));
    const userDataDir = path.join(tmpDir, "profile");
    fs.mkdirSync(userDataDir, { recursive: true, mode: 0o700 });
    const { server, baseUrl } = await startFixtureServer();
    let chrome = null;
    let driver = null;

    try {
      chrome = spawn(
        browserBin,
        [
          "--headless=new",
          // Match the Playwright job on disposable hosted Linux VMs. This
          // process only opens loopback fixtures in a fresh temporary profile.
          ...(hostedLinux || process.getuid?.() === 0 ? ["--no-sandbox"] : []),
          "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
          "--no-proxy-server",
          // On a sleeping Mac there may be no display clock to deliver input.
          ...(process.platform === "darwin"
            ? ["--use-mock-keychain", "--disable-gpu-vsync", "--disable-frame-rate-limit"]
            : []),
          "--disable-background-networking",
          "--disable-gpu",
          "--disable-dev-shm-usage",
          "--no-first-run",
          "--no-default-browser-check",
          "--remote-debugging-port=0",
          `--user-data-dir=${userDataDir}`,
          `${baseUrl}/flow`,
        ],
        { stdio: ["ignore", "ignore", "pipe"] }
      );

      const portEntry = await waitForPortFile(path.join(userDataDir, "DevToolsActivePort"), chrome);
      driver = createCdpFlowDriver({
        dataDir: tmpDir,
        getBrowserBin: () => browserBin,
        detectTargets: () => [portEntry],
      });

      const conn = await driver.attachExisting();
      assert.ok(conn, "expected attachExisting() to connect to live headless Chrome");

      // Open the local Flow Music fixture in a second tab via genuine CDP
      const created = await conn.send("Target.createTarget", { url: `${baseUrl}/music` }, { timeoutMs: 10_000 });
      assert.ok(created?.targetId);

      // Wait until both tabs finish loading their local HTTP fixtures
      let tabs = [];
      let musicTab = null;
      let flowTab = null;
      for (let i = 0; i < 40; i++) {
        tabs = await driver.listTabs(conn);
        flowTab = tabs.find((t) => t.url === `${baseUrl}/flow`);
        musicTab = tabs.find((t) => t.url === `${baseUrl}/music`);
        if (flowTab && musicTab) break;
        await sleep(100);
      }
      assert.ok(flowTab, "expected Flow fixture tab");
      assert.ok(musicTab, "expected Flow Music fixture tab");

      // Verify real CDP Runtime.evaluate on the Flow fixture tab (wait for document load)
      const flowTitle = await driver.withPageSession(conn, flowTab.id, async (sessionId) => {
        for (let i = 0; i < 40; i++) {
          const res = await conn.send(
            "Runtime.evaluate",
            { expression: "document.readyState === 'complete' ? document.title : ''", returnByValue: true },
            { sessionId, timeoutMs: 5_000 }
          );
          if (res?.result?.value) return res.result.value;
          await sleep(100);
        }
        return "";
      });
      assert.equal(flowTitle, "Google Flow – Real CDP Fixture");

      // Verify real CDP wakeQueue against non-Flow URL returns safe no-op without throwing
      assert.deepEqual(await driver.run({ op: "wakeQueue", ref: { tabId: flowTab.id, url: flowTab.url } }), {
        raised: false,
        deferred: false,
      });

      // Verify real CDP Accessibility.getFullAXTree + collectMusicDomMarkers + buildMusicAxTree
      const musicCheck = await driver.withPageSession(conn, musicTab.id, async (sessionId) => {
        // Wait for DOM readyState complete
        for (let i = 0; i < 30; i++) {
          const rs = await conn.send(
            "Runtime.evaluate",
            { expression: "document.readyState", returnByValue: true },
            { sessionId, timeoutMs: 5_000 }
          );
          if (rs?.result?.value === "complete") break;
          await sleep(100);
        }
        const axReply = await conn.send("Accessibility.getFullAXTree", {}, { sessionId, timeoutMs: 10_000 });
        const markers = await collectMusicDomMarkers(conn, sessionId);
        return { nodes: axReply?.nodes || [], markers };
      });

      assert.ok(musicCheck.nodes.length > 0, "expected real AX nodes from headless Chrome");
      assert.ok(musicCheck.markers.songDomIds.size >= 1, "expected real song-* DOM marker");
      assert.ok(
        [...musicCheck.markers.songDomIds.values()].includes(`song-${SONG_ID}`),
        `expected song-${SONG_ID} marker`
      );
      assert.ok(musicCheck.markers.announcerDomIds.size >= 1, "expected #__next-route-announcer__ DOM marker");

      const { index } = buildMusicAxTree(musicCheck.nodes, {
        docId: musicTab.id,
        docUrl: musicTab.url,
        songDomIds: musicCheck.markers.songDomIds,
        announcerDomIds: musicCheck.markers.announcerDomIds,
      });
      const roles = [...index.values()].map((n) => n.AXRole);
      assert.ok(roles.includes("AXLink"), "expected normalized AXLink from real Chrome AX tree");
      assert.ok(
        [...index.values()].some((n) => n.AXDOMIdentifier === `song-${SONG_ID}`),
        "expected song-* AXDOMIdentifier preserved in built AX tree"
      );
      // Announcer alert must be normalized away from AXAlert
      assert.equal(
        [...index.values()].some((n) => n.AXRole === "AXAlert"),
        false,
        "expected Next.js route announcer normalized away from AXAlert"
      );

      // Exercise createMusicCdp() end-to-end (inspect, draft, find, download with
      // 2-take clip-list reply and Radix Download > ArrowRight submenu)
      const sessionCreated = await conn.send("Target.createTarget", { url: `${baseUrl}/music-session` }, { timeoutMs: 10_000 });
      assert.ok(sessionCreated?.targetId);
      let sessionTab = null;
      for (let i = 0; i < 40; i++) {
        tabs = await driver.listTabs(conn);
        sessionTab = tabs.find((t) => t.url === `${baseUrl}/music-session`);
        if (sessionTab) break;
        await sleep(100);
      }
      assert.ok(sessionTab, "expected Flow Music session fixture tab");
      await driver.withPageSession(conn, sessionTab.id, async (sessionId) => {
        for (let i = 0; i < 30; i++) {
          const rs = await conn.send(
            "Runtime.evaluate",
            { expression: "document.readyState", returnByValue: true },
            { sessionId, timeoutMs: 5_000 }
          );
          if (rs?.result?.value === "complete") break;
          await sleep(100);
        }
      });

      const musicCdp = createMusicCdp({
        dataDir: tmpDir,
        cdp: {
          attachExisting: (signal) => driver.attachExisting(signal),
          listTabs: async (c, signal, timeoutMs) => {
            const list = await driver.listTabs(c, signal, timeoutMs);
            return list
              .filter((t) => t.id === sessionTab.id)
              .map((t) => ({ ...t, url: VIRTUAL_SESSION_URL }));
          },
          withPageSession: (c, tabId, fn, signal) => driver.withPageSession(c, tabId, async sid => {
            // Headless macOS can stop acknowledging input after a fixture
            // swaps a menu. Scope focus emulation to this loopback tab.
            if (process.platform === "darwin") {
              await c.send("Emulation.setFocusEmulationEnabled", { enabled: true }, { sessionId: sid, timeoutMs: 5_000, signal });
            }
            return fn(sid);
          }, signal),
          dispatchTrustedClick: (c, sid, pt, signal) => driver.dispatchTrustedClick(c, sid, pt, signal),
          close: () => {},
        },
      });

      const inspected = await musicCdp({ op: "inspect" });
      assert.equal(inspected.profile, "alice");
      assert.equal(inspected.model, "Lyria 4");
      assert.equal(inspected.credits, 2500);
      assert.equal(inspected.plan, "MEMBER");

      const drafted = await musicCdp({
        ...inspected,
        op: "draft",
        prompt: "Warm acoustic dusk theme",
      });
      assert.equal(drafted.drafted, true);

      const promptHash = createHash("sha256").update(PROMPT_TEXT, "utf8").digest("hex");
      const found = await musicCdp({ ref: inspected.ref, profile: inspected.profile, op: "find", promptHash });
      assert.equal(found.candidate, null);
      assert.deepEqual(found.candidates, [
        { id: SONG_ID, title: "Obsidian Woods", durationSec: 197 },
        { id: SONG_ID_2, title: "Obsidian Forest", durationSec: 148 },
      ]);

      let armed = 0;
      const dlReply = await musicCdp(
        {
          ref: inspected.ref,
          profile: inspected.profile,
          op: "download",
          promptHash,
          candidate: { id: SONG_ID_2, title: "Obsidian Forest", durationSec: 148 },
        },
        undefined,
        () => { armed++; }
      );
      assert.deepEqual(dlReply, { downloaded: true });
      assert.equal(armed, 1);

      const mp3Clicked = await driver.withPageSession(conn, sessionTab.id, async (sessionId) => {
        const res = await conn.send(
          "Runtime.evaluate",
          { expression: "window.__mp3Clicked", returnByValue: true },
          { sessionId, timeoutMs: 5_000 }
        );
        return res?.result?.value;
      });
      assert.equal(mp3Clicked, 1, "expected Radix Download > ArrowRight > MP3 click to fire once");
    } finally {
      try {
        driver?.close();
      } catch {}
      try {
        if (chrome?.pid && chrome.exitCode === null && chrome.signalCode === null) {
          // Wait for the process even after SIGKILL. Chrome helpers may
          // hold the diagnostic pipe open after the browser exits.
          await new Promise((resolve, reject) => {
            const kill = setTimeout(() => chrome.kill("SIGKILL"), 3_000);
            const timeout = setTimeout(() => reject(new Error("Fixture Chrome did not close")), 6_000);
            chrome.once("exit", () => {
              clearTimeout(kill);
              clearTimeout(timeout);
              resolve();
            });
            chrome.kill("SIGTERM");
          });
        }
      } finally {
        chrome?.stderr?.destroy();
        await new Promise((resolve) => server.close(resolve));
        // Chrome helpers may finish writing Default/ after the main process
        // closes. Retry only removal of this test's private temporary tree.
        await fs.promises.rm(tmpDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 75 });
      }
    }
  }
);
