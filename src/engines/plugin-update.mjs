import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash, randomUUID} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import yauzl from "yauzl";
import {proxyFetch} from "./http.mjs";
import {acquirePackLock} from "./workflows.mjs";

const repository="ZSeven-W/craft-flow";
const api="https://api.github.com/repos/"+repository+"/releases?per_page=50";
const releasesPage="https://github.com/"+repository+"/releases";
const sha=data=>createHash("sha256").update(data).digest("hex");
const versionPattern=/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/;
const allowedHostPattern=/^(?:api\.github\.com|github\.com|release-assets\.githubusercontent\.com|objects\.githubusercontent\.com)$/i;
const maxZip=24*1024*1024;
const updateError=reason=>Object.assign(new Error("Craft Flow update: "+reason),{updateReason:reason});
function requireValid(test,reason="invalid"){if(!test)throw updateError(reason);}
function compare(a,b){
  const left=a.split(".").map(Number),right=b.split(".").map(Number);
  return left[0]-right[0] || left[1]-right[1] || left[2]-right[2];
}

// Only public assets of this repository. Never use an API provider's endpoint,
// credentials, project data, a mirror, or an address supplied by the panel.
export async function releaseBytes(url,limit,signal,request=proxyFetch){
  const zip=url.endsWith(".zip");
  const html=url===releasesPage || url.startsWith(releasesPage+"/expanded_assets/");
  const unknown=limit===null;
  if(unknown)limit=zip?maxZip:8192;
  const headers={"User-Agent":"Craft-Flow-Updater",Accept:html?"text/html":url===api?"application/vnd.github+json":"application/octet-stream",
    ...(html?{"Accept-Language":"en"}:{})};
  const parts=[];
  const deadline=AbortSignal.timeout(zip?105_000:22_000);
  const stop=signal?AbortSignal.any([signal,deadline]):deadline;
  // Keep completed parts only for this download. A transient connection loss
  // can retry the missing range without replaying a user action or a write.
  let offset=0,retries=zip?3:1;
  do{
    stop.throwIfAborted();
    const end=Math.min(limit,offset+256*1024)-1;
    const partial=zip && !unknown && (offset>0 || end+1<limit);
    let r;
    try{
      r=await request(url,{
        headers:partial?{...headers,Range:"bytes="+offset+"-"+end}:headers,
        httpsOnly:true,followRedirects:!html,allowedHostPattern,signal:stop,maxBytes:limit,timeoutMs:zip?(unknown?75_000:22_000):10_000
      });
      if([502,503,504].includes(r.status))throw updateError("network");
    }catch(error){
      if(stop.aborted || retries--<=0)throw error;
      continue;
    }
    // Some CDNs ignore Range. Accept their full response only if intact.
    if(r.status===200){
      requireValid(r.buffer.length>0 && r.buffer.length<=limit && (!zip || unknown || r.buffer.length===limit),"checksum");
      return r.buffer;
    }
    requireValid(partial && r.status===206,r.status===429||r.status===403?"limit":"network");
    requireValid(r.headers["content-range"]==="bytes "+offset+"-"+end+"/"+limit &&
      r.buffer.length===end-offset+1,"checksum");
    parts.push(r.buffer);
    offset=end+1;
  }while(offset<limit);
  return Buffer.concat(parts);
}

function latest(rows,platform,channel){
  requireValid(Array.isArray(rows) && rows.length);
  const win=platform==="win32";
  const preview=channel==="preview";
  const suffix=win?"-windows-preview":preview?"-preview":"";
  requireValid((win && preview)||(platform==="darwin" && ["preview","stable"].includes(channel)),"unsupported");
  const candidates=[];
  for(const r of rows){
    if(!r || r.draft!==false || r.prerelease!==preview || !r.published_at)continue;
    const tag=String(r.tag_name);
    const version=tag.slice(1,tag.length-suffix.length);
    if(!versionPattern.test(version) || tag!=="v"+version+suffix)continue;
    candidates.push({r,version,tag});
  }
  requireValid(candidates.length,"network");
  const {r,tag,version}=candidates.sort((a,b)=>compare(b.version,a.version))[0];
  const name="Craft-Flow-"+version+(win?"-Windows-x64-preview":preview?"-Mac-preview":"-Mac")+".zip";
  return {r,version,tag,name};
}

export function selectRelease(rows,platform,channel){
  const {r,version,tag,name}=latest(rows,platform,channel);
  const asset=(file,max)=>{
    const url="https://github.com/"+repository+"/releases/download/"+tag+"/"+file;
    const found=r.assets?.filter(a=>a.name===file);
    requireValid(found?.length===1);
    const item=found[0];
    requireValid(item.state==="uploaded" && item.browser_download_url===url &&
      Number.isSafeInteger(item.size) && item.size>0 && item.size<=max && /^sha256:[0-9a-f]{64}$/.test(item.digest));
    return {url,size:item.size,hash:item.digest.slice(7)};
  };
  return {version,tag,name,zip:asset(name,maxZip),sums:asset("SHA256.txt",8192)};
}

// GitHub's unauthenticated API quota can be shared by an entire network.
// Only accept GitHub's own release headers and per-asset digest controls.
// Release notes, links supplied by users and rounded file sizes are ignored.
async function webRelease(platform,channel,get,signal){
  const page=(await get(releasesPage,2*1024*1024,signal)).toString("utf8");
  const rows=[];
  for(const block of page.split('<section id="release-').slice(1)){
    const section=block.split("</section>")[0];
    const header=section.split(/<select-panel|data-test-selector="body-content"|class="markdown-body/)[0];
    const tag=header.split('"')[0];
    const preview=header.includes(">Pre-release</span>");
    if(!/^v[0-9.]+(?:-(?:windows-)?preview)?$/.test(tag) ||
      !header.includes('data-release-anchor="release-'+tag+'"') ||
      !header.includes('href="/'+repository+'/releases/tag/'+tag+'"') ||
      preview===header.includes(">Latest</span>") ||
      !section.includes('src="'+releasesPage+'/expanded_assets/'+tag+'"'))continue;
    rows.push({tag_name:tag,draft:false,prerelease:preview,published_at:true});
  }
  requireValid(rows.length,"limit");
  const {version,tag,name}=latest(rows,platform,channel);
  const html=(await get(releasesPage+"/expanded_assets/"+tag,512*1024,signal)).toString("utf8");
  const items=html.split("<li ").slice(1).map(item=>item.split("</li>")[0]);
  const asset=file=>{
    const url=releasesPage+"/download/"+tag+"/"+file;
    const matches=items.filter(item=>item.includes('href="'+new URL(url).pathname+'"'));
    requireValid(matches.length===1);
    const controls=matches[0].match(/<clipboard-copy\b[^>]+>/g) || [];
    const digest=controls[0]?.match(/\bvalue="sha256:([a-f0-9]{64})"/)?.[1];
    requireValid(controls.length===1 && digest && controls[0].includes('aria-label="Copy to clipboard digest for '+file+'"') &&
      matches[0].includes(">sha256:"+digest+"</span>"));
    return {url,size:null,hash:digest};
  };
  return {version,tag,name,zip:asset(name),sums:asset("SHA256.txt"),web:true};
}

export async function verifiedDownload(release,get=releaseBytes,signal){
  const read=async asset=>{
    const data=await get(asset.url,asset.size,signal);
    requireValid((asset.size===null ? data.length>0 && data.length<=(asset===release.zip?maxZip:8192) : data.length===asset.size) && sha(data)===asset.hash,"checksum");
    return data;
  };
  // Our preview releases publish a single canonical line. Verify its exact
  // bytes against the second digest in the listing, avoiding a second CDN
  // transfer. Multi-file releases still require the complete checksum list.
  const line=Buffer.from(release.zip.hash+"  "+release.name+"\n");
  const bytes=line.length===release.sums.size && sha(line)===release.sums.hash ? line : await read(release.sums);
  const sums=bytes.toString("utf8").trim().split(/\r?\n/);
  const matches=sums.filter(s=>s.slice(66)===release.name);
  requireValid(matches.length===1 && matches[0]===release.zip.hash+"  "+release.name,"checksum");
  signal?.throwIfAborted();
  return read(release.zip);
}

const basicFiles=[
  "00-START-HERE.txt","LICENSE","README.md","assets/logo.svg","dist/app.html","dist/server.cjs",
  "dist/plaza/registry.json","docs/FLOW_PACK_AUTHORING.md","mcp_config.json","plugin.json","skills/craft-flow/SKILL.md",
  "dist/workflows/naked-eye-3d/flow.json","dist/workflows/naked-eye-3d/run.py"
];
const winFiles=["dist/windows/flow-media.exe","dist/windows/flow-ui.exe","docs/WINDOWS_VERIFY.md","verify-windows.ps1"];
const packFile=/^dist\/(?:plaza\/packs|workflows)\/[a-z0-9][a-z0-9_-]{0,79}\/(?:flow\.json|run\.py|run\.mjs)$/;
const mcp={mcpServers:{studio:{command:"node",args:["${PLUGIN_ROOT}/dist/server.cjs","--data-dir=${PLUGIN_DATA}"],env:{NODE_USE_ENV_PROXY:"1"}}}};
const json=bytes=>JSON.parse(bytes.toString("utf8"));

export async function unpackUpdate(data,platform,version,channel,signal){
  requireValid(Buffer.isBuffer(data) && data.length<=maxZip);
  const needed=new Set([...basicFiles,...(platform==="win32"?winFiles:[])]);
  const files=new Map();
  let total=0;
  const archive=await yauzl.fromBufferPromise(data,{strictFileNames:true,validateEntrySizes:true});
  try{
    requireValid(archive.entryCount<=180);
    for await(const entry of archive.eachEntry()){
      signal?.throwIfAborted();
      const name=entry.fileName.slice("craft-flow/".length);
      const type=(entry.externalFileAttributes>>>16)&0xf000;
      requireValid(entry.fileName==="craft-flow/"+name && (needed.has(name)||packFile.test(name)) &&
        !files.has(name) && (!type || type===0x8000) && !(entry.externalFileAttributes&0x410) &&
        !entry.isEncrypted() && [0,8].includes(entry.compressionMethod) &&
        !/(?:^|\/)(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\//i.test(name));
      total+=entry.uncompressedSize;
      requireValid(entry.uncompressedSize>0 && entry.uncompressedSize<=16*1024*1024 && total<=64*1024*1024);
      const chunks=[];
      let size=0;
      for await(const chunk of await archive.openReadStreamPromise(entry)){
        signal?.throwIfAborted();
        size+=chunk.length;
        requireValid(size<=entry.uncompressedSize);
        chunks.push(chunk);
      }
      requireValid(size===entry.uncompressedSize);
      files.set(name,Buffer.concat(chunks));
    }
  }finally{archive.close();}
  for(const file of needed)requireValid(files.has(file));
  requireValid([...files.keys()].some(name=>name.startsWith("dist/plaza/packs/") && name.endsWith("/flow.json")));
  const manifest=json(files.get("plugin.json"));
  requireValid(manifest.name==="craft-flow" && manifest.version===version && typeof manifest.displayName==="string" &&
    /preview/i.test(manifest.displayName)===(channel==="preview") &&
    /windows/i.test(manifest.displayName)===(platform==="win32") &&
    isDeepStrictEqual(json(files.get("mcp_config.json")),mcp));
  requireValid(files.get("dist/app.html").includes("Craft Flow") && files.get("dist/server.cjs").includes("studio_bootstrap"));
  if(platform==="win32")for(const name of winFiles.filter(file=>file.endsWith(".exe"))){
    const exe=files.get(name),pe=exe.readUInt32LE(60);
    requireValid(exe.readUInt16LE(0)===0x5a4d && exe.readUInt32LE(pe)===0x4550 && exe.readUInt16LE(pe+4)===0x8664);
  }
  return files;
}

function smallFile(file,limit=65536){
  const info=fs.lstatSync(file);
  requireValid(info.isFile() && info.nlink===1 && info.size<=limit,"location");
  return fs.readFileSync(file);
}

function activeReceipt(dataDir,now){
  if(!fs.existsSync(dataDir))return false;
  return fs.readdirSync(dataDir).some(file=>{
    if(file==="flow-pending.json")return json(smallFile(path.join(dataDir,file),150000)).expires>now;
    if(/^flow-music-[a-f0-9]{64}\.json$/.test(file))return json(smallFile(path.join(dataDir,file))).createdAt+1800000>now;
    return false;
  });
}

function safeDirectory(dir){
  requireValid(fs.lstatSync(dir).isDirectory() && path.relative(fs.realpathSync(dir),path.resolve(dir))==="","location");
}

// Keep the live folder intact until the entire replacement has been written.
// The swap and any rollback run synchronously, without an intervening await.
function replacePlugin({root,home,dataDir,files,current,now,inUse,rename,signal,from,target,platform}){
  const config=path.join(home,".gemini","config");
  const backups=path.join(config,"craft-flow-backups");
  safeDirectory(config);
  safeDirectory(dataDir);
  fs.mkdirSync(backups,{recursive:true,mode:0o700});
  safeDirectory(backups);
  const release=[];
  let work,oldMoved=false;
  try{
    for(const key of ["plugin-update","flow-generation","flow-music"]){
      try{release.push(acquirePackLock(dataDir,key));}catch{throw updateError("busy");}
    }
    safeDirectory(root);
    const manifest=json(smallFile(path.join(root,"plugin.json")));
    requireValid(manifest.name==="craft-flow" && manifest.version===current &&
      /preview/i.test(manifest.displayName)===(from==="preview") &&
      /windows/i.test(manifest.displayName)===(platform==="win32") &&
      /preview/i.test(json(files.get("plugin.json")).displayName)===(target==="preview") &&
      (from===target || (platform==="darwin" && from==="preview" && target==="stable")),"changed");
    requireValid(!fs.existsSync(path.join(root,".git")) && !fs.existsSync(path.join(root,"src")),"location");
    const local=smallFile(path.join(root,"mcp_config.json"));
    const cfg=json(local),cmd=cfg?.mcpServers?.studio?.command;
    requireValid(typeof cmd==="string" && (cmd==="node" || (path.isAbsolute(cmd) && /^(?:agy-)?node(?:\.exe)?$/i.test(path.basename(cmd)))),"config");
    cfg.mcpServers.studio.command="node";
    requireValid(isDeepStrictEqual(cfg,mcp),"config");
    files.set("mcp_config.json",local);
    work=fs.mkdtempSync(path.join(backups,"v"+current+"-"+now()+"-"));
    const stage=path.join(work,"next"),backup=path.join(work,"craft-flow");
    fs.mkdirSync(stage,{mode:0o700});
    for(const [name,data] of files){
      const file=path.join(stage,name);
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,data,{flag:"wx",mode:0o644});
      requireValid(fs.readFileSync(file).equals(data),"disk");
    }
    signal?.throwIfAborted();
    requireValid(!inUse() && !activeReceipt(dataDir,now()),"busy");
    // Windows may hold a directory handle for the server's working directory.
    const cwd=process.cwd(),shift=cwd===root || cwd.startsWith(root+path.sep);
    if(shift)process.chdir(config);
    try{
      rename(root,backup);
      oldMoved=true;
      try{
        rename(stage,root);
      }catch{
        try{rename(backup,root);oldMoved=false;}catch{throw updateError("restore");}
        throw updateError("disk");
      }
    }finally{
      if(shift)try{process.chdir(cwd);}catch{}
    }
    return path.basename(work);
  }finally{
    if(work && !oldMoved)try{fs.rmSync(work,{recursive:true,force:true});}catch{}
    for(const unlock of release.reverse())unlock();
  }
}

export function createUpdater({root,dataDir,current,platform=process.platform,arch=process.arch,
  home=os.homedir(),get=releaseBytes,now=Date.now,inUse=()=>false,rename=fs.renameSync}){
  const base={current,platform:platform==="win32"?"Windows x64":platform==="linux"?"Linux":"Mac"};
  let cached,checking,checkingStable,installing=false,installed,limitedUntil=0;
  const success=result=>({...base,...result});
  const fail=reason=>success({state:"error",reason});
  function channel(){
    requireValid(platform==="darwin" || platform==="win32" && arch==="x64","unsupported");
    requireValid(root===path.join(home,".gemini","config","plugins","craft-flow") &&
      versionPattern.test(current) && !path.resolve(dataDir).startsWith(root+path.sep) && path.resolve(dataDir)!==root,"location");
    safeDirectory(root);
    const info=json(smallFile(path.join(root,"plugin.json")));
    requireValid(!fs.existsSync(path.join(root,".git")) && !fs.existsSync(path.join(root,"src")),"location");
    requireValid(info.name==="craft-flow" && info.version===current,"changed");
    requireValid(/windows/i.test(info.displayName)===(platform==="win32"),"location");
    base.canSwitch=platform==="darwin" && /preview/i.test(info.displayName);
    return /preview/i.test(info.displayName)?"preview":"stable";
  }
  function eligible({offer,from,channel}){
    const order=compare(offer.version,current);
    return order>0 || (order===0 && from==="preview" && channel==="stable");
  }
  function display(){
    const {offer,from,channel,expires,id}=cached;
    const newer=eligible(cached);
    return success({channel:from,switching:from!==channel,web:!!offer.web,state:newer?"available":"current",checkedAt:cached.time,
      ...(newer?{version:offer.version,id,expires,size:offer.zip.size,tag:offer.tag}:{})});
  }
  async function check(action,signal){
    const from=channel();
    requireValid(action!=="stable" || base.canSwitch,"unsupported");
    const target=action==="stable"?"stable":from;
    if(action==="auto" && cached?.from===from && cached.channel===target && now()<cached.time+6*3600000){
      if(now()>=cached.expires){cached.id=randomUUID();cached.expires=now()+600000;}
      return display();
    }
    cached=null;
    let offer;
    if(now()>=limitedUntil){
      try{offer=selectRelease(json(await get(api,2*1024*1024,signal)),platform,target);}
      catch(error){
        if(error.updateReason!=="limit" || signal?.aborted)throw error;
        limitedUntil=now()+600000;
      }
    }
    if(!offer)offer=await webRelease(platform,target,get,signal);
    signal?.throwIfAborted();
    cached={from,channel:target,offer,time:now(),expires:now()+600000,id:randomUUID()};
    return display();
  }
  return async function update(args,signal){
    let phase="network";
    try{
      if(installed)return installed;
      requireValid(args && Object.keys(args).every(k=>["action","id","archive"].includes(k)),"request");
      requireValid(!installing,"busy");
      if(["check","auto","stable"].includes(args.action)){
        requireValid(args.id===undefined && args.archive===undefined,"request");
        requireValid(!checking || checkingStable===(args.action==="stable"),"busy");
        checkingStable=args.action==="stable";
        if(!checking)checking=check(args.action,signal).finally(()=>{checking=null;});
        return await checking;
      }
      requireValid(args.action==="install" && !checking && cached && args.id===cached.id &&
        now()<cached.expires && eligible(cached),"expired");
      const pending=cached;
      cached=null;
      installing=true;
      try{
        requireValid(channel()===pending.from,"changed");
        requireValid(!inUse() && !activeReceipt(dataDir,now()),"busy");
        let data;
        if(args.archive!==undefined){
          // No arbitrary file paths or local trust overrides. Even a manually
          // supplied ZIP must equal the exact offer pinned by GitHub.
          const {size,hash}=pending.offer.zip;
          requireValid(size<=4*1024*1024 && typeof args.archive==="string" &&
            (size===null ? args.archive.length<=5592408 : args.archive.length===Math.ceil(size/3)*4),"checksum");
          data=Buffer.from(args.archive,"base64");
          requireValid((size===null ? data.length<=4194304 : data.length===size) && sha(data)===hash,"checksum");
        }else{
          try{data=await verifiedDownload(pending.offer,get,signal);}
          catch(error){
            if((error.updateReason && error.updateReason!=="network") || signal?.aborted)throw error;
            cached={...pending,id:randomUUID(),expires:now()+600000};
            return {...display(),reason:"download"};
          }
        }
        phase="invalid";
        const files=await unpackUpdate(data,platform,pending.offer.version,pending.channel,signal);
        phase="disk";
        const backup=replacePlugin({root,home,dataDir,files,current,now,inUse,rename,signal,from:pending.from,target:pending.channel,platform});
        installed=success({state:"installed",version:pending.offer.version,backup});
        return installed;
      }finally{installing=false;}
    }catch(error){
      return fail(signal?.aborted?"cancelled":error.updateReason||phase);
    }
  };
}
