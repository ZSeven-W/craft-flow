import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");

fs.mkdirSync(DIST, { recursive: true });

// An enclosing workspace's tsconfig must not change the shipped bundles.
const tsconfigRaw = {};

// 1. Bundle MCP server into a standalone CommonJS file (zero runtime node_modules needed)
await esbuild.build({
  tsconfigRaw,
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
  tsconfigRaw,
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
const cssText = ["styles.css", "submission.css", "plaza-previews.css"]
  .map(file => fs.readFileSync(path.join(ROOT, "src", "ui", file), "utf8"))
  .join("\n")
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

  // 0.6.0's in-app updater only accepts flow.json and the entry script.
  // Ship the same auditable Python entry with its read-only data inlined as
  // string literals. Never add executable helpers or relax the ZIP allowlist.
  for (const [id, assets] of Object.entries({
    "gear-foundry": { CATALOG: "catalog.json", INVENTORY: "inventory.html" },
    "sticker-factory": { CATALOG: "catalog.json" },
  })) {
    const dir = path.join(dstWorkflows, id);
    const entry = path.join(dir, "run.py");
    if (!fs.lstatSync(dir).isDirectory() || !fs.lstatSync(entry).isFile()) {
      throw new Error("Invalid workflow entry: " + id);
    }
    let code = fs.readFileSync(entry, "utf8");
    for (const [key, name] of Object.entries(assets)) {
      const file = path.join(dir, name);
      if (!fs.lstatSync(file).isFile()) throw new Error("Invalid asset: " + file);
      const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
      const marker = new RegExp("^BUNDLED_" + key + " = None$", "gm");
      if (!text.trim() || code.match(marker)?.length !== 1) {
        throw new Error("Missing workflow resource or unique marker: " + id + "/" + name);
      }
      code = code.replace(marker, () => "BUNDLED_" + key + " = " + JSON.stringify(text));
      fs.unlinkSync(file);
    }
    fs.writeFileSync(entry, code, "utf8");
  }
}

const srcPlaza = path.join(ROOT, "src", "plaza");
const dstPlaza = path.join(DIST, "plaza");
if (fs.existsSync(srcPlaza)) {
  fs.rmSync(dstPlaza, { recursive: true, force: true });
  fs.cpSync(srcPlaza, dstPlaza, { recursive: true });
}

const serverKb = (fs.statSync(path.join(DIST, "server.cjs")).size / 1024).toFixed(1);
const htmlKb = (fs.statSync(outHtmlPath).size / 1024).toFixed(1);
console.log(`[craft-flow build] dist/server.cjs (${serverKb} KB) | dist/app.html (${htmlKb} KB) | dist/workflows + dist/plaza copied`);
