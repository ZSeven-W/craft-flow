import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {execFileSync,spawnSync} from "node:child_process";
import {createUpdater,selectRelease,releaseBytes,unpackUpdate,verifiedDownload} from "../src/engines/plugin-update.mjs";

const hash=b=>createHash("sha256").update(b).digest("hex");
const zipAvailable=!spawnSync("zip",["-v"],{stdio:"ignore"}).error;
const pythonAvailable=!spawnSync("python3",["--version"],{stdio:"ignore"}).error;
const canZip=zipAvailable||pythonAvailable;
const config=fs.readFileSync(new URL("../mcp_config.json",import.meta.url));
const api="https://api.github.com/repos/ZSeven-W/craft-flow/releases?per_page=50";

function release(channel="preview",version="0.10.0",zip=Buffer.from("package")) {
  const win=channel==="win",linuxPreview=channel==="linux-preview",linuxStable=channel==="linux-stable";
  const stable=channel==="stable" || linuxStable;
  const tag_name="v"+version+(win?"-windows-preview":linuxPreview?"-linux-preview":stable?"":"-preview");
  const file="Craft-Flow-"+version+(win?"-Windows-x64-preview":(linuxPreview||linuxStable)?"-Linux":stable?"-Mac":"-Mac-preview")+".zip";
  const sums=Buffer.from(hash(zip)+"  "+file+"\n");
  const data=new Map();
  const asset=(name,bytes)=>{
    const browser_download_url="https://github.com/ZSeven-W/craft-flow/releases/download/"+tag_name+"/"+name;
    data.set(browser_download_url,bytes);
    return {name,state:"uploaded",browser_download_url,size:bytes.length,digest:"sha256:"+hash(bytes)};
  };
  const row={tag_name,published_at:"2026-01-01",draft:false,prerelease:!stable,
    assets:[asset(file,zip),asset("SHA256.txt",sums)]};
  return {data,row};
}

function setup(t,{win=false,linux=false,stable=false,displayName,zip,override={}}={}) {
  const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"cf-test-")));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const root=path.join(home,".gemini/config/plugins/craft-flow"),dataDir=path.join(home,"data");
  const manifest=path.join(root,"plugin.json");
  fs.mkdirSync(root,{recursive:true});
  fs.mkdirSync(dataDir);
  const current="0.9.9";
  const label=displayName??(win?"Craft Flow (Windows Preview)":linux?(stable?"Craft Flow (Linux)":"Craft Flow (Linux Preview)"):stable?"Craft Flow":"Craft Flow (Preview)");
  const original=JSON.stringify({name:"craft-flow",version:current,displayName:label});
  fs.writeFileSync(manifest,original);
  fs.writeFileSync(path.join(root,"mcp_config.json"),config);
  const kind=win?"win":linux?(stable?"linux-stable":"linux-preview"):stable?"stable":"preview";
  const {row,data}=release(kind,"0.10.0",zip);
  const calls=[];
  const get=async url=>{
    calls.push(url);
    if(url===api)return Buffer.from(JSON.stringify([row]));
    assert.ok(data.has(url));
    return data.get(url);
  };
  const options={home,root,dataDir,current,platform:win?"win32":linux?"linux":"darwin",arch:"x64",get,...override};
  const update=createUpdater(options);
  const install=async args=>update({action:"install",id:(await update({action:"check"})).id,...args});
  return {home,root,dataDir,manifest,original,update,install,calls,row,data,options};
}

test("unsupported platforms fail closed without querying GitHub",async t=>{
  const f=setup(t,{override:{platform:"freebsd"}});
  for (const action of ["auto","check","stable"]) {
    const result=await f.update({action});
    assert.equal(result.platform,undefined);
    assert.equal(result.reason,"unsupported");
    assert.equal(result.id,undefined);
  }
  assert.equal(f.calls.length,0);
});

test("releases sort numerically and never cross channels, platforms, drafts or origins",()=>{
  const rows=[release("stable","1.0.0").row,release("preview","0.9.9").row,release().row,
    {...release("preview","2.0.0").row,draft:true},release("win","0.12.1").row];
  assert.equal(selectRelease(rows,"darwin","preview").version,"0.10.0");
  assert.equal(selectRelease(rows,"darwin","stable").version,"1.0.0");
  assert.equal(selectRelease(rows,"win32","preview").version,"0.12.1");
  assert.throws(()=>selectRelease(rows,"win32","stable"));
  for(const change of [{browser_download_url:"https://example.com/not-the-package.zip"},{state:"new"},{size:1e9},{digest:null}]){
    const r=release().row;
    Object.assign(r.assets[0],change);
    assert.throws(()=>selectRelease([r],"darwin","preview"));
  }
});

test("a partial download retries only the lost segment and verifies the final range",async()=>{
  const b=Buffer.alloc(600000,42);
  const ranges=[];
  const out=await releaseBytes("https://github.com/test.zip",b.length,undefined,async (url,o)=>{
    const range=o.headers.Range;
    ranges.push(range);
    if(ranges.length===2)throw new Error("interrupted");
    const [start,end]=range.slice(6).split("-").map(Number);
    return {status:206,headers:{"content-range":"bytes "+start+"-"+end+"/"+b.length},buffer:b.subarray(start,end+1)};
  });
  assert.ok(b.equals(out));
  assert.deepEqual(ranges,["bytes=0-262143","bytes=262144-524287","bytes=262144-524287","bytes=524288-599999"]);
  await assert.rejects(releaseBytes("https://github.com/test.zip",b.length,undefined,
    async()=>({status:206,headers:{"content-range":"bytes 0-1/2"},buffer:b})),/checksum/);
  assert.equal(await releaseBytes("https://github.com/test.zip",b.length,undefined,async()=>({status:200,buffer:b})),b);
});

test("auto only reads public metadata, deduplicates checks, expires approval and rejects caller URLs",async t=>{
  let now=1;
  const {calls,update,manifest,original}=setup(t,{override:{now:()=>now}});
  const [a,b]=await Promise.all([update({action:"auto"}),update({action:"check"})]);
  assert.equal(a.state,"available");
  assert.equal(a.id,b.id);
  assert.equal((await update({action:"auto"})).id,a.id);
  assert.equal((await update({action:"install",id:a.id,url:"file:///tmp"})).reason,"request");
  now=a.expires;
  assert.equal((await update({action:"install",id:a.id})).reason,"expired");
  assert.notEqual((await update({action:"auto"})).id,a.id);
  assert.deepEqual(calls,[api]);
  assert.equal(fs.readFileSync(manifest,"utf8"),original);
});

test("unrecognized locations, changed versions, pending tasks and active monitors block installation",async t=>{
  const f=setup(t);
  for(const args of [{root:f.home},{dataDir:f.root},{dataDir:path.join(f.root,"sub")}])
    assert.equal((await createUpdater({...f.options,...args})({action:"check"})).reason,"location");
  const offer=await f.update({action:"check"});
  fs.writeFileSync(f.manifest,f.original.replace("0.9.9","0.9.8"));
  assert.equal((await f.update({action:"install",id:offer.id})).reason,"changed");
  fs.writeFileSync(f.manifest,f.original);
  for(const name of ["flow-pending.json","flow-music-"+"a".repeat(64)+".json"]){
    const file=path.join(f.dataDir,name);
    fs.writeFileSync(file,JSON.stringify({expires:Date.now()+50000,createdAt:Date.now()}));
    assert.equal((await f.install()).reason,"busy");
    fs.unlinkSync(file);
  }
  assert.equal((await setup(t,{override:{inUse:()=>true}}).install()).reason,"busy");
  assert.ok(f.calls.every(url=>url===api));
});

test("canonical SHA256.txt is fully pinned without a second download, multi-file releases verify all bytes",async()=>{
  const {row,data}=release();
  const check=()=>selectRelease([row],"darwin","preview");
  const calls=[];
  const get=async url=>{calls.push(url);return data.get(url);};
  const first=check();
  await verifiedDownload(first,get);
  assert.deepEqual(calls,[first.zip.url]);
  const sums=Buffer.concat([data.get(first.sums.url),Buffer.from("other file\n")]);
  row.assets[1].size=sums.length;
  row.assets[1].digest="sha256:"+hash(sums);
  data.set(first.sums.url,sums);
  await verifiedDownload(check(),get);
  assert.deepEqual(calls.slice(1),[first.sums.url,first.zip.url]);
  sums[sums.length-1]^=1;
  await assert.rejects(verifiedDownload(check(),get),/checksum/);
});

test("no downgrade, no replay, and neither bad SHA256.txt nor a wrong local ZIP can install",async t=>{
  const f=setup(t);
  const old=release("preview","0.9.8");
  Object.assign(f.row,old.row);
  assert.equal((await f.update({action:"check"})).state,"current");
  assert.equal((await f.install()).reason,"expired");
  const g=setup(t);
  g.row.assets[1].digest="sha256:"+"0".repeat(64);
  const request={action:"install",id:(await g.update({action:"check"})).id};
  assert.equal((await g.update(request)).reason,"checksum");
  assert.equal((await g.update(request)).reason,"expired");
  assert.equal((await g.install({archive:Buffer.from("changed").toString("base64")})).reason,"checksum");
  assert.equal(g.calls.length,3);
  assert.equal(fs.readFileSync(g.manifest,"utf8"),g.original);
});

function archive(t,platform="darwin",extra={},symlink=null){
  const win=platform===true||platform==="win32";
  const linux=platform==="linux";
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"cf-sample-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const defaultDisplay=win?"Windows Preview":linux?"Craft Flow (Linux Preview)":"Mac Preview";
  const files={"plugin.json":JSON.stringify({name:"craft-flow",displayName:defaultDisplay,version:"0.10.0"}),
    "mcp_config.json":config,"dist/server.cjs":"studio_bootstrap","dist/app.html":"Craft Flow"};
  for(const file of ["00-START-HERE.txt","LICENSE","README.md","assets/logo.svg","dist/plaza/registry.json","dist/plaza/packs/sample/flow.json",
    "dist/workflows/naked-eye-3d/run.py","dist/workflows/naked-eye-3d/flow.json","docs/FLOW_PACK_AUTHORING.md","skills/craft-flow/SKILL.md"])
    files[file]="sample";
  if(win){
    const exe=Buffer.alloc(256);
    exe.writeUInt16LE(0x5a4d);exe.writeUInt32LE(128,60);exe.writeUInt32LE(0x4550,128);exe.writeUInt16LE(0x8664,132);
    Object.assign(files,{"dist/windows/flow-media.exe":exe,"dist/windows/flow-ui.exe":exe,"verify-windows.ps1":"sample","docs/WINDOWS_VERIFY.md":"sample"});
  }
  if(linux){
    files["verify-linux.sh"]="#!/bin/sh\necho ok\n";
  }
  Object.assign(files,extra);
  const names=[];
  for(const [name,bytes] of Object.entries(files)){
    const file=path.join(dir,"craft-flow",name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,bytes);
    if(name.endsWith(".sh")||name.endsWith(".py"))fs.chmodSync(file,0o755);
    names.push("craft-flow/"+name);
  }
  if(symlink){
    const linkPath=path.join(dir,"craft-flow",symlink);
    fs.mkdirSync(path.dirname(linkPath),{recursive:true});
    fs.symlinkSync("../naked-eye-3d/run.py",linkPath);
    names.push("craft-flow/"+symlink);
  }
  if(zipAvailable){
    // Apple Info-ZIP cannot stream stored entries such as symlinks to a pipe.
    const out=path.join(dir,"__test__.zip");
    execFileSync("zip",["-q","-X",...(symlink?["-y"]:[]),out,...names],{cwd:dir,env:{PATH:process.env.PATH,COPYFILE_DISABLE:"1"}});
    return fs.readFileSync(out);
  }
  const pyZip=`
import os, stat, sys, zipfile
root = sys.argv[1]
names = [line.strip() for line in sys.stdin if line.strip()]
out = os.path.join(root, "__test__.zip")
with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for rel in names:
        full = os.path.join(root, rel)
        st = os.lstat(full)
        info = zipfile.ZipInfo(rel, date_time=(2000, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        info.create_system = 3
        if stat.S_ISLNK(st.st_mode):
            info.external_attr = (stat.S_IFLNK | 0o777) << 16
            zf.writestr(info, os.readlink(full).encode("utf-8"))
        else:
            mode = stat.S_IMODE(st.st_mode)
            info.external_attr = (stat.S_IFREG | mode) << 16
            with open(full, "rb") as fh:
                zf.writestr(info, fh.read())
with open(out, "rb") as fh:
    sys.stdout.buffer.write(fh.read())
`;
  return execFileSync("python3",["-c",pyZip,dir],{input:names.join("\n")+"\n",maxBuffer:16*1024*1024});
}

test("unexpected ZIP files, mismatched versions and modified launch config never reach staging",{skip:!canZip},async t=>{
  for(const extra of [{"extra.txt":"x"},{"mcp_config.json":"{}"},{"plugin.json":"{}"}]){
    await assert.rejects(unpackUpdate(archive(t,false,extra),"darwin","0.10.0","preview"));
  }
  await assert.rejects(unpackUpdate(archive(t,true),"darwin","0.10.0","preview"));
});

for(const win of [false,true])test((win?"Windows":"Mac")+" preserves local settings and original launcher across swap, rollback and ZIP fallback",{skip:!canZip},async t=>{
  const zip=archive(t,win);
  let lock=true;
  const f=setup(t,{win,zip,override:{rename:(src,dst)=>{
    if(lock && path.basename(src)==="next")throw new Error("busy");
    fs.renameSync(src,dst);
  }}});
  const key=path.join(f.dataDir,"config.json");
  fs.writeFileSync(key,"saved");
  const local=JSON.parse(config);
  local.mcpServers.studio.command=path.resolve("tools/node");
  fs.writeFileSync(path.join(f.root,"mcp_config.json"),JSON.stringify(local));
  assert.equal((await f.install()).reason,"disk");
  assert.equal(fs.readFileSync(f.manifest,"utf8"),f.original);
  lock=false;
  const result=await f.install(win?{archive:zip.toString("base64")}:{});
  assert.equal(result.state,"installed");
  assert.equal(fs.readFileSync(path.join(f.home,".gemini/config/craft-flow-backups",result.backup,"craft-flow/plugin.json"),"utf8"),f.original);
  assert.equal(fs.readFileSync(key,"utf8"),"saved");
  assert.equal(fs.readFileSync(path.join(f.root,"mcp_config.json"),"utf8"),JSON.stringify(local));
  assert.equal(JSON.parse(fs.readFileSync(f.manifest,"utf8")).version,"0.10.0");
  assert.deepEqual(await f.update({action:"auto"}),result);
});

test("Mac stable upgrades verify the two-file checksum manifest and refuse a preview payload",{skip:!canZip},async t=>{
  const zip=archive(t,false,{"plugin.json":JSON.stringify({name:"craft-flow",displayName:"Craft Flow",version:"0.10.0"})});
  const f=setup(t,{stable:true,zip});
  const sums=f.row.assets.find(a=>a.name==="SHA256.txt");
  const contents=Buffer.concat([f.data.get(sums.browser_download_url),Buffer.from(hash("demo")+"  Craft-Flow-Mac.html\n")]);
  Object.assign(sums,{size:contents.length,digest:"sha256:"+hash(contents)});
  f.data.set(sums.browser_download_url,contents);
  const offer=await f.update({action:"check"});
  assert.equal(offer.channel,"stable");
  assert.equal(offer.tag,"v0.10.0");
  assert.equal((await f.update({action:"install",id:offer.id})).state,"installed");
  assert.ok(f.calls.includes(sums.browser_download_url));
  assert.equal(JSON.parse(fs.readFileSync(f.manifest)).displayName,"Craft Flow");
  assert.equal((await setup(t,{stable:true,zip:archive(t)}).install()).reason,"invalid");
  assert.equal((await setup(t,{zip}).install()).reason,"invalid");
});

function webFixture({row,data},change=s=>s){
  const base="https://github.com/ZSeven-W/craft-flow/releases",tag=row.tag_name;
  const calls=[];
  const get=async url=>{
    calls.push(url);
    if(url===api)throw Object.assign(new Error(),{updateReason:"limit"});
    if(url===base)return Buffer.from('<section id="release-'+tag+'" data-release-anchor="release-'+tag+'">'+
      '<a href="/ZSeven-W/craft-flow/releases/tag/'+tag+'"><span>'+(row.prerelease?"Pre-release":"Latest")+'</span></a>'+
      '<include-fragment src="'+base+'/expanded_assets/'+tag+'"></include-fragment></section>');
    if(url===base+"/expanded_assets/"+tag)return Buffer.from(change(row.assets.map(a=>
      '<li class="asset"><a href="'+new URL(a.browser_download_url).pathname+'"></a>'+
      '<span>'+a.digest+'</span><clipboard-copy aria-label="Copy to clipboard digest for '+a.name+
      '" value="'+a.digest+'"></clipboard-copy></li>').join("")));
    if(!data.has(url))throw new Error("unexpected request");
    return data.get(url);
  };
  return {get,calls};
}

for(const win of [true,false])test("quota fallback pins both public digests on "+(win?"Windows":"Mac"),{skip:!canZip},async t=>{
  const zip=archive(t,win),source=release(win?"win":"preview","0.10.0",zip);
  const {get,calls}=webFixture(source);
  const f=setup(t,{win,override:{get}});
  const a=await f.update({action:"auto"}),b=await f.update({action:"check"});
  assert.ok(a.web && b.web && b.id && a.id!==b.id);
  assert.equal(calls.filter(u=>u===api).length,1);
  assert.equal(calls.length,5);
  assert.equal((await f.update({action:"install",id:a.id})).reason,"expired");
  assert.equal((await f.update({action:"install",id:b.id})).state,"installed");
  for(const change of [s=>s+s,s=>s.replace("sha256:","sha256:0"),s=>s.split("</li>")[0],s=>s.replace("SHA256.txt","other")]){
    const bad=setup(t,{win,override:webFixture(source,change)});
    assert.equal((await bad.update({action:"check"})).state,"error");
    assert.equal(fs.readFileSync(bad.manifest,"utf8"),bad.original);
  }
  source.data.set(source.row.assets[0].browser_download_url,Buffer.from("other"));
  assert.equal((await setup(t,{win,override:{get}}).install()).reason,"checksum");
});

test("Mac preview requires an explicit stable offer, allows equal versions, and never downgrades",{skip:!canZip},async t=>{
  for(const version of ["0.9.8","0.9.9","0.10.0"]){
    const zip=archive(t,false,{"plugin.json":JSON.stringify({name:"craft-flow",displayName:"Craft Flow",version})});
    const {row,data}=release("stable",version,zip);
    const f=setup(t,{override:{get:async url=>url===api?Buffer.from(JSON.stringify([row,release().row])):data.get(url)}});
    const offer=await f.update({action:"stable"});
    assert.equal(offer.switching,true);
    assert.equal(offer.channel,"preview");
    assert.equal(fs.readFileSync(f.manifest,"utf8"),f.original);
    if(version==="0.9.8"){assert.equal(offer.state,"current");assert.ok(!offer.id);continue;}
    const normal=await f.update({action:"auto"});
    assert.equal(normal.switching,false);
    assert.equal((await f.update({action:"install",id:offer.id})).reason,"expired");
    const again=await f.update({action:"stable"});
    assert.equal((await f.update({action:"install",id:again.id})).state,"installed");
    assert.equal(JSON.parse(fs.readFileSync(f.manifest)).displayName,"Craft Flow");
  }
  for(const options of [{win:true},{stable:true}]){
    const f=setup(t,options);
    assert.equal((await f.update({action:"stable"})).reason,"unsupported");
    assert.deepEqual(f.calls,[]);
  }
});

test("unknown sizes stay bounded and ordinary network errors never trigger web discovery",async t=>{
  const zip=Buffer.from("small zip");
  assert.equal(await releaseBytes("https://github.com/test.zip",null,undefined,async (url,options)=>{
    assert.equal(options.maxBytes,24*1024*1024);
    assert.equal(options.headers.Range,undefined);
    return {status:200,buffer:zip};
  }),zip);
  let count=0;
  const {update}=setup(t,{override:{get:async()=>{count++;throw new Error();}}});
  assert.equal((await update({action:"auto"})).reason,"network");
  assert.equal(count,1);
});

test("Linux discovers preview and stable releases, ignores Mac-only stable releases, and prefers stable on equal version",()=>{
  const rows=[
    release("stable","1.2.0").row,
    release("linux-preview","0.10.0").row,
    release("linux-stable","0.10.0").row,
    release("linux-stable","0.9.9").row,
    release("win","0.15.0").row,
    release("preview","0.14.0").row,
  ];
  const prev=selectRelease(rows,"linux","preview");
  assert.equal(prev.version,"0.10.0");
  assert.equal(prev.tag,"v0.10.0");
  assert.equal(prev.channel,"stable");
  assert.equal(prev.name,"Craft-Flow-0.10.0-Linux.zip");

  const newerPrev=selectRelease([...rows,release("linux-preview","0.11.0").row],"linux","preview");
  assert.equal(newerPrev.version,"0.11.0");
  assert.equal(newerPrev.tag,"v0.11.0-linux-preview");
  assert.equal(newerPrev.channel,"preview");

  const stable=selectRelease(rows,"linux","stable");
  assert.equal(stable.version,"0.10.0");
  assert.equal(stable.tag,"v0.10.0");
  assert.throws(()=>selectRelease([release("linux-preview","0.11.0").row],"linux","stable"),{updateReason:"no_stable"});
  assert.throws(()=>selectRelease([release("stable","1.2.0").row,release("linux-preview","0.11.0").row],"linux","stable"),{updateReason:"no_stable"});
  assert.throws(()=>selectRelease([release("linux-preview","0.11.0").row],"darwin","preview"));
  assert.throws(()=>selectRelease([release("linux-preview","0.11.0").row],"win32","preview"));
});

test("Linux unpackUpdate validates cross-OS boundaries, displayName variants, unexpected files and symlinks",{skip:!canZip},async t=>{
  const linuxPreviewZip=archive(t,"linux");
  const linuxStableZip=archive(t,"linux",{"plugin.json":JSON.stringify({name:"craft-flow",displayName:"Craft Flow (Linux)",version:"0.10.0"})});
  const genericStableZip=archive(t,"linux",{"plugin.json":JSON.stringify({name:"craft-flow",displayName:"Craft Flow",version:"0.10.0"})});

  assert.ok((await unpackUpdate(linuxPreviewZip,"linux","0.10.0","preview")).has("verify-linux.sh"));
  assert.ok((await unpackUpdate(linuxStableZip,"linux","0.10.0","stable")).has("verify-linux.sh"));
  assert.ok((await unpackUpdate(genericStableZip,"linux","0.10.0","stable")).has("verify-linux.sh"));

  // Cross-OS rejections: Linux must reject Mac and Windows ZIPs; Mac and Windows must reject Linux ZIPs.
  await assert.rejects(unpackUpdate(archive(t,"darwin"),"linux","0.10.0","preview"));
  await assert.rejects(unpackUpdate(archive(t,"win32"),"linux","0.10.0","preview"));
  await assert.rejects(unpackUpdate(archive(t,"linux",{"plugin.json":JSON.stringify({name:"craft-flow",displayName:"Craft Flow (Preview)",version:"0.10.0"})}),"linux","0.10.0","preview"));
  await assert.rejects(unpackUpdate(linuxPreviewZip,"darwin","0.10.0","preview"));
  await assert.rejects(unpackUpdate(linuxStableZip,"darwin","0.10.0","stable"));
  await assert.rejects(unpackUpdate(linuxPreviewZip,"win32","0.10.0","preview"));

  // Unexpected files and symlinks rejected.
  await assert.rejects(unpackUpdate(archive(t,"linux",{"extra.txt":"x"}),"linux","0.10.0","preview"));
  await assert.rejects(unpackUpdate(archive(t,"linux",{},"dist/workflows/linked/run.py"),"linux","0.10.0","preview"));
});

test("Linux atomic swap preserves verify-linux.sh mode 0755, local config, rollback and quota fallback",{skip:!canZip},async t=>{
  const zip=archive(t,"linux");
  let lock=true;
  const f=setup(t,{linux:true,zip,override:{rename:(src,dst)=>{
    if(lock && path.basename(src)==="next")throw new Error("busy");
    fs.renameSync(src,dst);
  }}});
  const local=JSON.parse(config);
  local.mcpServers.studio.command=path.resolve("tools/node");
  fs.writeFileSync(path.join(f.root,"mcp_config.json"),JSON.stringify(local));
  assert.equal((await f.install()).reason,"disk");
  assert.equal(fs.readFileSync(f.manifest,"utf8"),f.original);
  lock=false;
  const result=await f.install();
  assert.equal(result.state,"installed");
  assert.equal(fs.statSync(path.join(f.root,"verify-linux.sh")).mode & 0o777,0o755);
  assert.equal(fs.statSync(path.join(f.root,"dist/workflows/naked-eye-3d/run.py")).mode & 0o777,0o755);
  assert.equal(fs.statSync(path.join(f.root,"plugin.json")).mode & 0o111,0);
  assert.equal(fs.statSync(path.join(f.root,"dist/server.cjs")).mode & 0o111,0);
  assert.equal(fs.readFileSync(path.join(f.root,"mcp_config.json"),"utf8"),JSON.stringify(local));
  assert.equal(fs.readFileSync(path.join(f.home,".gemini/config/craft-flow-backups",result.backup,"craft-flow/plugin.json"),"utf8"),f.original);

  // Quota HTML fallback on Linux preview.
  const webSource=release("linux-preview","0.10.0",zip);
  const w=setup(t,{linux:true,override:webFixture(webSource)});
  const offer=await w.update({action:"check"});
  assert.ok(offer.web && offer.id);
  assert.equal((await w.update({action:"install",id:offer.id})).state,"installed");

  // Bad SHA-256 rejected on Linux.
  const bad=setup(t,{linux:true,zip});
  bad.row.assets[1].digest="sha256:"+"0".repeat(64);
  assert.equal((await bad.install()).reason,"checksum");
});

test("Linux preview upgrades seamlessly to newer stable and supports explicit preview-to-stable switching",{skip:!canZip},async t=>{
  // Automatic upgrade from 0.9.9 linux-preview to 0.10.0 linux-stable.
  const stableZip=archive(t,"linux",{"plugin.json":JSON.stringify({name:"craft-flow",displayName:"Craft Flow (Linux)",version:"0.10.0"})});
  const stableRel=release("linux-stable","0.10.0",stableZip);
  const autoUp=setup(t,{linux:true,override:{get:async url=>url===api?Buffer.from(JSON.stringify([stableRel.row,release("linux-preview","0.9.9").row])):stableRel.data.get(url)}});
  const offer=await autoUp.update({action:"auto"});
  assert.equal(offer.state,"available");
  assert.equal(offer.tag,"v0.10.0");
  assert.equal(offer.canSwitch,false);
  assert.equal(offer.switching,false);
  assert.equal(offer.targetChannel,"stable");
  assert.equal((await autoUp.update({action:"install",id:offer.id})).state,"installed");
  assert.equal(JSON.parse(fs.readFileSync(autoUp.manifest,"utf8")).displayName,"Craft Flow (Linux)");

  // Linux rejects generic Mac preview displayName on the installed manifest.
  const wrongInstalled=setup(t,{linux:true,displayName:"Craft Flow (Preview)"});
  assert.equal((await wrongInstalled.update({action:"check"})).reason,"location");
  assert.deepEqual(wrongInstalled.calls,[]);

  // Explicit preview -> stable switching for equal version 0.9.9 and no downgrade for 0.9.8.
  for(const version of ["0.9.8","0.9.9"]){
    const zip=archive(t,"linux",{"plugin.json":JSON.stringify({name:"craft-flow",displayName:"Craft Flow",version})});
    const rel=release("linux-stable",version,zip);
    const f=setup(t,{linux:true,override:{get:async url=>url===api?Buffer.from(JSON.stringify([rel.row,release("linux-preview","0.9.9").row])):rel.data.get(url)}});
    const check=await f.update({action:"check"});
    assert.equal(check.state,"current");
    assert.equal(check.canSwitch,version==="0.9.9");
    const sw=await f.update({action:"stable"});
    assert.equal(sw.switching,true);
    assert.equal(sw.channel,"preview");
    if(version==="0.9.8"){assert.equal(sw.state,"current");assert.ok(!sw.id);continue;}
    assert.equal((await f.update({action:"install",id:sw.id})).state,"installed");
    assert.equal(JSON.parse(fs.readFileSync(f.manifest,"utf8")).displayName,"Craft Flow");
  }

  // Linux preview hides switch and returns distinct no_stable when only Mac-only stable releases exist.
  const noStable=setup(t,{linux:true,override:{get:async url=>url===api?Buffer.from(JSON.stringify([release("stable","1.2.0").row,release("linux-preview","0.9.9").row])):Buffer.alloc(0)}});
  const noStableCheck=await noStable.update({action:"check"});
  assert.equal(noStableCheck.state,"current");
  assert.equal(noStableCheck.canSwitch,false);
  const noStableSw=await noStable.update({action:"stable"});
  assert.equal(noStableSw.state,"error");
  assert.equal(noStableSw.reason,"no_stable");
  assert.equal(noStableSw.canSwitch,false);

  // Linux stable cannot switch to preview via action:"stable".
  const st=setup(t,{linux:true,stable:true});
  assert.equal((await st.update({action:"stable"})).reason,"unsupported");
  assert.deepEqual(st.calls,[]);
});

test("a newer Linux preview keeps only installable stable choices",async t=>{
  const preview=release("linux-preview","0.11.0");
  const stable=release("linux-stable","0.10.0");
  for(const [row,canSwitch] of [
    [stable.row,true],
    [release("linux-stable","0.9.8").row,false],
    [{...stable.row,assets:stable.row.assets.slice(0,1)},false],
    [{...stable.row,assets:stable.row.assets.map(a=>({...a,state:"new"}))},false],
  ]){
    const f=setup(t,{linux:true,override:{get:async()=>Buffer.from(JSON.stringify([preview.row,row]))}});
    const offer=await f.update({action:"auto"});
    assert.equal(offer.tag,preview.row.tag_name);
    assert.equal(offer.targetChannel,"preview");
    assert.equal(offer.canSwitch,canSwitch);
  }
});

test("Linux webRelease skips Mac-only Latest releases and supports non-Latest stable releases",{skip:!canZip},async t=>{
  const base="https://github.com/ZSeven-W/craft-flow/releases";
  const makeWeb=(entries,data)=>{
    const html=entries.map(({row,latest})=>
      '<section id="release-'+row.tag_name+'" data-release-anchor="release-'+row.tag_name+'">'+
      '<a href="/ZSeven-W/craft-flow/releases/tag/'+row.tag_name+'"><span>'+
      (row.prerelease?"Pre-release":latest?"Latest":"Release")+'</span></a>'+
      '<include-fragment src="'+base+'/expanded_assets/'+row.tag_name+'"></include-fragment></section>'
    ).join("");
    const assets=new Map(entries.map(({row})=>[
      base+"/expanded_assets/"+row.tag_name,
      Buffer.from(row.assets.map(a=>
        '<li class="asset"><a href="'+new URL(a.browser_download_url).pathname+'"></a>'+
        '<span>'+a.digest+'</span><clipboard-copy aria-label="Copy to clipboard digest for '+a.name+
        '" value="'+a.digest+'"></clipboard-copy></li>').join(""))
    ]));
    return async url=>{
      if(url===api)throw Object.assign(new Error(),{updateReason:"limit"});
      if(url===base)return Buffer.from(html);
      if(assets.has(url))return assets.get(url);
      if(data.has(url))return data.get(url);
      throw new Error("unexpected request: "+url);
    };
  };

  // (a) Mac-only v0.10.0 (Latest) + v0.10.0-linux-preview (Pre-release) on Linux preview.
  const previewZip=archive(t,"linux");
  const macOnly10=release("stable","0.10.0");
  const linuxPrev10=release("linux-preview","0.10.0",previewZip);
  const fA=setup(t,{linux:true,override:{get:makeWeb(
    [{row:macOnly10.row,latest:true},{row:linuxPrev10.row,latest:false}],
    new Map([...macOnly10.data,...linuxPrev10.data])
  )}});
  const offerA=await fA.update({action:"check"});
  assert.ok(offerA.web && offerA.state==="available");
  assert.equal(offerA.tag,"v0.10.0-linux-preview");
  assert.equal((await fA.update({action:"install",id:offerA.id})).state,"installed");

  // (b) Mac-only v0.11.0 (Latest) + Linux-enabled v0.10.0 (non-Latest) on Linux stable / action:"stable".
  const stableZip=archive(t,"linux",{"plugin.json":JSON.stringify({name:"craft-flow",displayName:"Craft Flow (Linux)",version:"0.10.0"})});
  const macOnly11=release("stable","0.11.0");
  const linuxStable10=release("linux-stable","0.10.0",stableZip);
  const fB=setup(t,{linux:true,override:{get:makeWeb(
    [{row:macOnly11.row,latest:true},{row:linuxStable10.row,latest:false}],
    new Map([...macOnly11.data,...linuxStable10.data])
  )}});
  const offerB=await fB.update({action:"stable"});
  assert.ok(offerB.web && offerB.state==="available");
  assert.equal(offerB.tag,"v0.10.0");
  assert.equal(offerB.switching,true);
  assert.equal((await fB.update({action:"install",id:offerB.id})).state,"installed");
  assert.equal(JSON.parse(fs.readFileSync(fB.manifest,"utf8")).displayName,"Craft Flow (Linux)");

  // Mac quota fallback still requires the release marked Latest.
  const unmarkedMac=release("stable","0.11.1");
  const mac=setup(t,{stable:true,override:{get:makeWeb(
    [{row:unmarkedMac.row,latest:false},{row:macOnly10.row,latest:true}],new Map()
  )}});
  assert.equal((await mac.update({action:"check"})).tag,macOnly10.row.tag_name);

  // (c) >10 newer Mac-only stable entries ahead of a compatible Linux release under API rate limit.
  const macOnlyNewer=Array.from({length:12},(_,i)=>({
    row:release("stable","0."+(22-i)+".0").row,
    latest:i===0
  }));
  const fC=setup(t,{linux:true,override:{get:makeWeb(
    [...macOnlyNewer,{row:linuxStable10.row,latest:false}],
    new Map(linuxStable10.data)
  )}});
  const offerC=await fC.update({action:"stable"});
  assert.ok(offerC.web && offerC.state==="available");
  assert.equal(offerC.tag,"v0.10.0");
  assert.equal(offerC.switching,true);

  // A newer preview must not hide a compatible stable alternative in the web fallback.
  const newer=release("linux-preview","0.11.1",previewZip);
  const lookup=makeWeb([{row:newer.row},{row:linuxStable10.row,latest:true}],new Map(linuxStable10.data));
  const fBoth=setup(t,{linux:true,override:{get:lookup}});
  const checkBoth=await fBoth.update({action:"auto"});
  assert.equal(checkBoth.tag,newer.row.tag_name);
  assert.equal(checkBoth.canSwitch,true);
  assert.equal((await fBoth.update({action:"stable"})).tag,linuxStable10.row.tag_name);
  // A failed optional stable lookup must not make the usable preview unavailable.
  const failed=setup(t,{linux:true,override:{get:async url=>{
    if(url.endsWith("/expanded_assets/"+linuxStable10.row.tag_name))throw new Error("offline");
    return lookup(url);
  }}});
  const previewOnly=await failed.update({action:"check"});
  assert.equal(previewOnly.tag,newer.row.tag_name);
  assert.equal(previewOnly.canSwitch,false);

  // (d) Web quota fallback with only Mac-only stable entries + linux-preview.
  const linuxPrev9=release("linux-preview","0.9.9",archive(t,"linux",{"plugin.json":JSON.stringify({name:"craft-flow",displayName:"Craft Flow (Linux Preview)",version:"0.9.9"})}));
  const fD=setup(t,{linux:true,override:{get:makeWeb(
    [{row:macOnly11.row,latest:true},{row:linuxPrev9.row,latest:false}],
    new Map([...macOnly11.data,...linuxPrev9.data])
  )}});
  const checkD=await fD.update({action:"check"});
  assert.ok(checkD.web && checkD.state==="current");
  assert.equal(checkD.canSwitch,false);
  const stableD=await fD.update({action:"stable"});
  assert.equal(stableD.state,"error");
  assert.equal(stableD.reason,"no_stable");
  assert.equal(stableD.canSwitch,false);
});

test("rebuilt UI bundle handles no_stable distinctly from network errors",()=>{
  const app=fs.readFileSync(path.join(process.cwd(),"dist","app.html"),"utf8");
  const match=app.match(/case\s*"no_stable":([\s\S]*?)case\s*"expired":/);
  assert.ok(match,"expected no_stable case before expired in dist/app.html");
  assert.ok(match[1].includes("No compatible Linux stable release is available yet."));
  assert.ok(!match[1].includes("Could not reach GitHub"));
});
