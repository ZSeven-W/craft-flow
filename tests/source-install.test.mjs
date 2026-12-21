import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const gallery = "https://raw.githubusercontent.com/ZSeven-W/craft-flow/main/docs/screenshots/";

function verifyGuide(folder, file) {
  const guide = path.join(folder, file);
  const text = fs.readFileSync(guide, "utf8");
  const links = text.matchAll(/(?:\]\(\s*|(?:src|href)\s*=\s*["'])([^\s"')]+)/g);
  for (const [, url] of links) {
    if (url.startsWith(gallery)) {
      const screenshot = url.slice(gallery.length);
      assert.ok(fs.existsSync(path.join(root, "docs/screenshots", screenshot)), file + " → " + url);
    } else if (!/^(?:#|[a-z][a-z0-9+.-]*:)/i.test(url)) {
      const relative = decodeURIComponent(url.split(/[?#]/)[0]);
      const target = path.resolve(path.dirname(guide), relative);
      assert.ok(target.startsWith(folder + path.sep) && fs.existsSync(target), file + " → " + url);
    }
  }
}

test("Bash source install keeps the guides and cover art, excludes Windows helpers and opens with Chrome setup", {
  skip: process.platform === "win32" || !fs.existsSync("/bin/bash")
}, t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-source-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const home = path.join(tmp, "isolated home");
  const checkout = path.join(tmp, "源码 checkout");
  const installed = path.join(home, ".gemini/config/plugins/craft-flow");
  const data = path.join(home, ".gemini/antigravity/plugin_data/craft-flow");
  fs.mkdirSync(checkout);
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, "flow-pending.json"), "untouched");
  for (const file of ["install.sh", "plugin.json", "mcp_config.json", "LICENSE", "assets", "skills", "dist", "README.md", "docs"]) {
    fs.cpSync(path.join(root, file), path.join(checkout, file), {
      recursive: true, filter: src => !["screenshots", "windows"].includes(path.basename(src))
    });
  }
  // Exercise the file list even in checkouts without a native Windows build.
  fs.mkdirSync(path.join(checkout, "dist/windows"));
  fs.writeFileSync(path.join(checkout, "dist/windows/flow-ui.exe"), "excluded");
  fs.writeFileSync(path.join(checkout, "dist/local.log"), "excluded");
  fs.writeFileSync(path.join(checkout, "docs/links.md"), [
    "![example](./screenshots/zh-extract-3d.png)",
    '<img src="screenshots/en-extract-3d.png">',
    "[Mac](FLOW_QUICKSTART.md) [Windows](WINDOWS_QUICKSTART.md) [Checks](WINDOWS_VERIFY.md)"
  ].join("\n"));
  const env = {
    PATH: path.dirname(process.execPath) + path.delimiter + process.env.PATH,
    HOME: home, USERPROFILE: home, TMPDIR: tmp,
    XDG_CONFIG_HOME: path.join(home, ".config"), XDG_DATA_HOME: path.join(home, ".local/share")
  };
  const run = (...args) => execFileSync("/bin/bash", ["install.sh", ...args], {
    cwd: checkout, env, encoding: "utf8", stdio: "pipe", timeout: 30000
  });
  const output = run();
  assert.match(output, /Craft Flow → Google Flow/);
  assert.match(output, /Chrome/);
  assert.match(output, /无需 API Key/);
  assert.doesNotMatch(output, /内置浏览器|对话助手/);
  if (process.platform === "darwin") assert.match(output, /辅助功能/);
  if (process.platform === "linux") assert.match(output, /AT-SPI2/);
  const expectedDist = process.platform === "linux" && fs.existsSync(path.join(checkout, "dist/linux/flow-ui.py"))
    ? ["app.html", "linux", "plaza", "server.cjs", "workflows"]
    : ["app.html", "plaza", "server.cjs", "workflows"];
  assert.deepEqual(fs.readdirSync(path.join(installed, "dist")).sort(), expectedDist);
  for (const excluded of ["docs/screenshots", "docs/flow-demo.html.in", "flow-link", "node_modules"]) {
    assert.equal(fs.existsSync(path.join(installed, excluded)), false);
  }
  const read = file => fs.readFileSync(path.join(installed, file), "utf8");
  assert.equal(read("docs/links.md").split(gallery).length, 3);
  assert.ok(path.isAbsolute(JSON.parse(read("mcp_config.json")).mcpServers.studio.command));
  assert.equal(JSON.parse(fs.readFileSync(path.join(checkout, "mcp_config.json"))).mcpServers.studio.command, "node");
  verifyGuide(installed, "README.md");
  for (const file of fs.readdirSync(path.join(checkout, "docs"))) {
    if (file.endsWith(".md")) verifyGuide(installed, "docs/" + file);
    if (/^hero-preview(?:-zh)?\.png$/.test(file)) {
      assert.ok(fs.readFileSync(path.join(installed, "docs", file)).equals(fs.readFileSync(path.join(checkout, "docs", file))));
    }
  }
  assert.match(run("--status"), /dist\/workflows \+ dist\/plaza/);
  run("--uninstall");
  assert.equal(fs.existsSync(installed), false);
  assert.equal(fs.readFileSync(path.join(data, "flow-pending.json"), "utf8"), "untouched");
});
