import {controls,flowModels} from "./flow-controls.mjs";
import path from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import {failFlow as fail} from "./flow-mac.mjs";
import {canonicalProject} from "./flow-mac-start.mjs";
import {watchFlowOriginal} from "./flow-download.mjs";
import {windowsClient} from "./flow-windows-client.mjs";
import {windowsPage,projectIdentity,composer,inspectAccount,priceFor,clean,labels,unique} from "./flow-windows-page.mjs";

const home="https://flow.google.com/";
const isHome=url=>typeof url==="string" && /^https:\/\/flow\.google\.com\/(?:u\/(?:0|[1-9]\d?)\/)?$/.test(url);
const validTarget=t=>Number.isSafeInteger(t?.pid) && t.pid>0 && typeof t.window==="string" && !!t.window;
const matches=(w,t)=>w.pid===t.pid && w.window===t.window;
const bound=({pid,window,doc,url})=>({pid,window,doc,url});
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const visibleWindow=w=>validTarget(w) && typeof w.doc==="string" && !!w.doc && (isHome(w.url) || canonicalProject(w.url));
const projectPage=w=>!!canonicalProject(w.url);
const agentOff=page=>page.get(["CheckBox","Button"],labels.agent).selected===false;
const validateUrl=url=>{
  if(url!==home && !canonicalProject(url))fail("CHANGED");
  return url;
};

// The MCP service owns approvals, local project IDs, recovery and selection.
// This driver only understands one visible Flow page and a single operation.
export function createWindowsFlowDriver({withClient=windowsClient(),sleep=wait,now=Date.now,folders,watchOriginal=watchFlowOriginal,platform="win32"}={}){
  async function run(q,signal){
    signal?.throwIfAborted();
    try{return await withClient(async client=>{
      async function call(command,...args){
        signal?.throwIfAborted();
        const value=await client.call(command,...args);
        signal?.throwIfAborted();
        if(value?.error==="PERMISSION"){
          if(q.op==="support")return {mac:"permission"};
          const msg=platform==="linux"
            ? "无法访问浏览器窗口。请确认系统已启用 AT-SPI2 无障碍服务并安装 Python GObject 绑定（Arch: python-gobject 与 at-spi2-core；Ubuntu: python3-gi 与 gir1.2-atspi-2.0），再检查连接。"
            : "无法访问浏览器窗口。请用普通用户权限打开 Antigravity 和 Edge 或 Chrome，再检查连接。";
          throw Object.assign(new Error(msg),{macCode:"PERMISSION"});
        }
        if(value?.error)fail(value.error);
        if(!value)fail("CONTROL");
        return value;
      }
      const delay=async ms=>{
        await sleep(ms,undefined,{signal});
        signal?.throwIfAborted();
      };
      if(q.op==="support"){
        const {mac}=await call("support");
        return {mac:["ready","chrome","permission"].includes(mac)?mac:"unavailable"};
      }
      if(q.op==="window"){
        const {target}=await call("open",validateUrl(q.url || home));
        if(!validTarget(target))fail("WINDOW");
        return {target:{pid:target.pid,window:target.window,opened:true},navigated:true};
      }
      if(q.op==="show"){
        if(!validTarget(q.target))fail("WINDOW");
        const {shown}=await call("show",q.target.pid,q.target.window,...(q.target.opened?["opened"]:[]));
        return {shown:shown===true};
      }
      const {windows,incomplete}=await call("windows");
      if(!Array.isArray(windows))fail("WINDOW");
      const valid=windows.filter(visibleWindow);
      const projects=valid.filter(projectPage);
      if(q.op==="accounts"){
        const refs=projects.filter(w=>!w.minimized).slice(0,10).map(bound);
        return {refs,incomplete:!!incomplete || projects.length!==refs.length || windows.length!==valid.length};
      }
      const ref=q.ref;
      const target=ref || q.target;
      let w;
      if(q.op==="find"){
        if(!canonicalProject(q.url))fail("CHANGED");
        const list=projects.filter(v=>canonicalProject(v.url)===canonicalProject(q.url));
        if(!list.length)return {missing:true};
        w=unique(list,fail,"MULTIPLE");
      }else if(q.op==="connect" || q.op==="useWindow"){
        w=unique(valid.filter(v=>v.front===true && !v.minimized),fail,q.op==="connect"?"CONNECT":"HOME");
        if(q.op==="useWindow")return {target:{pid:w.pid,window:w.window}};
      }else{
        if(!validTarget(target))fail("WINDOW");
        const matching=valid.filter(v=>matches(v,target));
        if(!matching.length && (q.op==="follow" || q.op==="wait")){
          const result=await call("exists",target.pid,target.window);
          if(result.exists===false)fail(q.op==="wait"?"CLOSED":"WINDOW");
          if(q.op==="follow")return {waiting:true}; // Google sign-in and redirects are outside our scope.
        }
        w=unique(matching,fail,"CHANGED");
      }
      if(w.minimized)fail("PAGE");
      if(ref && (ref.doc!==w.doc || ref.url!==w.url))fail("CHANGED");
      const address=[w.pid,w.window,w.doc,w.url];
      let title=ref?.title,layout=ref?.layout;
      async function snapshot(){
        const {nodes,documentTitle}=await call("snapshot",...address);
        const page=windowsPage(nodes,fail);
        if(projectPage(w) && !(q.op==="follow" && page.welcome)){
          const identity=projectIdentity(page,documentTitle,fail);
          if((title!==undefined && title!==identity.title) || (layout && layout!==identity.layout))fail("CHANGED");
          title=identity.title;
          layout=page.layout=identity.layout;
          if(layout==="classic" && page.hasAgentSettings && (q.op==="quote" || q.op==="submit"))fail("DRAFT");
        }
        // Flow can show Try again while the original is still rendering.
        // Block a new send, but keep returning the inventory to the observer.
        page.siteNotice=page.find("Text",controls.siteError).length>0 && page.find("Button",controls.retry).length>0;
        if(page.siteNotice && (q.op==="quote" || q.op==="submit"))fail("SITE_ERROR");
        return page;
      }
      async function action(node,verb="press",text=""){
        if(!node || node.enabled!==true)fail("CONTROL");
        if((await call("action",...address,node.id,verb,text)).ok!==true)fail("CONTROL");
      }
      const until=async (ready,initial=250)=>{
        let s;
        for(let i=0;i<7;i++){
          await delay(i?170:initial);
          s=await snapshot();
          if(ready(s))break;
        }
        return s;
      };
      if(isHome(w.url)){
        if(!["follow","new"].includes(q.op))fail("CONNECT");
        if(q.url || q.created)return {waiting:true};
        const page=await snapshot();
        if(page.welcome && q.op==="follow")return {waiting:true,welcome:true};
        const buttons=page.find("Button",labels.newProject);
        const projects=page.find(["RadioButton","TabItem","Button"],/^(Projects|项目|專案)$/i);
        const clear=!page.welcome && !page.menu && !page.find("Dialog").length && projects.length===1;
        if(q.op==="follow" && clear && !buttons.length && projects[0].selected!==true)
          return {waiting:true,needsProjects:true};
        const ready=clear && projects[0].selected!==false && buttons.length===1 && buttons[0].enabled===true;
        const homeDoc=w.doc+"/"+w.url;
        if(q.op==="follow")return ready?{homeDoc}:{waiting:true};
        if(!ready || q.homeDoc!==homeDoc)fail("CHANGED");
        await action(buttons[0]);
        return {created:true};
      }
      if(q.op==="new" || (q.url && canonicalProject(q.url)!==canonicalProject(w.url)))fail("CHANGED");
      function editor(s,empty){
        const control=composer(s,fail);
        const {input,submit,kind}=control;
        if(kind==="agent")fail("DRAFT");
        if(kind!=="classic" && kind!==q.mode)fail("CHANGED");
        if(empty && (typeof input.value!=="string" || clean(input.value) || submit.enabled!==false ||
          s.find("Button",labels.clear).length || (kind==="classic" && !agentOff(s))))fail("DRAFT");
        return control;
      }
      function clearMenus(s){
        if(s.panels.length || s.menu || s.settings || s.find(["List","Group"],labels.commands).length ||
          s.find("Dialog").length)fail("MENU");
      }
      const view=s=>({ref:{...bound(w),title,layout},items:s.media,pending:s.pending.length});
      let page=await snapshot();
      if(q.op==="follow" && page.welcome)return {waiting:true,welcome:true};
      composer(page,fail);
      if(["connect","find","follow"].includes(q.op))return view(page);
      if(!ref)fail("CHANGED");
      if(q.op==="status")return {items:page.media,pending:page.pending.length};
      if(q.op==="wait"){
        if(page.pending.length>1)fail("ITEM");
        const item=page.pending[0];
        return {items:page.media,pending:page.pending.length,queued:!!item?.queued,...(page.siteNotice?{siteNotice:true}:{}),
          percent:item && (q.onlyPending || item.text?.includes(q.prompt)) ? item.percent : null};
      }
      if(q.op==="wakeQueue"){
        // Re-reading the selected document refreshes UIA without moving the
        // user's mouse, activating Chrome or refreshing a submitted page.
        return {raised:false};
      }
      if(q.op==="download"){
        clearMenus(page);
        const tile=s=>{
          if(s.pending.length || (q.expectedItems && !same(s.media,q.expectedItems)))fail("ITEM");
          return unique(s.items.filter(t=>t.title===q.title && t.mode===q.mode),fail,"ITEM").node;
        };
        const original=tile(page);
        await action(original,"menu");
        const menu=await until(s=>s.find("MenuItem",labels.download).length);
        if(tile(menu).id!==original.id)fail("ITEM");
        await action(menu.get("MenuItem",labels.download,"ORIGINAL"));
        const formats=await until(s=>s.find("MenuItem",labels.original).length);
        if(tile(formats).id!==original.id)fail("ITEM");
        await action(formats.get("MenuItem",labels.original,"ORIGINAL"));
        return {downloaded:true};
      }
      if(!["account","quote","submit"].includes(q.op))fail("CONTROL");
      if(q.op!=="account" && (!q.expectedEmail || !["image","video"].includes(q.mode)))fail("ACCOUNT");
      clearMenus(page);
      await action(page.get(["Button","ComboBox"],labels.details,"ACCOUNT"));
      const active=await until(s=>{
        if(!s.panels.length)return false;
        const panel=unique(s.panels,fail,"ACCOUNT");
        if(!panel.members.some(n=>n.role==="Button" && labels.close.test(n.name)))return false;
        const {account}=inspectAccount(panel,fail);
        return account.email && account.credits!==undefined;
      });
      const {account,close}=inspectAccount(unique(active.panels,fail,"ACCOUNT"),fail);
      await action(close);
      page=await until(s=>!s.panels.length,140);
      if(page.panels.length || !account.email || (q.expectedEmail &&
         account.email.toLowerCase()!==q.expectedEmail.toLowerCase()))fail("ACCOUNT");
      if(q.op==="account")return {...view(page),account};

      if(page.pending.length)fail("BUSY");
      clearMenus(page);
      const mode=q.mode==="video"?labels.videoMode:labels.imageMode;
      const allowed=flowModels[q.mode];
      const model=q.model || allowed[0];
      if(!allowed.includes(model))fail("MODEL");
      const selected=(s,re)=>s.find("RadioButton",re).filter(n=>n.selected===true).length===1;
      const direct=layout==="chats";
      const modeSelected=s=>direct ? composer(s,fail).kind===q.mode : selected(s,mode);
      const manual=q.mode==="video"?"DIRECT_VIDEO":"DIRECT_IMAGE";
      if(direct && composer(page,fail).kind!==q.mode){
        // A confirmation must never switch modes or enter chat. On a quote
        // only, try Flow's own command picker without sending a message.
        if(q.op!=="quote")fail("CHANGED");
        let control=composer(page,fail);
        if(control.kind!=="chat"){
          if(control.submit.enabled!==false || typeof control.input.value!=="string" ||
             clean(control.input.value) || page.find("Button",labels.clear).length)fail("DRAFT");
          await action(control.remove,"removeCommand");
          page=await until(s=>s.find("Edit",labels.chat).length===1);
          control=composer(page,fail);
        }
        if(control.kind!=="chat")fail(manual);
        clearMenus(page);
        if(control.submit.enabled!==false || control.input.empty===false ||
           page.find("Button",labels.clear).length)fail("DRAFT");
        // Some UIA providers expose the chat label without a Value pattern.
        // Never try writing to that editor or claim it contains a draft.
        if(control.input.empty!==true)fail(manual);
        const option=labels[q.mode];
        try{
          await action(control.input,"commands");
          const picker=await until(s=>s.find("ListItem",option).length>0);
          const chat=picker.get("Edit",labels.chat,"CHANGED");
          if(chat.id!==control.input.id)fail("CHANGED");
          const list=picker.find(["List","Group","Custom"],labels.commands);
          const choices=picker.find("ListItem",option);
          if(chat.slash!==true || list.length!==1 || choices.length!==1 || choices[0].parent!==list[0].id){
            if(chat.slash===true)await action(chat,"resetCommands");
            fail(manual);
          }
          try{
            await action(choices[0],"chooseCommand");
          }catch(error){
            if(error.macCode!=="CONTROL")throw error;
            // An unavailable action or a lost acknowledgement is not a
            // reason to click twice. Check the resulting editor instead.
          }
          page=await until(s=>s.find("Edit",labels.direct).length===1);
          const remaining=page.find("Edit",labels.chat);
          if(remaining.length){
            if(remaining[0].id!==chat.id)fail("CHANGED");
            if(remaining[0].slash===true)await action(remaining[0],"resetCommands");
            else if(remaining[0].empty===false)fail("DRAFT");
            fail(manual);
          }
          if(!modeSelected(page))fail(manual);
          clearMenus(page);
        }catch(error){
          if(error.macCode==="CONTROL")fail(manual);
          throw error;
        }
      }
      if(q.op==="submit" && (direct ? q.expected?.direct!==q.mode : q.expected?.direct))fail("CHANGED");
      const readPrice=s=>priceFor(s,mode,model,fail);
      await action(editor(page,true).settings);
      let quote;
      try{
        let s=await until(v=>v.find("RadioButton",direct?labels.one:mode).length,380);
        if(!modeSelected(s)){
          if(direct || q.op==="submit")fail("CHANGED");
          await action(s.get("RadioButton",mode));
          s=await until(modeSelected,450);
        }
        if(!modeSelected(s))fail("COST");
        await action(s.get(["Button","ComboBox"],labels.family));
        const models=v=>v.find(["MenuItem","ListItem"]).filter(n=>n.name.replace(/^🍌\s*/u,"")===model);
        if(q.listModels && q.op==="quote"){
          const choices=await until(v=>v.menu);
          const options=choices.find(["MenuItem","ListItem"]);
          const available=allowed.filter(m=>{
            const matches=options.filter(n=>n.name.replace(/^🍌\s*/u,"")===m);
            return matches.length===1 && matches[0].enabled;
          });
          await action(choices.get(["Button","ComboBox"],labels.family));
          if((await until(v=>!v.menu)).menu)fail("MENU");
          if(!available.length)fail("MODEL");
          return {models:available,account};
        }
        const choices=await until(v=>models(v).length);
        await action(unique(models(choices),fail,"MODEL"));
        s=await until(v=>!v.menu && modeSelected(v),500);
        if(!modeSelected(s) || s.menu)fail("COST");
        if(!selected(s,labels.one)){
          if(q.op==="submit")fail("CHANGED");
          await action(s.get("RadioButton",labels.one));
          s=await until(v=>selected(v,labels.one),450);
        }
        quote=readPrice(s);
        await delay(460);
        if(!same(readPrice(await snapshot()),quote))fail("COST");
      }finally{
        if(!signal?.aborted){
          const last=await snapshot();
          if(last.settings && !last.menu)await action(last.get(["Button","ComboBox"],labels.trigger));
        }
      }
      if(q.op==="quote")return {account,...quote};
      if(!q.prompt || !same(quote,q.expected) || !(q.expires>now()) || !Array.isArray(q.before))fail("CHANGED");
      const before=await until(s=>!s.settings);
      clearMenus(before);
      if(before.pending.length || !same(before.media,q.before))fail("CHANGED");
      const {input}=editor(before,true);
      await action(input,"set",q.prompt);
      await delay(550);
      const after=await snapshot();
      clearMenus(after);
      const ready=editor(after,false);
      if(ready.input.id!==input.id || clean(ready.input.value)!==q.prompt || ready.submit.enabled!==true ||
         after.pending.length || (!direct && !agentOff(after)) ||
         !same(after.media,q.before) || !(q.expires>now()))fail("INPUT");
      signal?.throwIfAborted();
      // The receipt is already durable. Once the request leaves this process,
      // even a lost native acknowledgement must never trigger another press.
      try{await action(ready.submit);}catch{fail("UNCERTAIN");}
      return {submitted:true,items:after.media};
    },signal);}catch(error){
      if(error.macCode)throw error;
      signal?.throwIfAborted();
      if(q.op==="support")return {mac:"unavailable"};
      fail(q.op==="submit"?"PRECHECK":"PAGE");
    }
  }
  async function open(settings,url=home){
    if(settings)fail("CONTROL");
    await run({op:"window",url:validateUrl(url)});
  }
  async function downloadsDirectory(signal){
    const downloads=folders?.resolve() ?? (await withClient(client=>client.call("support"),signal)).downloads;
    if(platform==="linux"){
      if(typeof downloads!=="string" || !downloads.startsWith("/") ||
         !path.posix.isAbsolute(downloads) || path.posix.parse(downloads).root===downloads)fail("ORIGINAL");
      return downloads;
    }
    if(typeof downloads!=="string" || !/^[A-Z]:[\\/]/i.test(downloads) ||
       !path.win32.isAbsolute(downloads) || path.win32.parse(downloads).root===downloads)fail("ORIGINAL");
    return downloads;
  }
  async function watch(title,file,options){
    return watchOriginal(title,file,{...options,directory:await downloadsDirectory(options.signal)});
  }
  return {run,open,watch,downloadsDirectory};
}
