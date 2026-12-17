import {setTimeout as wait} from "node:timers/promises";
import {musicDriver, musicSession} from "./flow-music-mac.mjs";
import {windowsClient} from "./flow-windows-client.mjs";

const session=/^https:\/\/www\.flowmusic\.app\/session\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/?(?:\?t=true)?$/;
const roles=new Map(Object.entries({
  button:"AXButton",link:"AXLink",hyperlink:"AXLink",textbox:"AXTextArea",edit:"AXTextArea",
  menu:"AXMenu",menuitem:"AXMenuItem",combobox:"AXComboBox",text:"AXStaticText",img:"AXImage",image:"AXImage",
  dialog:"AXDialog",window:"AXDialog",alertdialog:"AXAlert",alert:"AXAlert",progressbar:"AXProgressIndicator",
  group:"AXGroup",pane:"AXGroup",custom:"AXGroup",checkbox:"AXCheckBox"
}));
function reject(code) {throw Object.assign(new Error(code),{code});}

// Convert only the selected top-level document. Keep the ancestry for
// message/card matching. Re-resolve element IDs after every menu transition.
function updateTree(doc,nodes) {
  if(!Array.isArray(nodes) || !nodes.length || nodes.length>2400)reject("PAGE");
  const index=new Map();
  doc.children=[];
  for(const node of nodes){
    const parent=node.parent ? index.get(node.parent) : doc;
    if(!parent || !node.id || index.has(node.id) || typeof node.name!=="string" ||
       typeof node.role!=="string" || parent.depth>=54)reject("PAGE");
    const role=roles.get((node.aria||"").toLowerCase()) || roles.get(node.role.toLowerCase()) || "AXGroup";
    if(["Password","Document"].includes(node.role))reject("PAGE");
    const popup=(role==="AXButton" || role==="AXComboBox") && typeof node.expanded==="boolean";
    const item={...node,depth:parent.depth+1,children:[],AXRole:popup?"AXPopUpButton":role,
      AXEnabled:node.enabled===true,AXExpanded:node.expanded,AXDOMIdentifier:node.automationId,
      AXValue:role==="AXStaticText"?node.name:node.value};
    parent.children.push(item);
    index.set(node.id,item);
  }
  // Chrome exposes an idle live region as an empty Text/alert leaf.
  // Never dismiss a dialog, an alert with content, or a container.
  for(const item of index.values()){
    if(item.role==="Text" && item.aria==="alert" && item.name==="" && !item.value && !item.children.length)
      item.AXRole="AXStaticText";
  }
  return index;
}

export function createMusicWindows({withClient=windowsClient({timeout:45_000}), sleep=wait}={}){
  return musicDriver(async(q,signal,arm)=>{
    let attempted=false, armed=false;
    try{
      return await withClient(async client=>{
        const call=async(...args)=>{
          signal?.throwIfAborted();
          const reply=await client.call(...args);
          signal?.throwIfAborted();
          if(!reply || reply.error)reject(reply?.error || "PAGE");
          return reply;
        };
        const {pid,window,doc:id,url}=await call("musicFront");
        if(!Number.isSafeInteger(pid) || pid<1 || !window || !id || !session.test(url))reject("CONNECT");
        const ref={pid,window,doc:id,url};
        const address=[pid,window,id,url];
        const doc={id,url,depth:0,AXRole:"AXWebArea"};
        let index;
        async function refresh(){
          index=updateTree(doc,(await call("snapshot",...address)).nodes);
        }
        await refresh();
        const live=node=>node===doc?doc:index.get(node.id);
        async function action(node,verb,text=""){
          const fresh=live(node);
          if(!fresh || !fresh.AXEnabled || fresh.name!==node.name || fresh.AXRole!==node.AXRole)reject("CHANGED");
          if(verb==="musicSend"){
            if(attempted || q.op!=="confirmSend" || !q.approvedOnce || !(q.expiresAt>Date.now()))reject("APPROVAL");
            attempted=true;
          }
          if(node.name==="MP3" && !armed)reject("DOWNLOAD");
          return (await call("action",...address,node.id,verb,text)).ok===true;
        }
        return musicSession(q,{
          async runSteps(steps){
            let step=steps.next();
            while(!step.done){
              let value;
              try{value=await step.value;}
              catch(error){step=steps.throw(error);continue;}
              step=steps.next(value);
            }
            return step.value;
          },
          front:()=>({doc,ref}),children:e=>live(e)?.children || [],attr:(e,k)=>live(e)?.[k]??null,
          key:e=>e.id,name:e=>live(e)?.name || "",href:e=>live(e)?.url || "",
          pause:async seconds=>{await sleep(seconds*1000,undefined,{signal});await refresh();},
          press:e=>/^(Send message|发送消息|傳送訊息)$/i.test(e.name)
            ?action(e,"musicSend",q.prompt):action(e,"musicPress"),
          cancelMenu:e=>action(e,"musicClose"),expand:e=>action(e,"musicExpand"),
          setDraft:(e,text)=>action(e,"musicDraft",text),
          beforeDownload:async()=>{
            if(armed || q.op!=="download" || !arm)reject("DOWNLOAD");
            await arm();
            armed=true;
            await refresh();
            return true;
          }
        });
      },signal);
    }catch(err){
      if(attempted)return {error:"UNCERTAIN"};
      signal?.throwIfAborted();
      return {error:err.code || "PAGE",preflight:true};
    }
  });
}
