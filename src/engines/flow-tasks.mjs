import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {readMusicReceipt} from "./flow-music.mjs";
import {reviewDeadline, trackingLifetime} from "./flow-receipt.mjs";
import {acquirePackLock} from "./workflows.mjs";

const hash=value=>createHash("sha256").update(value).digest("hex");
const key=id=>hash(JSON.stringify(["project",id]));
const validId=id=>typeof id==="string" && /^[a-zA-Z0-9_-]{3,80}$/.test(id);
const modes=["image","video","music"];
const events=["saved","downloads","account","match","verification","interrupted","stopped","siteError"];
const maxEvents=30;

// No Chrome requests, no transfers of monitor ownership and no changes to
// receipts. History describes local imports, never a remote billing decision.
export function flowTasks({directory,write,receipt,mediaMonitor,musicMonitor,projects,load,now=Date.now}){
  const file=path.join(directory,"flow-task-history.json");
  let progress;
  function history(){
    const st=fs.lstatSync(file,{throwIfNoEntry:false});
    if(!st)return [];
    if(!st.isFile() || st.nlink!==1 || st.size>32768 || (process.getuid && st.uid!==process.getuid()) ||
       (process.platform!=="win32" && (st.mode&0o077)))throw new Error("history");
    const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    try{
      const info=fs.fstatSync(fd);
      if(info.dev!==st.dev || info.ino!==st.ino || info.size!==st.size)throw new Error("history");
      const data=JSON.parse(fs.readFileSync(fd,"utf8"));
      if(!Array.isArray(data) || data.length>maxEvents)throw new Error("history");
      return data.filter(e=>e && typeof e.project==="string" && /^[a-f0-9]{64}$/.test(e.project) &&
        modes.includes(e.mode) && events.includes(e.state) && Number.isSafeInteger(e.time) && e.time>=0 && e.time<=now())
        .map(({project,mode,state,time})=>({project,mode,state,time}));
    }finally{fs.closeSync(fd);}
  }
  function record(id,mode,state){
    if(!validId(id) || !modes.includes(mode) || !events.includes(state))return;
    let unlock;
    try{
      unlock=acquirePackLock(directory,"flow-task-history");
      const project=key(id),time=now(),entries=history();
      const last=entries[0];
      if(state!=="saved" && last?.project===project && last.mode===mode && last.state===state && time-last.time<60_000)return;
      write(file,[{project,mode,state,time},...entries].slice(0,maxEvents),0o600);
    }catch{ /* History failure must never retry, cancel or undo an import. */ }
    finally{try{unlock?.();}catch{}}
  }
  function note(args,result){
    if(result?.tracking && ["queued","rendering","waiting","ready"].includes(result.stage)){
      const stage=result.stage==="waiting" && result.siteNotice===true ? "siteNotice" : result.stage;
      progress={id:result.linkId,expires:result.expires,stage,
        ...(Number.isInteger(result.percent) && result.percent>=0 && result.percent<=100?{percent:result.percent}:{})};
    }
    if(result?.ended || result?.forgotten)record(args.projectId,args.mode,"stopped");
  }
  function failure(args,error){
    if(error?.code==="FLOW_TRACK_BUSY" || error?.macCode==="BUSY")return;
    const code=error?.macCode;
    const state=code==="SITE_ERROR"?"siteError":
      ["folder","timeout"].includes(error?.reason) || error?.downloadIssue || error?.downloadFolderUnavailable || code==="ORIGINAL"?"downloads":
      ["ACCOUNT","CHANGED","CLOSED","RESUME","WINDOW","PERMISSION"].includes(code)?"account":
      ["DUPLICATE","ITEM","STALE"].includes(code)?"match":
      ["UNCERTAIN","COST","INPUT","RECEIPT"].includes(code)?"verification":"interrupted";
    record(args.projectId,args.mode,state);
  }
  function list(){
    const time=now(),pending=[],recent=[],titles=new Map();
    const ids=new Map(projects().filter(validId).map(id=>[key(id),id]));
    let incomplete=false;
    function projectInfo(id){
      if(!titles.has(id)){
        const p=load(id);
        titles.set(id,p?.id===id?{projectId:id,title:String(p.title||id).slice(0,120)}:null);
      }
      return titles.get(id);
    }
    const job=receipt.peek(time);
    if(job && time<reviewDeadline(job)){
      const id=ids.get(job.projectHash),info=id && projectInfo(id);
      const running=!!info && mediaMonitor.until(id,job.id)>time;
      const current=running && progress?.id===job.id && progress.expires===job.expires;
      // mediaHash is committed before the download click. The same live
      // background job can still be writing the original into the project.
      const transfer=current && progress.stage==="ready" ? "importing" : "attempted";
      const state=job.uncertain?"uncertain":job.mediaHash?transfer:job.siteError?"siteError":time>=job.expires?"manual":running?"monitoring":"paused";
      const live=state==="monitoring" && current;
      pending.push({...info,mode:job.mode,state,time:job.expires-trackingLifetime,until:reviewDeadline(job),
        ...(live?{stage:progress.stage,percent:progress.percent}:{})});
    }else if(!job && fs.existsSync(path.join(directory,"flow-pending.json")))incomplete=true;
    for(const id of ids.values()){
      const target=path.join(directory,"flow-music-"+hash(id)+".json");
      try{
        const music=readMusicReceipt(target);
        if(!music)continue;
        if(music.createdAt<0 || music.createdAt>time)throw new Error();
        const info=projectInfo(id);
        if(info)pending.push({...info,mode:"music",state:musicMonitor.until(id,music.id)>time?"monitoring":"paused",time:music.createdAt});
      }catch{incomplete=true;}
    }
    try{
      for(const entry of history()){
        const id=ids.get(entry.project),info=id && projectInfo(id);
        if(info)recent.push({...info,mode:entry.mode,state:entry.state,time:entry.time});
      }
    }catch{incomplete=true;}
    return {pending:pending.sort((a,b)=>b.time-a.time),recent,incomplete};
  }
  return {list,record,note,failure};
}

// Local environment probes do not inspect a browser tab or read Downloads.
export async function flowSetup({platform,support,downloads,health,video},signal){
  if(!["darwin","win32","linux"].includes(platform))return;
  let access="unavailable",folder=false;
  try{access=await support(signal);}catch{}
  signal?.throwIfAborted();
  try{await downloads(signal);folder=true;}catch{}
  signal?.throwIfAborted();
  const runtime=health();
  return {platform,access:["ready","chrome","permission"].includes(access)?access:"unavailable",folder,
    ffmpeg:!!(runtime.ffmpegPath && runtime.ffprobePath),video:!!video(runtime)};
}
