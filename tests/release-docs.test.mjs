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


test("Linux preview keeps its own ZIP and explains the transition to in-panel updates",()=>{
  const tag="v"+version+"-linux-preview";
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
    assert.doesNotMatch(read(file),/updates are manual|后续需手动更新/i);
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

test("Lyria 4 and Flow Music release copy has no stale experimental labels",()=>{
  const stale=/Experimental Flow Music|Flow Music is experimental|Flow Music 是实验功能|Flow Music 仍属实验功能|The Mac integration is experimental|实验性 Flow Music|For experimental music|Flow Music 实验功能|试用(?:免 Key )?(?:配乐|Flow Music)|Try (?:keyless music|Flow Music)/i;
  const targets=[
    "plugin.json",
    "skills/craft-flow/SKILL.md",
    "README.md",
    "docs/README.zh-CN.md",
    "docs/CREATIVE_TOOLS.md",
    "docs/CREATIVE_TOOLS.zh-CN.md",
    "docs/FLOW_QUICKSTART.md",
    "docs/LINUX_QUICKSTART.md",
    "docs/flow-demo.html.in",
  ];
  for (const file of targets) {
    assert.doesNotMatch(read(file).replace(/\s+/g," "), stale, file);
  }
  assert.match(read("plugin.json"), /Flow Music uses separate music credits/);
  assert.match(read("skills/craft-flow/SKILL.md"), /uses separate music credits without an API key/);
  assert.match(read("skills/craft-flow/SKILL.md"), /Never call the app-only `studio_flow_music` from chat/);
  assert.match(read("README.md"), /\*\*Lyria 4 · Flow Music\*\*/);
  assert.match(read("README.md"), /Use keyless music on Mac(?: and Linux|,? Linux)?,? or in the Windows (?:preview|and Linux previews)/);
  assert.match(read("README.md"), /Music uses separate credits\. The cost per request is unknown/);
  assert.match(read("README.md"), /If one reply contains two to four identifiable tracks/);
  assert.match(read("README.md"), /Experimental Ego-lite support/);
  assert.match(read("README.md"), /Windows 11, we tested importing an existing track/);
  assert.match(read("docs/README.zh-CN.md"), /\*\*Lyria 4 · Flow Music\*\*/);
  assert.match(read("docs/README.zh-CN.md"), /Mac(?:[、和]\s*Linux)?\s*正式版[、，]\s*Windows (?:和 Linux )?预览版均可使用免 Key 配乐/);
  assert.match(read("docs/README.zh-CN.md"), /如果同一条回复里能识别出 2 至 4 首歌/);
  assert.match(read("docs/CREATIVE_TOOLS.md"), /Use Flow Music in the audio panel/);
  assert.match(read("docs/CREATIVE_TOOLS.md"), /Music credits are separate from image and video credits/);
  assert.match(read("docs/CREATIVE_TOOLS.md"), /cost unknown/);
  assert.match(read("docs/CREATIVE_TOOLS.zh-CN.md"), /可在面板使用 Flow Music/);
  assert.match(read("docs/CREATIVE_TOOLS.zh-CN.md"), /音乐积分与图片、视频积分分开计算/);
  assert.match(read("docs/FLOW_QUICKSTART.md"), /Send once · cost unknown/);
  assert.match(read("docs/FLOW_QUICKSTART.md"), /发送一次 · 扣点未知/);
  assert.match(read("docs/LINUX_QUICKSTART.md"), /For keyless music/);
  assert.match(read("docs/LINUX_QUICKSTART.md"), /使用配乐/);
  assert.match(read("docs/flow-demo.html.in"), /Flow Music 配乐使用独立的音乐积分/);
});
