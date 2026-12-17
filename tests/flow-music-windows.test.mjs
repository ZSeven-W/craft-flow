import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createMusicWindows} from "../src/engines/flow-music-windows.mjs";
import {openWindowsChrome} from "../src/engines/flow-windows-client.mjs";
import {openFlowMusic} from "../src/engines/music-file.mjs";
import {EventEmitter} from "node:events";
import {fixture,conversation,identity,draft,songId} from "./flow-music-fixture.mjs";

const digest=text=>createHash("sha256").update(text).digest("hex");
const confirm=()=>({...draft,op:"confirmSend",plan:"MEMBER",credits:12345,approvedOnce:true,
  grantPending:true,expiresAt:Date.now()+60000});
function setup(st=fixture()){
  const actions=[];
  const ids=new WeakMap();
  let next=1,elements;
  const role={AXGroup:"Group",AXLink:"Hyperlink",AXButton:"Button",AXTextArea:"Edit",
    AXMenuItem:"MenuItem",AXMenu:"Menu",AXComboBox:"ComboBox",AXPopUpButton:"Button",AXStaticText:"Text"};
  function snapshot(){
    elements=new Map();
    const nodes=[];
    function visit(e,parent){
      if(e.AXRole==="AXWebArea")return;
      if(!ids.has(e))ids.set(e,String(next++));
      const id=ids.get(e);
      elements.set(id,e);
      nodes.push({parent,id,name:e.AXRole==="AXStaticText"?(e.AXValue??e.name):e.name,role:role[e.AXRole]||"Custom",
        aria:e.AXSubrole?"dialog":e.aria||"",value:e.AXRole==="AXTextArea"?e.AXValue:undefined,enabled:e.AXEnabled,
        expanded:e.AXExpanded??(e.AXRole==="AXPopUpButton"?false:undefined),url:e.url,automationId:e.AXDOMIdentifier});
      e.children.forEach(c=>visit(c,id));
    }
    st.doc.children.forEach(c=>visit(c,""));
    return {nodes};
  }
  async function call(command,...args){
    if(command==="musicFront")return {...st.state.ref};
    const {pid,window,doc,url}=st.state.ref;
    assert.deepEqual(args.slice(0,4),[pid,window,doc,url]);
    if(command==="snapshot")return snapshot();
    assert.equal(command,"action");
    const [, , , ,id,verb,value]=args;
    const node=elements.get(id);
    assert.ok(node);
    actions.push(verb);
    if(verb==="musicDraft"){
      assert.equal(node,st.input);
      st.input.AXValue=value;
      st.send.AXEnabled=true;
    }else if(verb==="musicSend"){
      assert.equal(node,st.send);
      assert.equal(st.input.AXValue,value);
      if(st.disconnect)throw Error("lost acknowledgement");
    }else if(verb==="musicClose")st.doc.children=st.page;
    else if(verb==="musicExpand")st.state.expand(node);
    else if(node===st.menu)st.doc.children=[st.account];
    else if(node===st.producer)st.doc.children=[st.dialog];
    else if(node.name==="Close")st.doc.children=st.page;
    else assert.ok(st.state.pressTrack(node));
    return {ok:true};
  }
  const request=createMusicWindows({withClient:fn=>fn({call}),sleep:async()=>{}});
  return {request,actions,st};
}
test("Windows opens the studio in regular Chrome without forwarding keys, switching profiles or assuming sign-in",async()=>{
  const chrome=String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`;
  const studio="https://www.flowmusic.app/session";
  let launched=0, detached=0;
  const launch=(exe, args, options)=>{
    ++launched;
    assert.equal(exe,chrome);
    assert.deepEqual(args,[studio]);
    assert.equal(options.env.GEMINI_API_KEY,undefined);
    assert.equal(options.env.NODE_OPTIONS,undefined);
    assert.equal(options.detached,true);
    assert.equal(options.stdio,"ignore");
    assert.equal(options.shell,false);
    const child=new EventEmitter();
    child.unref=()=>{++detached;};
    queueMicrotask(()=>child.emit("spawn"));
    return child;
  };
  assert.deepEqual(await openFlowMusic(url=>openWindowsChrome(url,{chrome,start:launch})),{opened:true});
  await assert.rejects(openWindowsChrome(studio,{chrome:null,start:launch}),/Chrome unavailable/);
  assert.equal(launched,1);
  assert.equal(detached,1);
  await assert.rejects(openWindowsChrome(studio,{chrome,start:()=>{
    const child=new EventEmitter();
    queueMicrotask(()=>child.emit("error",new Error("launch failed")));
    return child;
  }}),/launch failed/);
  const {request,st,actions}=setup();
  st.state.ref.url=studio;
  await assert.rejects(request({op:"inspect"}),{macCode:"CONNECT"});
  assert.deepEqual(actions,[]);
});

test("Windows Music uses the selected session, reads the plan, writes a draft and sends exactly once",async()=>{
  const {request,actions}=setup();
  const page=await request({op:"inspect"});
  assert.equal(page.model,"Lyria 4");
  assert.equal(page.profile,identity.profile);
  assert.equal(page.credits,12345);
  assert.equal((await request(draft)).drafted,true);
  assert.ok(!actions.includes("musicSend"));
  assert.equal((await request(confirm())).sent,true);
  assert.equal(actions.filter(a=>a==="musicSend").length,1);
});
test("Windows Music stops on ambiguous sessions, draft edits, account or balance changes and lost acknowledgements",async()=>{
  for(const change of ["page","draft","balance","profile","download","disconnect"]){
    const {request,actions,st}=setup();
    await request(draft);
    if(change==="page")st.state.ref.url="https://www.flowmusic.app/";
    if(change==="draft")st.input.AXValue+="x";
    if(change==="balance")st.account.children[1].name="100 credits";
    if(change==="profile")st.link.url="https://www.flowmusic.app/Another";
    if(change==="download")st.composer.children.push(st.make("AXButton","Remove file"));
    if(change==="disconnect")st.disconnect=true;
    await assert.rejects(request(confirm()),e=>change==="disconnect"?e.uncertain:e.beforeSend);
    assert.equal(actions.filter(a=>a==="musicSend").length,change==="disconnect"?1:0);
  }
});
test("Windows Music matches the exact song and arms the watcher before MP3",async()=>{
  const st=conversation();
  st.prepareMenu();
  const {request,actions}=setup(st);
  const q={...identity,op:"find",promptHash:digest(draft.prompt)};
  assert.equal((await request({...q,promptHash:digest("other")})).candidate,null);
  const {candidate}=await request(q);
  assert.equal(candidate.id,songId);
  await request({...q,op:"download",candidate},undefined,()=>actions.push("arm"));
  assert.deepEqual(actions,["musicPress","musicExpand","arm","musicPress"]);
  assert.deepEqual(st.events,["More options for Paper Boat","Expand Download","MP3"]);
});

test("Windows UIA may expose an inner play button inside the one song player",async()=>{
  const st=conversation();
  const inner=st.play.children[0];
  inner.children[0]=st.button("Play Paper Boat");
  const {request,actions}=setup(st);
  const review=await request({...identity,op:"reviewExisting"});
  assert.equal(review.candidate.id,songId);
  assert.equal(review.promptHash,digest(draft.prompt));
  assert.equal(review.prompt,undefined);
  st.card.children.push(st.button("Play Paper Boat"));
  assert.equal((await request({...identity,op:"reviewExisting"})).candidate,null);
  assert.deepEqual(actions,[]);
});

test("UIA empty live text is not a dialog, but a message, child, or alertdialog blocks review",async()=>{
  const st=conversation();
  const live=st.make("AXStaticText","");
  live.aria="alert";
  st.doc.children.push(live);
  const {request,actions}=setup(st);
  const review=()=>request({...identity,op:"reviewExisting"});
  assert.equal((await review()).candidate.id,songId);
  live.AXValue="Please confirm";
  await assert.rejects(review(),{macCode:"MENU"});
  live.AXValue="";
  live.children.push(st.button("Close"));
  await assert.rejects(review(),{macCode:"MENU"});
  live.children=[];
  live.aria="alertdialog";
  await assert.rejects(review(),{macCode:"MENU"});
  assert.deepEqual(actions,[]);
});

test("Windows Music accepts exact ?t=true session URLs and rejects other queries",async()=>{
  for(const suffix of ["?t=true","/?t=true"]){
    const {request,actions,st}=setup();
    const tagged=st.state.ref.url+suffix;
    st.state.ref.url=tagged;
    const page=await request({op:"inspect"});
    assert.equal(page.ref.url,tagged);
    assert.equal((await request({...draft,ref:page.ref})).drafted,true);
    assert.equal((await request({...confirm(),ref:page.ref})).sent,true);
    assert.equal(actions.filter(a=>a==="musicSend").length,1);
  }
  for(const bad of ["?q=1","?T=TRUE","?t=false","?t=true&x=1"]){
    const other=setup();
    other.st.state.ref.url+=bad;
    await assert.rejects(other.request({op:"inspect"}),{macCode:"CONNECT"});
    assert.deepEqual(other.actions,[]);
  }
});

test("Windows Music allows a remounted wrapped input and detached Send button, never a live or isolated replacement",async()=>{
  for(const mode of ["both-detached","send-only"]){
    const st=fixture();
    st.state.approved=true;
    st.input.AXValue=draft.prompt;
    st.send.AXEnabled=true;
    const wrap=input=>st.make("AXGroup","",{children:[input]});
    st.composer.children[0]=wrap(st.input);
    const {request,actions}=setup(st);
    const origClose=st.page;
    const origSend=st.send;
    const origInput=st.input;
    let remountedOnce=false;
    const trigger=()=>{
      if(remountedOnce)return;
      remountedOnce=true;
      if(mode!=="send-only"){
        const nextInput={...origInput};
        st.composer.children[0]=wrap(nextInput);
        st.input=nextInput;
      }
      const nextSend={...origSend};
      st.composer.children[3]=nextSend;
      st.send=nextSend;
    };
    const origChildren=st.doc.children;
    Object.defineProperty(st.doc,"children",{
      get(){return this._c;},
      set(v){this._c=v; if(v===origClose && this._sawDialog)trigger(); if(v.length===1 && v[0]===st.dialog)this._sawDialog=true;},
      configurable:true,
    });
    st.doc._c=origChildren;
    if(mode==="both-detached"){
      assert.equal((await request(confirm())).sent,true);
      assert.equal(actions.filter(a=>a==="musicSend").length,1);
    }else{
      await assert.rejects(request(confirm()),{macCode:"CHANGED",beforeSend:true});
      assert.equal(actions.filter(a=>a==="musicSend").length,0);
    }
  }
});
