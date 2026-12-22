import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {macReceipt,trackingLifetime,reviewDeadline} from "../src/engines/flow-receipt.mjs";
import {flowTasks,flowSetup} from "../src/engines/flow-tasks.mjs";
const hash=x=>createHash("sha256").update(x).digest("hex");
function setup(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"cf-tasks-"));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const time=Date.now(),id="local-project",files=f=>path.join(directory,f);
  const write=(f,data,mode)=>fs.writeFileSync(f,JSON.stringify(data),{mode});
  const receipt=macReceipt(directory,write);
  const job={id:"mac-"+randomUUID(),url:"https://flow.google.com/project/"+randomUUID(),mode:"video",
    projectHash:hash(JSON.stringify(["project",id])),titleHash:hash("private"),beforeHashes:[],
    expires:time+trackingLifetime,tracking:true,uncertain:false};
  const mediaMonitor={until:(project,link)=>project===id && link===job.id?job.expires:undefined};
  const options={directory,receipt,mediaMonitor,musicMonitor:{until:()=>undefined},write,
    projects:()=>[id,"other"],load:id=>({id,title:"My project"}),now:()=>time};
  return {options,id,time,files,job,receipt,tasks:flowTasks(options)};
}

test("Local refresh shows only the original project and live progress, without taking over or clearing expired receipts",t=>{
  const {options,files,receipt,job,id,tasks,time}=setup(t);
  receipt.save(job,time);
  const before=fs.readFileSync(files("flow-pending.json"));
  tasks.note({},{tracking:true,stage:"rendering",linkId:job.id,expires:job.expires,percent:42});
  const row=tasks.list().pending[0];
  assert.deepEqual(row,{mode:"video",time,until:reviewDeadline(job),projectId:id,title:"My project",state:"monitoring",stage:"rendering",percent:42});
  assert.equal(flowTasks({...options,mediaMonitor:{until:()=>undefined}}).list().pending[0].state,"paused");
  assert.equal(flowTasks({...options,now:()=>job.expires}).list().pending[0].state,"manual");
  assert.deepEqual(flowTasks({...options,now:()=>reviewDeadline(job)}).list().pending,[]);
  assert.deepEqual(fs.readFileSync(files("flow-pending.json")),before);
  receipt.save({...job,uncertain:true},time);
  assert.equal(tasks.list().pending[0].state,"uncertain");
  assert.ok(!JSON.stringify(tasks.list()).includes(job.id));
  receipt.save({...job,mediaHash:hash("media")},time);
  assert.equal(tasks.list().pending[0].state,"attempted");
  assert.equal(flowTasks({...options,projects:()=>["other"]}).list().pending[0].projectId,undefined);
});

test("Music receipts are read privately and a broken record cannot suppress other tasks",t=>{
  const {id,time,files,tasks,receipt,job}=setup(t);
  receipt.save(job,time);
  const music={id:randomUUID(),createdAt:time,session:hash("private"),promptHash:hash("private prompt")};
  const file=files("flow-music-"+hash(id)+".json");
  fs.writeFileSync(file,JSON.stringify(music),{mode:0o600});
  const a=tasks.list();
  assert.equal(a.pending.length,2);
  assert.equal(a.pending[1].mode,"music");
  for(const secret of [music.session,music.promptHash,music.id,job.url])assert.ok(!JSON.stringify(a).includes(secret));
  fs.writeFileSync(file,"{");
  assert.ok(tasks.list().incomplete);
  assert.equal(tasks.list().pending.length,1);
});

test("History is bounded, ignores deleted projects and keeps paths, prompts, identities and raw errors out",t=>{
  const {files,tasks,id,options}=setup(t);
  for(let i=0;i<32;i++)tasks.record(id,"image","saved");
  tasks.failure({mode:"music",projectId:id,prompt:"SECRET"},{downloadIssue:true,message:"SECRET"});
  tasks.failure({mode:"music",projectId:id},{downloadIssue:true});
  const data=tasks.list();
  assert.equal(data.recent.length,30);
  assert.equal(data.recent[0].state,"downloads");
  assert.equal(data.recent[1].state,"saved");
  const file=files("flow-task-history.json");
  assert.doesNotMatch(fs.readFileSync(file,"utf8"),/My project|SECRET|local-project/);
  if(process.platform!=="win32")assert.equal(fs.statSync(file).mode&0o077,0);
  assert.deepEqual(flowTasks({...options,load:()=>null}).list().recent,[]);
  fs.writeFileSync(file,"invalid");
  assert.doesNotThrow(()=>tasks.record(id,"video","saved"));
  assert.equal(fs.readFileSync(file,"utf8"),"invalid");
  assert.ok(tasks.list().incomplete);
});

test("First-run checks distinguish Chrome permissions, downloads, FFmpeg and native video without reading browser data",async()=>{
  for(const platform of ["darwin","win32","linux"]){
    const args={platform,support:async()=>"permission",downloads:async()=>{throw new Error("private folder");},
      health:()=>({ffmpegPath:"ffmpeg"}),video:()=>true};
    assert.deepEqual(await flowSetup(args),{platform,access:"permission",folder:false,ffmpeg:false,video:true});
    const result=await flowSetup({...args,support:async()=>"ready",downloads:async()=>"/private",
      health:()=>({ffmpegPath:"ffmpeg",ffprobePath:"ffprobe"})});
    assert.deepEqual(result,{platform,access:"ready",folder:true,ffmpeg:true,video:true});
  }
});

test("A notice is live progress, followed by import until the monitor actually finishes",t=>{
  const {id,options,receipt,job,tasks,time}=setup(t);
  receipt.save(job,time);
  const base={tracking:true,linkId:job.id,expires:job.expires};
  tasks.note({},{...base,stage:"waiting",siteNotice:true});
  assert.equal(tasks.list().pending[0].state,"monitoring");
  assert.equal(tasks.list().pending[0].stage,"siteNotice");
  assert.deepEqual(tasks.list().recent,[]);
  tasks.note({},{...base,stage:"rendering",percent:38});
  assert.equal(tasks.list().pending[0].stage,"rendering");
  tasks.note({},{...base,stage:"ready"});
  receipt.save({...job,mediaHash:hash("file")},time);
  assert.equal(tasks.list().pending[0].state,"importing");
  assert.equal(flowTasks({...options,mediaMonitor:{until:()=>undefined}}).list().pending[0].state,"attempted");
});

test("Legacy site errors persist in both views and a download timeout has its own recovery advice",t=>{
  const {id,receipt,job,tasks,time}=setup(t);
  delete job.tracking;
  receipt.save({...job,siteError:true},time);
  const args={mode:job.mode,projectId:id};
  tasks.failure(args,{macCode:"SITE_ERROR"});
  assert.equal(tasks.list().pending[0].state,"siteError");
  assert.equal(tasks.list().recent[0].state,"siteError");
  tasks.failure(args,{reason:"timeout"});
  assert.equal(tasks.list().recent[0].state,"downloads");
});
