import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import {createMacFlow} from "../src/engines/flow-mac.mjs";
import {canonicalProject, macProjectBookmark} from "../src/engines/flow-mac-start.mjs";
import {macScript} from "../src/engines/flow-mac-ui.mjs";

const origin="https://flow.google.com/";
const id="11111111-1111-1111-1111-111111111111";
const url=origin+"project/"+id;
const other=url.replace(/1$/,"2");
const target={pid:123,window:"chrome-window"};
const blank={ref:{...target,url,doc:"emptydoc",title:"Test project"},items:[],pending:0};
function folder(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"cf-onboarding-"));
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  const bookmark=macProjectBookmark(dir,(file,obj,mode)=>fs.writeFileSync(file,JSON.stringify(obj),{mode}));
  return {dir,file:path.join(dir,"flow-project.json"),bookmark};
}
function mock(bookmark) {
  const calls=[],opened=[],state={now:0,find:{missing:true},poll:{waiting:true},created:true};
  const run=async q=>{
    calls.push(q.op);
    switch(q.op){
      case "window":return state.windowResult ?? {target};
      case "useWindow":
        if(state.switched instanceof Error)throw state.switched;
        return {target:state.switched || target};
      case "support":return {mac:"ready"};
      case "follow":
        assert.deepEqual(q.target,target);
        if(state.poll instanceof Error)throw state.poll;
        return state.poll;
      case "new":
        assert.equal(q.homeDoc,"home");
        assert.deepEqual(q.target,target);
        if(state.created instanceof Error)throw state.created;
        return {created:state.created};
      case "find":
        assert.equal(q.url,url);
        return state.find;
      case "show":
        assert.deepEqual(q.target,target);
        if(state.show instanceof Error)throw state.show;
        return {shown:true};
      case "connect":
        assert.equal(q.frontOnly,true);
        if(state.front instanceof Error)throw state.front;
        return state.front ?? blank;
      case "status":return {items:[]};
      case "quote":throw Object.assign(new Error("closed"),{macCode:"CHANGED"});
      default:throw new Error("unexpected "+q.op);
    }
  };
  const start=()=>createMacFlow({bookmark,run,open:async(settings,url,bg)=>opened.push([settings,url,bg]),now:()=>state.now});
  const service=start();
  const send=(action,args={})=>service.request({action,...args});
  return {send,calls,opened,state,start};
}
test("The bookmark holds only a fixed-origin project id and rejects links, URLs and damaged input",t=>{
  const {file,bookmark}=folder(t);
  assert.equal(bookmark.read(),"");
  for(const bad of ["",null,url+"?x",url+"#fragment",url+"\n",url+"/other",origin+"project/../"+id,"https://other.example/project/"+id]){
    assert.equal(canonicalProject(bad),"");
    assert.throws(()=>bookmark.save(bad));
  }
  bookmark.save(url+"/");
  assert.equal(bookmark.read(),url);
  assert.deepEqual(JSON.parse(fs.readFileSync(file,"utf8")),{id});
  if(process.platform!=="win32")assert.equal(fs.statSync(file).mode & 0o777,0o600);
  fs.writeFileSync(file,"{");
  assert.equal(bookmark.read(),"");
  fs.writeFileSync(file,JSON.stringify({id:url}));
  assert.equal(bookmark.read(),"");
  fs.renameSync(file,file+".old");
  fs.writeFileSync(file+".old",JSON.stringify({id}));
  fs.symlinkSync(file+".old",file);
  assert.equal(bookmark.read(),"");
  bookmark.forget();
  assert.ok(fs.existsSync(file+".old"));
});
test("Interactive sign-in waits through loading and creates at most one blank project, without a credit action",async t=>{
  const {bookmark}=folder(t);
  const {send,calls,opened,state}=mock(bookmark);
  const {taskId}=await send("macStart");
  assert.deepEqual(opened,[[false,origin,true]]);
  await assert.rejects(send("macStart"));
  await assert.rejects(send("macCreate",{taskId}));
  await assert.rejects(send("macPoll",{taskId:"other"}));
  assert.equal((await send("macPoll",{taskId})).stage,"waiting");
  await send("macShow",{taskId});
  state.poll=Object.assign(new Error("loading"),{macCode:"PAGE"});
  assert.equal((await send("macPoll",{taskId})).stage,"waiting");
  state.poll={homeDoc:"home"};
  assert.equal((await send("macPoll",{taskId})).stage,"ready");
  assert.equal((await send("macCreate",{taskId})).stage,"creating");
  await assert.rejects(send("macCreate",{taskId}));
  assert.equal((await send("macPoll",{taskId})).stage,"creating");
  state.poll=blank;
  const result=await send("macPoll",{taskId});
  assert.equal(result.connected,true);
  assert.equal(result.images+result.videos,0);
  assert.equal(bookmark.read(),url);
  await assert.rejects(send("macPoll",{taskId}));
  await assert.rejects(send("macStart"));
  assert.equal(calls.filter(x=>x==="new").length,1);
  assert.ok(!calls.some(x=>["submit","quote","download"].includes(x)));
});
test("Stop, timeout, mismatched media and uncertain creation never repeat a click",async t=>{
  for(const condition of ["stop","expire","uncertain","already populated"]){
    const {bookmark}=folder(t);
    const {send,calls,state}=mock(bookmark);
    const {taskId}=await send("macStart");
    state.poll={homeDoc:"home"};
    await send("macPoll",{taskId});
    if(condition==="stop")await send("macStop",{taskId});
    if(condition==="expire")state.now=300000;
    if(condition==="uncertain")state.created=false;
    if(condition==="already populated"){
      await send("macCreate",{taskId});
      state.poll={...blank,items:[{title:"Other",mode:"image"}]};
      await assert.rejects(send("macPoll",{taskId}));
    }
    await assert.rejects(send("macCreate",{taskId}));
    await assert.rejects(send("macCreate",{taskId}));
    assert.equal(calls.filter(x=>x==="new").length,["uncertain","already populated"].includes(condition)?1:0);
    assert.equal(bookmark.read(),"");
  }
});

test("Slow login remains read-only, invalidates a stale home page and rejects a different window",async t=>{
  const {bookmark}=folder(t);
  const {send,calls,state}=mock(bookmark);
  const login=await send("macStart");
  state.poll={homeDoc:"home"};
  assert.equal((await send("macPoll",login)).stage,"ready");
  state.poll=Object.assign(new Error("Loading"),{macCode:"CONNECT"});
  state.now+=20_000;
  const updated=await send("macPoll",login);
  assert.equal(updated.delayed,true);
  assert.notEqual(updated.taskId,login.taskId);
  await assert.rejects(send("macCreate",login));
  state.poll={...blank,ref:{...blank.ref,window:"another"}};
  await assert.rejects(send("macPoll",updated));
  assert.equal(bookmark.read(),"");
  state.poll=blank;
  assert.equal((await send("macPoll",updated)).connected,true);
  assert.ok(!calls.includes("new"));
});

const missingWindow=()=>Object.assign(new Error("Window disappeared"),{macCode:"WINDOW"});
test("An unavailable sign-in window pauses without opening Chrome until requested",async t=>{
  for(const saved of [false,true]){
    const {bookmark}=folder(t);
    if(saved)bookmark.save(url);
    const {send,calls,state,opened}=mock(bookmark);
    const login=await send(saved?"macResume":"macStart");
    state.poll=missingWindow();
    const {paused}=await send("macPoll",login);
    assert.ok(paused.missing && !paused.created);
    assert.equal(!!paused.remembered,saved);
    assert.deepEqual((await send("macPoll",login)).paused,paused);
    assert.deepEqual((await send("status")).paused,paused);
    assert.equal(calls.filter(x=>x==="follow").length,1);
    assert.equal(opened.length,1);
    const next=await send("macContinue",paused);
    assert.notEqual(next.taskId,login.taskId);
    assert.deepEqual(opened,Array(2).fill([false,saved?url:origin,true]));
    await assert.rejects(send("macContinue",login));
    await assert.rejects(send("macCreate",next));
    state.poll=blank;
    assert.equal((await send("macPoll",next)).connected,true);
    assert.ok(!calls.includes("new"));
  }
});

test("After a creation request a missing window allows only deliberate project selection",async t=>{
  for(const step of ["macCreate","macPoll","macShow"]){
    const {bookmark}=folder(t);
    const {send,calls,state,opened}=mock(bookmark);
    const job=await send("macStart");
    state.poll={homeDoc:"home"};
    await send("macPoll",job);
    if(step==="macCreate")state.created=missingWindow();
    else await send("macCreate",job);
    state.poll=state.show=missingWindow();
    const {paused}=await send(step,job);
    assert.ok(!!paused.missing && paused.created);
    await assert.rejects(send("macCreate",job));
    const next=(await send("macContinue",paused)).paused;
    assert.notEqual(next.taskId,job.taskId);
    assert.deepEqual(opened,[[false,origin,true],[false,origin,false]]);
    await send("macStop",job);
    state.poll=blank;
    assert.deepEqual((await send("macPoll",next)).paused,next);
    await assert.rejects(send("macCreate",next));
    assert.equal(bookmark.read(),"");
    assert.equal((await send("macSelect",next)).connected,true);
    assert.equal(bookmark.read(),url);
    assert.equal(calls.filter(s=>s==="new").length,1);
    assert.ok(!calls.some(s=>["submit","quote","download"].includes(s)));
  }
});

test("Stop while reopening prevents late navigation and simultaneous attempts",async t=>{
  const {bookmark}=folder(t);
  const {send,state,opened}=mock(bookmark);
  const job=await send("macStart");
  state.poll=missingWindow();
  const {paused}=await send("macPoll",job);
  let finish;
  state.windowResult=new Promise(resolve=>{finish=resolve;});
  const reopening=send("macContinue",paused);
  await assert.rejects(send("macContinue",paused),{macCode:"BUSY"});
  await send("macStop",paused);
  finish({target});
  await assert.rejects(reopening);
  assert.equal((await send("status")).paused,undefined);
  assert.equal(opened.length,1);
});

test("A dismissed panel can continue the original sign-in, before or after one New project click",async t=>{
  const {bookmark}=folder(t);
  const {send,calls,opened,state}=mock(bookmark);
  const first=await send("macStart");
  state.poll={homeDoc:"home"};
  await send("macPoll",first);
  const paused=await send("status");
  assert.deepEqual(paused.paused,{taskId:first.taskId,created:false});
  assert.ok(!calls.includes("new"));
  const again=await send("macContinue",paused.paused);
  assert.notEqual(again.taskId,first.taskId);
  await send("macStop",first);
  await assert.rejects(send("macCreate",first));
  await assert.rejects(send("macCreate",again)); // must re-check the current home
  await send("macPoll",again);
  await send("macCreate",again);
  state.now=300001;
  assert.deepEqual((await send("macPoll",again)).paused,{taskId:again.taskId,created:true});
  await assert.rejects(send("macStart"));
  const final=await send("macContinue",(await send("status")).paused);
  assert.equal((await send("macPoll",final)).stage,"creating");
  await assert.rejects(send("macCreate",final));
  state.poll=blank;
  assert.equal((await send("macPoll",final)).connected,true);
  assert.equal(opened.length,1);
  assert.equal(calls.filter(c=>c==="new").length,1);
  assert.equal(bookmark.read(),url);
  assert.equal((await send("status")).paused,undefined);
});

test("Stop during a slow page check discards the late result and releases the attempt",async t=>{
  const {bookmark}=folder(t);
  const {send,state,calls}=mock(bookmark);
  const job=await send("macStart");
  let finish;
  state.poll=new Promise(resolve=>{finish=resolve;});
  const poll=send("macPoll",job);
  await send("macStop",job);
  finish(blank);
  await assert.rejects(poll);
  assert.equal(bookmark.read(),"");
  assert.equal((await send("status")).paused,undefined);
  assert.ok(!calls.includes("new"));
  const next=await send("macStart");
  state.now=1800000;
  await assert.rejects(send("macContinue",next));
  assert.equal((await send("status")).paused,undefined);
});

test("Simultaneous starts cannot launch a second Chrome window",async()=>{
  let finish;
  const calls=[];
  const service=createMacFlow({run:async q=>{calls.push(q.op);return new Promise(resolve=>{finish=resolve;});},open:async()=>{}});
  const job=service.request({action:"macStart"});
  await assert.rejects(service.request({action:"macStart"}),{macCode:"BUSY"});
  finish({target});
  await job;
  assert.deepEqual(calls,["window"]);
});

test("A quick reopen waits for the in-flight sign-in, even across a polling deadline",async t=>{
  const {bookmark}=folder(t);
  const {send,state,calls}=mock(bookmark);
  const job=await send("macStart");
  let finish;
  state.poll=new Promise(resolve=>{finish=resolve;});
  const poll=send("macPoll",job);
  const status=send("status");
  state.now=300100;
  finish({homeDoc:"home"});
  const waiting={taskId:job.taskId,created:false};
  assert.deepEqual((await poll).paused,waiting);
  assert.deepEqual((await status).paused,waiting);
  assert.ok(!calls.includes("new"));
  assert.equal((await send("macContinue",waiting)).stage,"waiting");
});
test("A new server can reattach only to the remembered project and never reuses an approval",async t=>{
  const {bookmark}=folder(t);
  const {send,state,start,opened,calls}=mock(bookmark);
  const old=await send("macConnect");
  const next=start();
  const missing=await next.request({action:"status"});
  assert.equal(missing.remembered,true);
  assert.equal(missing.connected,false);
  state.find={...blank,ref:{...blank.ref,url:other}};
  assert.equal((await next.request({action:"status"})).connected,false);
  state.find=blank;
  const restored=await next.request({action:"status"});
  assert.notEqual(restored.linkId,old.linkId);
  assert.equal(restored.direct,true);
  await assert.rejects(next.request({action:"generate",linkId:old.linkId,mode:"video",credits:8}));
  assert.deepEqual(opened,[]);
  assert.ok(!calls.includes("submit"));
  await next.request({action:"disconnect",linkId:restored.linkId});
  assert.equal(bookmark.read(),"");
  assert.equal(start().active(),false);
});
test("Only an explicit choice can adopt the front project and replace a pending window",async t=>{
  const {bookmark}=folder(t);
  const {send,calls,state}=mock(bookmark);
  const job=await send("macStart");
  state.poll={homeDoc:"home"};
  await send("macPoll",job);
  await send("macCreate",job);
  state.now+=300001;
  state.front=new Error("no front project");
  await assert.rejects(send("macConnect"));
  await assert.rejects(send("macSelect",job),/no front project/);
  const paused=(await send("status")).paused;
  assert.ok(paused.created);
  assert.equal(bookmark.read(),"");
  const next=await send("macContinue",paused);
  state.front={...blank,ref:{...blank.ref,url:other,title:"My choice"}};
  await assert.rejects(send("macSelect",job));
  assert.equal((await send("macSelect",next)).title,"My choice");
  assert.equal(bookmark.read(),other);
  await assert.rejects(send("macPoll",next));
  assert.equal(calls.filter(x=>x==="new").length,1);
  assert.equal(calls.filter(x=>x==="connect").length,2);
  assert.ok(!calls.includes("submit"));
});

test("Reopening a saved project can pause and resume without any new window or create click",async t=>{
  const {bookmark}=folder(t);
  bookmark.save(url);
  const {send,calls,state,opened}=mock(bookmark);
  const job=await send("macResume");
  state.now+=300001;
  const {paused}=await send("macPoll",job);
  assert.deepEqual(paused,{taskId:job.taskId,created:false,remembered:true});
  assert.deepEqual((await send("status")).paused,paused);
  const next=await send("macContinue",paused);
  await assert.rejects(send("macCreate",next));
  state.poll=blank;
  assert.equal((await send("macPoll",next)).connected,true);
  assert.deepEqual(opened,[[false,url,true]]);
  assert.ok(!calls.includes("new"));
});

test("Resume opens the saved URL with no create action even if the home page is visible",async t=>{
  const {bookmark}=folder(t);
  bookmark.save(url);
  const {send,opened,calls,state}=mock(bookmark);
  const {taskId}=await send("macResume");
  assert.deepEqual(opened,[[false,url,true]]);
  state.poll={homeDoc:"home"};
  assert.equal((await send("macPoll",{taskId})).stage,"waiting");
  await assert.rejects(send("macCreate",{taskId}));
  state.poll={...blank,ref:{...blank.ref,url:other}};
  await assert.rejects(send("macPoll",{taskId}));
  state.poll=blank;
  const result=await send("macPoll",{taskId});
  assert.equal(result.title,blank.ref.title);
  await assert.rejects(send("quote",{mode:"image",linkId:result.linkId,prompt:"keep draft"}),{code:"FLOW_RECONNECT"});
  await send("macForget");
  assert.equal(bookmark.read(),"");
  assert.ok(!calls.includes("new"));
  assert.ok(!calls.includes("submit"));
});

test("Google's numbered profile route stays bound to its own project, not the default account",t=>{
  const {bookmark,file}=folder(t);
  for(const slot of ["0","6","11"]){
    const routed=origin+"u/"+slot+"/project/"+id;
    assert.equal(canonicalProject(routed+"/"),routed);
    bookmark.save(routed);
    assert.deepEqual(JSON.parse(fs.readFileSync(file,"utf8")),{id,slot});
    assert.equal(bookmark.read(),routed);
  }
  for(const slot of ["","-1","1.1","01","../2","name","%33","3?authuser=1","123","1\n"]){
    assert.equal(canonicalProject(origin+"u/"+slot+"/project/"+id),"");
    fs.writeFileSync(file,JSON.stringify({id,slot}));
    assert.equal(bookmark.read(),"");
  }
  bookmark.save(url);
  assert.deepEqual(JSON.parse(fs.readFileSync(file,"utf8")),{id});
});

test("Existing home may be selected directly; a changed account or window invalidates old confirmation",async t=>{
  const {bookmark}=folder(t);
  const {send,calls,opened,state}=mock(bookmark);
  state.switched=new Error("not a Flow home");
  await assert.rejects(send("macUseWindow"));
  state.switched=target;
  const initial=await send("macUseWindow");
  assert.equal(initial.stage,"waiting");
  state.poll={homeDoc:"default"};
  const first=await send("macPoll",initial);
  assert.equal(first.stage,"ready");
  state.poll={homeDoc:"numbered"};
  const next=await send("macPoll",first);
  assert.notEqual(first.taskId,next.taskId);
  await assert.rejects(send("macCreate",first));
  const otherWindow=await send("macUseWindow",next);
  assert.notEqual(next.taskId,otherWindow.taskId);
  await assert.rejects(send("macCreate",next));
  await assert.rejects(send("macCreate",otherWindow));
  state.poll={waiting:true,welcome:true};
  assert.equal((await send("macPoll",otherWindow)).welcome,true);
  state.poll={homeDoc:"home"};
  const ready=await send("macPoll",otherWindow);
  assert.equal(calls.includes("new"),false);
  await send("macCreate",ready);
  await assert.rejects(send("macUseWindow",ready));
  await assert.rejects(send("macUseWindow"));
  state.now+=25_000;
  state.poll={waiting:true,welcome:true};
  const intro=await send("macPoll",ready);
  assert.equal(intro.welcome,true);
  assert.equal(intro.stage,"creating");
  await assert.rejects(send("macCreate",intro));
  const scoped=origin+"u/6/project/"+id;
  state.poll={...blank,ref:{...blank.ref,url:scoped}};
  assert.equal((await send("macPoll",intro)).connected,true);
  assert.equal(bookmark.read(),scoped);
  assert.deepEqual(opened,[]);
  assert.equal(calls.filter(s=>s==="new").length,1);
});

function runMacWindowScript({fileMenu="File",newWindowItem="New Window",newTitle,subrole="AXStandardWindow"}) {
  const nsArray=items=>({count:items.length,objectAtIndex:i=>items[i]});
  const makeNode=(hash,attrs)=>({__hash:hash,attrs});
  const existingWindow=makeNode(101,{AXTitle:"Existing - Google Chrome - Work",AXSubrole:"AXStandardWindow"});
  const windows=[existingWindow];
  let created=null;
  const menuItem=makeNode(12,{AXTitle:newWindowItem,AXEnabled:true});
  const menu=makeNode(11,{AXChildren:nsArray([menuItem])});
  const file=makeNode(10,{AXTitle:fileMenu,AXChildren:nsArray([menu])});
  const menuBar=makeNode(9,{AXChildren:nsArray([file])});
  const chromeApp=makeNode(1,{AXMenuBar:menuBar});
  const chromeProc={processIdentifier:4242,activationPolicy:0,active:false,bundleURL:{path:"/Applications/Google Chrome.app"}};
  const payload=JSON.stringify({op:"window",url:"https://flow.google.com/"});
  const ctx={
    ObjC:{import(){},unwrap:v=>v,castRefToObject:v=>v},
    Ref:()=>[],
    delay(){},
    $:Object.assign(v=>v,{
      NSUTF8StringEncoding:4,
      NSFileHandle:{fileHandleWithStandardInput:{readDataToEndOfFile:payload}},
      NSString:{alloc:{initWithDataEncoding:data=>data}},
      NSWorkspace:{sharedWorkspace:{URLForApplicationWithBundleIdentifier:()=>({path:"/Applications/Google Chrome.app",isNil:()=>false})}},
      NSRunningApplication:{runningApplicationsWithBundleIdentifier:id=>nsArray(id==="com.google.Chrome"?[chromeProc]:[])},
      AXIsProcessTrusted:()=>true,
      AXUIElementCreateApplication:()=>chromeApp,
      CFHash:node=>node.__hash,
      AXUIElementCopyAttributeValue(el,attr,out){
        if(el===chromeApp && attr==="AXWindows"){out[0]=nsArray(windows);return 0;}
        if(el && el.attrs && Object.prototype.hasOwnProperty.call(el.attrs,attr)){out[0]=el.attrs[attr];return 0;}
        return -25212;
      },
      AXUIElementPerformAction(el,action){
        if(el===menuItem && action==="AXPress"){
          created=makeNode(202,{AXTitle:newTitle,AXSubrole:subrole});
          windows.unshift(created);
          return 0;
        }
        return -25200;
      },
    }),
  };
  vm.runInNewContext(macScript,ctx);
  return JSON.parse(ctx.run());
}

test("Mac Chrome new-window detection accepts single-profile, multi-profile, localized and custom new-tab windows while rejecting incognito and dialogs",()=>{
  for(const [fileMenu,newWindowItem,newTitle] of [
    ["File","New Window","New Tab - Google Chrome"],
    ["File","New Window","New Tab - Google Chrome - Work"],
    ["File","New Window","New Tab – Google Chrome – Profile 2"],
    ["文件","打开新的窗口","新标签页 - Google Chrome"],
    ["文件","打开新的窗口","新标签页 - Google Chrome - zeus (zeusdeug)"],
    ["檔案","新增視窗","新分頁 - Google Chrome"],
    ["檔案","新增視窗","新分頁 - Google Chrome - 個人"],
    ["File","New Window","Momentum - Google Chrome - zeus (zeusdeug)"],
    ["File","New Window","新しいタブ - Google Chrome - 仕事"],
  ]){
    const result=runMacWindowScript({fileMenu,newWindowItem,newTitle});
    assert.deepEqual(result,{target:{pid:4242,window:"202"}},newTitle);
  }
  for(const [newTitle,subrole] of [
    ["New Incognito Tab - Google Chrome (Incognito)","AXStandardWindow"],
    ["无痕式新标签页 - Google Chrome（无痕模式）","AXStandardWindow"],
    ["無痕式新分頁 - Google Chrome（無痕模式）","AXStandardWindow"],
    ["New Tab - Google Chrome (Incognito)","AXStandardWindow"],
    ["Google Chrome","AXStandardWindow"],
    ["","AXStandardWindow"],
    ["New Tab - Google Chrome - Work","AXDialog"],
  ]){
    const result=runMacWindowScript({newTitle,subrole});
    assert.deepEqual(result,{error:"WINDOW"},`${newTitle} (${subrole})`);
  }
});

function runMacDocScript({payload,winTitle,docUrl,docChildren,onPress}) {
  const nsArray=items=>({count:items.length,objectAtIndex:i=>items[i]});
  const makeNode=(hash,attrs,children=[])=>{
    const node={__hash:hash,attrs:{...attrs}};
    if(children.length)node.attrs.AXChildren=nsArray(children);
    return node;
  };
  const doc=makeNode(301,{AXRole:"AXWebArea",AXURL:{absoluteString:docUrl}},docChildren);
  const win=makeNode(202,{AXTitle:winTitle,AXSubrole:"AXStandardWindow",AXMinimized:false},[doc]);
  const chromeApp=makeNode(1,{});
  const chromeProc={processIdentifier:4242,activationPolicy:0,active:false,bundleURL:{path:"/Applications/Google Chrome.app"}};
  const ctx={
    ObjC:{import(){},unwrap:v=>v,castRefToObject:v=>v},
    Ref:()=>[],
    delay(){},
    $:Object.assign(v=>v,{
      NSUTF8StringEncoding:4,
      NSFileHandle:{fileHandleWithStandardInput:{readDataToEndOfFile:JSON.stringify(payload)}},
      NSString:{alloc:{initWithDataEncoding:data=>data}},
      NSWorkspace:{sharedWorkspace:{URLForApplicationWithBundleIdentifier:()=>({path:"/Applications/Google Chrome.app",isNil:()=>false})}},
      NSRunningApplication:{runningApplicationsWithBundleIdentifier:id=>nsArray(id==="com.google.Chrome"?[chromeProc]:[])},
      AXIsProcessTrusted:()=>true,
      AXUIElementCreateApplication:()=>chromeApp,
      CFHash:node=>node.__hash,
      AXUIElementCopyAttributeValue(el,attr,out){
        if(el===chromeApp && attr==="AXWindows"){out[0]=nsArray([win]);return 0;}
        if(el && el.attrs && Object.prototype.hasOwnProperty.call(el.attrs,attr)){out[0]=el.attrs[attr];return 0;}
        return -25212;
      },
      AXUIElementPerformAction(el,action){
        if(onPress)return onPress(el,action,doc,nsArray);
        return -25200;
      },
    }),
  };
  vm.runInNewContext(macScript,ctx);
  return JSON.parse(ctx.run());
}

test("Mac Flow home detection works on the default Quick flow tab and switches to Projects only on explicit create",()=>{
  const makeNode=(hash,attrs)=>({__hash:hash,attrs});
  const quickTab=makeNode(401,{AXRole:"AXRadioButton",AXTitle:"快速流程",AXValue:1,AXEnabled:true});
  const projectsTab=makeNode(402,{AXRole:"AXRadioButton",AXTitle:"项目",AXValue:0,AXEnabled:true});
  const newProjectBtn=makeNode(403,{AXRole:"AXButton",AXTitle:"新建项目",AXEnabled:true});
  const pressed=[];
  const followed=runMacDocScript({
    payload:{op:"follow",target:{pid:4242,window:"202"},url:"",created:false},
    winTitle:"Google Flow - 打造视频、图片与自定义工具的 AI 创意工作室 - Google Chrome - liu (xiaoliu)",
    docUrl:"https://flow.google.com/",
    docChildren:[quickTab,projectsTab],
    onPress(el){pressed.push(el.__hash);return 0;},
  });
  assert.deepEqual(followed,{homeDoc:"301/https://flow.google.com/"});
  assert.deepEqual(pressed,[]);

  const created=runMacDocScript({
    payload:{op:"new",target:{pid:4242,window:"202"},homeDoc:followed.homeDoc},
    winTitle:"Google Flow - 打造视频、图片与自定义工具的 AI 创意工作室 - Google Chrome - liu (xiaoliu)",
    docUrl:"https://flow.google.com/",
    docChildren:[quickTab,projectsTab],
    onPress(el,action,doc,nsArray){
      if(action!=="AXPress")return -25200;
      pressed.push(el.__hash);
      if(el===projectsTab){
        quickTab.attrs.AXValue=0;
        projectsTab.attrs.AXValue=1;
        doc.attrs.AXChildren=nsArray([quickTab,projectsTab,newProjectBtn]);
      }
      return 0;
    },
  });
  assert.deepEqual(created,{created:true});
  assert.deepEqual(pressed,[402,403]);
});

test("Mac Flow project connect selects the level-1 project heading when date group subheadings exist",()=>{
  const makeNode=(hash,attrs)=>({__hash:hash,attrs});
  const baseNodes=[
    makeNode(501,{AXRole:"AXHeading",AXTitle:"12月 09 - 16:15",AXValue:1}),
    makeNode(502,{AXRole:"AXHeading",AXTitle:"12月9日周三",AXValue:2}),
    makeNode(503,{AXRole:"AXHeading",AXTitle:"12月10日周四",AXValue:2}),
    makeNode(504,{AXRole:"AXTextArea",AXDescription:"您希望创作什么？",AXValue:"\n",AXEnabled:true}),
    makeNode(505,{AXRole:"AXButton",AXDescription:"设置触发器",AXEnabled:true}),
    makeNode(506,{AXRole:"AXButton",AXDescription:"开始生成",AXEnabled:false}),
  ];
  const connected=runMacDocScript({
    payload:{op:"connect",frontOnly:true},
    winTitle:"Google Flow - 12月 09 - 16:15 - Google Chrome - liu (xiaoliu)",
    docUrl:url,
    docChildren:baseNodes,
  });
  assert.equal(connected.ref.title,"12月 09 - 16:15");
  assert.equal(connected.ref.url,url);

  const ambiguous=runMacDocScript({
    payload:{op:"connect",frontOnly:true},
    winTitle:"Google Flow - 12月 09 - 16:15 - Google Chrome - liu (xiaoliu)",
    docUrl:url,
    docChildren:[...baseNodes,makeNode(507,{AXRole:"AXHeading",AXTitle:"Second H1",AXValue:1})],
  });
  assert.deepEqual(ambiguous,{error:"PAGE"});
});

test("Mac Flow quote parses localized Chinese and English credit links with optional measure word",()=>{
  const makeNode=(hash,attrs,children=[])=>{
    const node={__hash:hash,attrs:{...attrs}};
    if(children.length)node.attrs.AXChildren={count:children.length,objectAtIndex:i=>children[i]};
    return node;
  };
  for(const [mode,creditLabel,expectedCredits,modelItem,extraNodes] of [
    ["image","0 个点数",0,"🍌 Nano Banana 3",[
      makeNode(620,{AXRole:"AXRadioButton",AXTitle:"图片",AXValue:1,AXEnabled:true}),
      makeNode(621,{AXRole:"AXRadioButton",AXTitle:"2K",AXValue:1,AXEnabled:true}),
      makeNode(622,{AXRole:"AXPopUpButton",AXTitle:"宽高比：16:9",AXEnabled:true}),
    ]],
    ["video","24 个点数",24,"Omni 1.2 Flash",[
      makeNode(620,{AXRole:"AXRadioButton",AXTitle:"视频",AXValue:1,AXEnabled:true}),
      makeNode(621,{AXRole:"AXRadioButton",AXTitle:"16:9",AXValue:1,AXEnabled:true}),
      makeNode(622,{AXRole:"AXRadioButton",AXTitle:"720p",AXValue:1,AXEnabled:true}),
      makeNode(623,{AXRole:"AXStaticText",AXValue:"8 秒"}),
    ]],
    ["image","12 個點數",12,"🍌 Nano Banana 3",[
      makeNode(620,{AXRole:"AXRadioButton",AXTitle:"图片",AXValue:1,AXEnabled:true}),
      makeNode(622,{AXRole:"AXPopUpButton",AXTitle:"宽高比：16:9",AXEnabled:true}),
    ]],
  ]){
    const trigger=makeNode(605,{AXRole:"AXButton",AXDescription:"设置触发器",AXEnabled:true});
    const picker=makeNode(610,{AXRole:"AXPopUpButton",AXTitle:"选择模型系列",AXEnabled:true});
    const oneRadio=makeNode(611,{AXRole:"AXRadioButton",AXTitle:"x1",AXValue:1,AXEnabled:true});
    const creditLink=makeNode(612,{AXRole:"AXLink",AXTitle:creditLabel,AXEnabled:true});
    const menuItem=makeNode(613,{AXRole:"AXMenuItem",AXTitle:modelItem,AXEnabled:true});
    const base=[
      makeNode(601,{AXRole:"AXHeading",AXTitle:"12月 09 - 16:15",AXValue:1}),
      makeNode(602,{AXRole:"AXHeading",AXTitle:"12月9日周三",AXValue:2}),
      makeNode(603,{AXRole:"AXTextArea",AXDescription:"您希望创作什么？",AXValue:"\n",AXEnabled:true}),
      makeNode(604,{AXRole:"AXCheckBox",AXTitle:"Flow 智能体",AXValue:0,AXEnabled:true}),
      trigger,
      makeNode(606,{AXRole:"AXButton",AXDescription:"开始生成",AXEnabled:false}),
    ];
    let popoverOpen=false, menuOpen=false;
    const sync=(doc,nsArray)=>{
      const children=[...base];
      if(popoverOpen)children.push(picker,oneRadio,creditLink,...extraNodes);
      if(menuOpen)children.push(menuItem);
      doc.attrs.AXChildren=nsArray(children);
    };
    const quoted=runMacDocScript({
      payload:{op:"quote",mode,ref:{pid:4242,window:"202",doc:"301",url,title:"12月 09 - 16:15"}},
      winTitle:"Google Flow - 12月 09 - 16:15 - Google Chrome - liu (xiaoliu)",
      docUrl:url,
      docChildren:base,
      onPress(el,action,doc,nsArray){
        if(action!=="AXPress")return -25200;
        if(el===trigger){popoverOpen=!popoverOpen;if(!popoverOpen)menuOpen=false;sync(doc,nsArray);return 0;}
        if(el===picker){menuOpen=true;sync(doc,nsArray);return 0;}
        if(el===menuItem){menuOpen=false;sync(doc,nsArray);return 0;}
        return 0;
      },
    });
    assert.equal(quoted.credits,expectedCredits,creditLabel);
    assert.equal(popoverOpen,false);
  }
});
