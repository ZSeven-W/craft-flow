import assert from "node:assert/strict";
import {readFileSync,existsSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {dirname, resolve} from "node:path";
import test from "node:test";

const root=fileURLToPath(new URL("../",import.meta.url));
const read=file=>readFileSync(resolve(root,file),"utf8");
const {version, displayName}=JSON.parse(read("plugin.json"));
// Windows remains an independent preview until its own release checks pass.
const stable=version;
const publishedPreview="0.7.0";

test("Mac stable and Windows preview have separate download and update paths",()=>{
  for (const file of ["package.json","package-lock.json"]) assert.equal(JSON.parse(read(file)).version,version);
  const download="https://github.com/ZSeven-W/craft-flow/releases/download/v";
  assert.equal(displayName,"Craft Flow");
  const url=download+stable+"/";
  for (const guide of ["docs/INSTALL_AGENT.md","docs/FLOW_QUICKSTART.md"]) {
    assert.ok(read(guide).includes("/releases/tag/v"+stable+")"),guide);
    assert.doesNotMatch(read(guide),/releases\/tag\/v[\d.]+-preview\)/);
  }
  const preview=read("docs/WINDOWS_QUICKSTART.md").match(/^# Craft Flow · Windows x64 预览版 (\d+\.\d+\.\d+)$/m)?.[1];
  assert.equal(preview,publishedPreview);

  assert.ok(read("docs/INSTALL_AGENT.md").includes("/releases/tag/v"+preview+"-windows-preview)"));
  const windows=download+preview+"-windows-preview/Craft-Flow-"+preview+"-Windows-x64-preview.zip";
  for (const guide of ["README.md","docs/README.zh-CN.md"]) {
    const body=read(guide);
    assert.ok(body.includes("/releases/tag/v"+stable+")"));
    assert.doesNotMatch(body,/releases\/(?:tag|download)\/v[\d.]+-preview\b/);
    assert.ok(body.indexOf(url+"Craft-Flow-"+stable+"-Mac.zip")<body.indexOf("-windows-preview"));
    assert.match(body,/manual(?:ly)? once|手动安装一次/);
    for (const name of ["Craft-Flow-"+stable+"-Mac.zip","Craft-Flow-Mac.html"]) {
      assert.ok(body.includes("]("+url+name+")"),guide+" → "+name);
    }
    assert.ok(body.includes("`%USERPROFILE%\\.gemini\\config\\plugins\\`"));
    assert.ok(body.includes("`~/.gemini/config/plugins/`"));
    assert.match(body,/Antigravity App 2\.34\.0/);
    assert.match(body,/unsigned|未签名/);
    assert.ok(body.includes("]("+windows+")"));
    assert.ok(!body.includes(url+"Craft-Flow-"+stable+"-Windows"));
    assert.ok(!body.includes(download+version+"-preview/Craft-Flow-"+version+"-Windows"));
    assert.match(body,/generate_video/);
    assert.match(body,/\.\/screenshots\/|docs\/screenshots\//);
    assert.doesNotMatch(body,/\b0\.2\.0\b|git clone|--with-flow-link/);
    for (const [,link] of body.matchAll(/\]\(([^)]+)\)/g)) {
      if (/^https:|^#/i.test(link)) continue;
      assert.ok(existsSync(resolve(root,dirname(guide),link.split("#")[0])),guide+" → "+link);
    }
  }
});


test("Linux stable uses the main release tag and explains the transition to in-panel updates",()=>{
  const tag="v"+version;
  assert.ok(read("packaging/arch/PKGBUILD").includes("\npkgver="+version+"\n"));
  const base="https://github.com/ZSeven-W/craft-flow/releases/";
  const zip=base+"download/"+tag+"/Craft-Flow-"+version+"-Linux.zip";
  for (const file of ["README.md","docs/README.zh-CN.md","docs/LINUX_QUICKSTART.md"]) {
    assert.ok(read(file).includes("]("+zip+")"),file);
  }
  for (const file of ["docs/INSTALL_AGENT.md","docs/LINUX_QUICKSTART.md"]) {
    assert.ok(read(file).includes(base+"tag/"+tag+")"),file);
    assert.match(read(file),/0\.5\.10[^\n]*manually once/i);
    assert.ok(read(file).toLowerCase().includes("install "+version+" manually once"),file);
    assert.match(read(file),/Settings → Check for updates/);
  }
  for (const file of [
    "README.md",
    "docs/README.zh-CN.md",
    "docs/CREATIVE_TOOLS.zh-CN.md",
    "docs/INSTALL_AGENT.md",
    "docs/LINUX_QUICKSTART.md",
    "docs/COMMUNITY_PLAZA.md",
    "docs/FLAGSHIP_WORKFLOWS.md",
    "install.sh",
  ]) {
    assert.doesNotMatch(read(file),/-linux-preview|Linux (?:preview|预览版)|updates are manual|后续需手动更新/i,file);
  }
});

test("Mac release labels and declared versions agree in the panel, server, installer and demo",()=>{
  for (const file of ["plugin.json","docs/FLOW_QUICKSTART.md","docs/flow-demo.html.in","README.md","docs/README.zh-CN.md"]) {
    assert.doesNotMatch(read(file), /Mac(?:OS)? (?:beta|测试版)|下载测试版|Download beta ZIP/i, file);
  }
  assert.match(read("docs/flow-demo.html.in"), /Mac 正式版/);
  for (const file of ["src/server.mjs","src/ui/app.ts"]) {
    assert.ok(read(file).includes('version: "'+version+'"'),file);
  }
  assert.equal(JSON.parse(read("package-lock.json")).packages[""].version,version);
});
