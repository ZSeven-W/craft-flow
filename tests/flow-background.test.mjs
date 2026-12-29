import test from "node:test";
import assert from "node:assert/strict";
import {resultMonitor,trackOriginal,trackMusic} from "../src/engines/flow-background.mjs";
const target={projectId:"project",linkId:"link",mode:"video",expires:1_800_000};
const musicTarget={projectId:"audio",pendingId:"track"};
function fixture(){
  let time=0;
  const timers=new Set(),log=[];
  const monitor=resultMonitor({now:()=>time,schedule:(fn,ms)=>{
    const timer={fn,ms};
    timers.add(timer);
    return timer;
  },cancel:t=>timers.delete(t)});
  async function tick(){
    assert.equal(timers.size,1);
    const [timer]=timers;
    timers.delete(timer);
    time+=timer.ms;
    await timer.fn();
  }
  const flow={async request(q,{save}={}){
    log.push(q.action);
    const {action,...info}=q;
    assert.deepEqual(info,target);
    if(action==="macImport")return save();
    return {tracking:true,...target,stage:"queued",...await flow.check?.()};
  }};
  return {monitor,flow,timers,tick,log,set:value=>time=value};
}

test("Background checks tolerate a 28 minute queue, then perform just one import",async()=>{
  const {monitor,flow,timers,tick,log}=fixture();
  let imported=0;
  assert.ok(trackOriginal(monitor,flow,target,()=>imported++));
  assert.ok(!trackOriginal(monitor,flow,target,()=>assert.fail()));
  assert.ok(!await monitor.take("another"));
  for(let i=0;i<280;i++)await tick();
  flow.check=()=>({stage:"ready"});
  await tick();
  assert.equal(imported,1);
  assert.equal(timers.size,0);
  assert.deepEqual([...new Set(log)],["macTrack","macImport"]);
});

test("A visible notice can persist for 29 minutes without ending or extending background checks",async()=>{
  for(const finished of [true,false]){
    const {monitor,flow,timers,tick,log}=fixture();
    flow.check=()=>({stage:"waiting",siteNotice:true});
    let imports=0;
    assert.ok(trackOriginal(monitor,flow,target,()=>imports++));
    for(let i=0;i<298;i++)await tick();
    assert.equal(monitor.until(target.projectId,target.linkId),target.expires);
    if(finished)flow.check=()=>({stage:"ready"});
    await tick();
    assert.equal(imports,Number(finished));
    assert.equal(timers.size,0);
    assert.ok(log.every(op=>op==="macTrack" || op==="macImport"));
  }
});

test("Foreground takeover drains a pending read and cannot race an import",async()=>{
  const {monitor,flow,timers,tick,log}=fixture();
  let resolve;
  flow.check=()=>new Promise(done=>{resolve=done;});
  trackOriginal(monitor,flow,target,()=>assert.fail());
  const pending=tick();
  await Promise.resolve();
  const drain=monitor.take(target.projectId);
  resolve({stage:"ready"});
  await pending;
  assert.ok(await drain);
  assert.deepEqual(log,["macTrack"]);
  assert.equal(timers.size,0);
});

test("Stale observations, expired jobs, conflicts and lost imports stop without a replay",async()=>{
  for(const kind of ["different","expired","lost","conflict"]){
    const {monitor,flow,timers,tick,log,set}=fixture();
    flow.check=()=>{
      if(kind==="conflict")throw Error("changed");
      return {stage:"ready",linkId:kind==="different"?"other":target.linkId};
    };
    trackOriginal(monitor,flow,target,()=>{throw Error("lost ack");});
    if(kind==="expired")set(target.expires);
    await tick();
    assert.equal(timers.size,0);
    assert.equal(log.filter(x=>x==="macImport").length,Number(kind==="lost"));
    assert.equal(monitor.until(target.projectId,target.linkId),undefined);
  }
});

test("Music polls only a known request and stops on ambiguity, download or handoff",async()=>{
  for(const kind of ["done","cancel","download","wrongId"]) {
    const {monitor,timers,tick}=fixture();
    let calls=0;
    const service=async args=>{
      assert.deepEqual(args,{...musicTarget,action:"collect"});
      if(++calls===1)return {pendingId:"track",pending:true,retryable:true};
      return {pendingId:kind==="wrongId"?"foreign":"track",pending:kind!=="done",retryable:true,downloadAttempted:kind==="download"};
    };
    trackMusic(monitor,service,musicTarget,target.expires);
    await tick();
    assert.equal(monitor.until("audio","track"),target.expires);
    if(kind==="cancel")await monitor.take("audio","track");
    else await tick();
    assert.equal(timers.size,0);
    assert.equal(calls,kind==="cancel"?1:2);
  }
});

test("Music background monitor stops on needsChoice and notifies caller with candidates", async () => {
  const {monitor, timers, tick} = fixture();
  const candidates = [
    {id:"11111111-1111-4111-8111-111111111111", title:"Obsidian Woods", durationSec:197},
    {id:"22222222-2222-4222-8222-222222222222", title:"Obsidian Forest", durationSec:148},
  ];
  let notified = null;
  let calls = 0;
  const service = async args => {
    assert.deepEqual(args, {...musicTarget, action:"collect"});
    calls++;
    return {pendingId:"track", pending:true, retryable:false, needsChoice:true, candidates, message:"choose one"};
  };
  trackMusic(monitor, service, musicTarget, target.expires, res => { notified = res; });
  await tick();
  assert.equal(timers.size, 0);
  assert.equal(calls, 1);
  assert.equal(monitor.until("audio", "track"), undefined);
  assert.deepEqual(notified?.candidates, candidates);
  assert.equal(notified?.needsChoice, true);
});
