import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");

fs.mkdirSync(DIST, { recursive: true });

// 1. Bundle MCP server into a standalone CommonJS file (zero runtime node_modules needed)
await esbuild.build({
  entryPoints: [path.join(ROOT, "src", "server.mjs")],
  outfile: path.join(DIST, "server.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  sourcemap: false,
  minify: false,
  logLevel: "info",
});

// 2. Bundle MCP App UI into a single self-contained HTML file (CSP compliant)
const uiEntry = fs.existsSync(path.join(ROOT, "src", "ui", "app.ts"))
  ? path.join(ROOT, "src", "ui", "app.ts")
  : path.join(ROOT, "src", "ui", "app.js");

const uiBuild = await esbuild.build({
  entryPoints: [uiEntry],
  bundle: true,
  write: false,
  platform: "browser",
  format: "iife",
  target: "es2022",
  minify: false,
  logLevel: "info",
});

const jsBundle = uiBuild.outputFiles[0].text.replace(/<\/script>/gi, "<\\/script>");
const cssText = fs
  .readFileSync(path.join(ROOT, "src", "ui", "styles.css"), "utf8")
  .replace(/<\/style>/gi, "<\\/style>");
const htmlShell = fs.readFileSync(path.join(ROOT, "src", "ui", "index.html"), "utf8");

const singleHtml = htmlShell
  .replace("/* __CRAFT_FLOW_CSS__ */", () => cssText)
  .replace("/* __CRAFT_FLOW_JS__ */", () => jsBundle);

const outHtmlPath = path.join(DIST, "app.html");
fs.writeFileSync(outHtmlPath, singleHtml, "utf8");

// 3. Copy built-in official Flow Packs & Plaza registry into dist/
const srcWorkflows = path.join(ROOT, "src", "workflows");
const dstWorkflows = path.join(DIST, "workflows");
if (fs.existsSync(srcWorkflows)) {
  fs.rmSync(dstWorkflows, { recursive: true, force: true });
  fs.cpSync(srcWorkflows, dstWorkflows, { recursive: true });
}

const srcPlaza = path.join(ROOT, "src", "plaza");
const dstPlaza = path.join(DIST, "plaza");
if (fs.existsSync(srcPlaza)) {
  fs.rmSync(dstPlaza, { recursive: true, force: true });
  fs.cpSync(srcPlaza, dstPlaza, { recursive: true });
}

const srcLinuxHelper = path.join(ROOT, "native", "linux", "flow-ui.py");
const dstLinuxDir = path.join(DIST, "linux");
if (fs.existsSync(srcLinuxHelper)) {
  fs.mkdirSync(dstLinuxDir, { recursive: true });
  const dstLinuxHelper = path.join(dstLinuxDir, "flow-ui.py");
  fs.copyFileSync(srcLinuxHelper, dstLinuxHelper);
  fs.chmodSync(dstLinuxHelper, 0o755);
}

const serverKb = (fs.statSync(path.join(DIST, "server.cjs")).size / 1024).toFixed(1);
const htmlKb = (fs.statSync(outHtmlPath).size / 1024).toFixed(1);
console.log(`[craft-flow build] dist/server.cjs (${serverKb} KB) | dist/app.html (${htmlKb} KB) | dist/workflows + dist/plaza + dist/linux copied`);
