// Developer-only smoke test. Run with two local preview ZIPs and the new
// SHA256.txt as arguments. All writes are in a fresh, disposable home.
// Optional --online checks the public listing and current release separately.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {createUpdater,unpackUpdate,releaseBytes,selectRelease,verifiedDownload} from "../src/engines/plugin-update.mjs";

const sha=data=>createHash("sha256").update(data).digest("hex");
const platform=process.platform;
const win=platform==="win32";
const linux=platform==="linux";
function load(file) {
  const name=path.basename(file);
  const asset=/^Craft-Flow-(\d+\.\d+\.\d+)-(Mac|Windows-x64|Linux)(?:-preview)?\.zip$/.exec(name);
  const expected=win?"Windows-x64":linux?"Linux":"Mac";
  assert.equal(asset?.[2],expected,"Use same-platform preview ZIPs");
  assert.ok(linux||name.endsWith("-preview.zip"),"Use preview ZIPs");
  const version=asset[1],zip=fs.readFileSync(file);
  const tagSuffix=win?"-windows-preview":linux?"-linux-preview":"-preview";
  return {version,name,zip,tag:"v"+version+tagSuffix};
}

function verifyService(root,dataDir,home,version) {
  const messages=[
    {id:1,method:"initialize",params:{protocolVersion:"2024-11-05",capabilities:{},clientInfo:{name:"check-update",version:"1"}}},
    {method:"notifications/initialized",params:{}},
    {id:2,method:"tools/list",params:{}},
    {id:3,method:"tools/call",params:{name:"studio_plugin_update",arguments:{action:"install",id:"not-an-offer"}}},
    {id:4,method:"resources/read",params:{uri:"ui://craft-flow/app.html"}},
  ];
  const out=execFileSync(process.execPath,[path.join(root,"dist/server.cjs"),"--data-dir="+dataDir],{
    cwd:root,encoding:"utf8",timeout:30000,maxBuffer:12*1024*1024,windowsHide:true,
    env:{HOME:home,USERPROFILE:home,SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,TMP:home,TEMP:home,TMPDIR:home},
    input:messages.map(m=>JSON.stringify({jsonrpc:"2.0",...m})).join("\n")+"\n"
  });
  const rows=out.trim().split("\n").map(s=>JSON.parse(s));
  const result=id=>rows.find(r=>r.id===id)?.result;
  assert.equal(result(1)?.serverInfo?.version,version);
  assert.deepEqual(result(2)?.tools?.find(t=>t.name==="studio_plugin_update")?._meta?.ui?.visibility,["app"]);
  assert.equal(result(3)?.structuredContent?.reason,"expired");
  assert.ok(result(4)?.contents?.[0]?.text.includes("cf-update-badge"));
  if(win)for(const binary of ["flow-ui.exe","flow-media.exe"]){
    const check=execFileSync(path.join(root,"dist/windows",binary),["--self-test"],{timeout:15000,windowsHide:true});
    assert.equal(JSON.parse(check).ok,true);
    console.log(binary,"OK");
  }
  console.log("MCP",version,"+ UI OK");
}

async function main() {
  const [oldFile,newFile,sumsFile]=process.argv.slice(2);
  const old=load(oldFile),next=load(newFile);
  const sums=fs.readFileSync(sumsFile);
  assert.equal(sums.toString().trim(),sha(next.zip)+"  "+next.name);
  const initial=await unpackUpdate(old.zip,platform,old.version,"preview");
  console.log(platform,process.arch,"isolated preview",old.version,"->",next.version);
  const assets=new Map();
  function metadata(name,data){
    const url="https://github.com/ZSeven-W/craft-flow/releases/download/"+next.tag+"/"+name;
    assets.set(url,data);
    return {name,state:"uploaded",browser_download_url:url,size:data.length,digest:"sha256:"+sha(data)};
  }
  const rows=Buffer.from(JSON.stringify([{tag_name:next.tag,draft:false,prerelease:true,published_at:new Date().toISOString(),
    assets:[metadata(next.name,next.zip),metadata("SHA256.txt",sums)]}]));
  const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"cf-upgrade-")));
  const cwd=process.cwd();
  try{
    const config=path.join(home,".gemini/config"),root=path.join(config,"plugins/craft-flow");
    const dataDir=path.join(home,".gemini/antigravity/plugin_data/craft-flow");
    const local=JSON.parse(initial.get("mcp_config.json"));
    local.mcpServers.studio.command=process.execPath;
    initial.set("mcp_config.json",Buffer.from(JSON.stringify(local)));
    for(const [file,bytes] of initial){
      fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});
      fs.writeFileSync(path.join(root,file),bytes);
    }
    fs.mkdirSync(dataDir,{recursive:true});
    const sentinel=path.join(dataDir,"config.json");
    fs.writeFileSync(sentinel,'{"uiLocale":"zh"}');
    process.chdir(root);
    let mode="bad",queries=0;
    const get=async url=>{
      if(url==="https://api.github.com/repos/ZSeven-W/craft-flow/releases?per_page=50"){queries++;return rows;}
      assert.ok(assets.has(url));
      const bytes=Buffer.from(assets.get(url));
      if(mode==="bad" && url.endsWith(".zip"))bytes[0]^=1;
      return bytes;
    };
    const rename=(from,to)=>{
      if(mode==="locked" && path.basename(from)==="next")throw new Error("simulated file in use");
      fs.renameSync(from,to);
    };
    const update=createUpdater({root,dataDir,current:old.version,home,get,rename});
    const original=dir=>{
      for(const [file,bytes] of initial)assert.ok(fs.readFileSync(path.join(dir,file)).equals(bytes),file);
    };
    for(mode of ["bad","locked","offline","ok"]){
      const offer=await update({action:"check"});
      assert.equal(offer.state,"available",JSON.stringify(offer));
      assert.equal(offer.version,next.version);
      assert.equal((await update({action:"auto"})).id,offer.id);
      if(mode==="offline"){
        const offline=createUpdater({root,dataDir,current:old.version,home,
          get:async url=>{if(assets.has(url))throw new Error("Disconnected");return rows;},
          rename:(from,to)=>{if(path.basename(from)==="next")throw new Error("test rollback");fs.renameSync(from,to);}});
        const check=await offline({action:"check"});
        const interrupted=await offline({action:"install",id:check.id});
        assert.equal(interrupted.reason,"download");
        const local=await offline({action:"install",id:interrupted.id,archive:next.zip.toString("base64")});
        assert.equal(local.reason,"disk");
        original(root);
        console.log("local ZIP after network failure + rollback OK");
        continue;
      }
      const result=await update({action:"install",id:offer.id});
      assert.equal(fs.readFileSync(sentinel,"utf8"),'{"uiLocale":"zh"}');
      assert.equal(process.cwd(),root);
      assert.ok(fs.readFileSync(path.join(root,"mcp_config.json")).equals(initial.get("mcp_config.json")));
      if(mode!=="ok"){
        assert.equal(result.reason,mode==="bad"?"checksum":"disk",JSON.stringify(result));
        original(root);
        console.log(mode==="bad"?"corrupt package refused":"simulated swap failure rolled back","OK");
      }else{
        assert.equal(result.state,"installed",JSON.stringify(result));
        original(path.join(config,"craft-flow-backups",result.backup,"craft-flow"));
        assert.equal(JSON.parse(fs.readFileSync(path.join(root,"plugin.json"))).version,next.version);
        assert.equal(queries,4);
        console.log("swap, backup, data and launcher OK");
        verifyService(root,dataDir,home,next.version);
      }
    }
  }finally{
    process.chdir(cwd);
    fs.rmSync(home,{recursive:true,force:true});
  }
  console.log("TEMP CLEANUP OK");
  if(process.argv.includes("--online")){
    const rows=JSON.parse(await releaseBytes("https://api.github.com/repos/ZSeven-W/craft-flow/releases?per_page=50",2097152));
    const live=selectRelease(rows,platform,"preview");
    console.log("GitHub preview",live.tag);
    const data=await verifiedDownload(live);
    assert.equal(sha(data),live.zip.hash);
    if(live.tag===old.tag)assert.ok(data.equals(old.zip));
    console.log("GitHub download and SHA256 OK");
  }
  console.log("PASS");
}
main().catch(error=>{console.error(error);process.exitCode=1;});
