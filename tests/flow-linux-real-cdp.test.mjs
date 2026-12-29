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
} from "../src/engines/flow-music-cdp.mjs";

const SONG_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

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

async function startFixtureServer() {
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    if (pathname === "/music") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(MUSIC_FIXTURE_HTML);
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
          ...(process.platform === "darwin" ? ["--use-mock-keychain"] : []),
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
    } finally {
      try {
        driver?.close();
      } catch {}
      if (chrome?.pid && chrome.exitCode === null && chrome.signalCode === null) {
        chrome.kill("SIGTERM");
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            try {
              chrome.kill("SIGKILL");
            } catch {}
            resolve();
          }, 3_000);
          chrome.once("exit", () => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
);
