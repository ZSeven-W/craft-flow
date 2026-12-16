export const macScript = String.raw`// JavaScript for Automation. Sent as a constant to macOS osascript. The request
// arrives separately on stdin. No Apple Events, browser scripting or keystrokes.
ObjC.import("AppKit");
ObjC.import("ApplicationServices");
function run() {
  const raw = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  const args = JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(raw, $.NSUTF8StringEncoding)));
  try { return JSON.stringify(execute(args)); }
  catch (err) { return JSON.stringify({error:err.code || "PAGE"}); }
}
function stop(code) { const e=new Error(code); e.code=code; throw e; }
function ax(el,k) {
  const r=Ref();
  if ($.AXUIElementCopyAttributeValue(el,$(k),r)===0) return ObjC.castRefToObject(r[0]);
}
function val(el,k){const v=ax(el,k);return v===undefined ? null:ObjC.unwrap(v);}
function list(el,k) {
  const a=ax(el,k), out=[];
  if (a) for(let i=0;i<a.count;i++)out.push(a.objectAtIndex(i));
  return out;
}
function label(e) { return String(val(e,"AXDescription")||val(e,"AXTitle")||"").trim(); }
function href(e) { const u=ax(e,"AXURL"); return u ? ObjC.unwrap(u.absoluteString) : ""; }
function clean(s){return String(s||"").replace(/[\u200b\ufeff]/g,"").trim();}
function unique(items,code) { if(items.length!==1)stop(code||"PAGE"); return items[0]; }
function key(e) {return String($.CFHash(e));}
function execute(q) {
  const bundle="com.google.Chrome";
  const available=$.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier(bundle);
  if(q.op==="support")return {mac:!available||available.isNil() ? "chrome" : $.AXIsProcessTrusted()?"ready":"permission"};
  if(!$.AXIsProcessTrusted())stop("PERMISSION");
  const apps=$.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundle);
  const normal=[];
  for(let i=0;i<apps.count;i++) {
    const a=apps.objectAtIndex(i);
    if(Number(a.activationPolicy)===0 && ObjC.unwrap(a.bundleURL.path)===ObjC.unwrap(available.path))normal.push(a);
  }
  if(!normal.length && q.op==="window")return {launch:true};
  if(!normal.length && q.op==="accounts")return {refs:[]};
  if(!normal.length && q.op==="find")return {missing:true};
  if(!normal.length && q.op==="follow" && q.target)stop("WINDOW");
  const pid=Number(unique(normal,"CONNECT").processIdentifier);
  const app=$.AXUIElementCreateApplication(pid);
  const windows=list(app,"AXWindows");
  function hostWindow(active){
    const hosts=$.NSRunningApplication.runningApplicationsWithBundleIdentifier("com.google.antigravity");
    for(let i=0;i<hosts.count;i++){
      const host=hosts.objectAtIndex(i);
      if(Number(host.activationPolicy)!==0 || (active && !host.active))continue;
      const hostPid=Number(host.processIdentifier);
      const w=list($.AXUIElementCreateApplication(hostPid),"AXWindows")[0];
      if(w)return {app:host,id:String(hostPid)+"/"+key(w)};
    }
  }
  function restoreHost(target){
    try {
      if(!target.source || !normal[0].active)return;
      const source=hostWindow(false);
      if(source && source.id===target.source && key(list(app,"AXWindows")[0])===target.window && normal[0].active)
        source.app.activateWithOptions(0);
    } catch {}
  }
  if(q.op==="window"){
    // Use only Chrome's regular File > New Window menu. Never change profiles.
    const source=hostWindow(true);
    const bar=ax(app,"AXMenuBar"), choices=[];
    if(!bar)stop("WINDOW");
    for(const file of list(bar,"AXChildren")){
      if(!/^(File|文件|檔案)$/.test(label(file)))continue;
      for(const menu of list(file,"AXChildren"))for(const item of list(menu,"AXChildren")){
        if(/^(New Window|打开新的窗口|新建窗口|新窗口|新增視窗)$/.test(label(item)))choices.push(item);
      }
    }
    const target=unique(choices,"WINDOW");
    if(!val(target,"AXEnabled") || $.AXUIElementPerformAction(target,$("AXPress"))!==0)stop("WINDOW");
    for(let i=0;i<20;i++){
      delay(.15);
      const current=list(app,"AXWindows");
      const added=current.filter(w=>!windows.some(old=>key(old)===key(w)));
      const sub=added.length===1 ? val(added[0],"AXSubrole") : null;
      const title=added.length===1 ? (val(added[0],"AXTitle")||"") : "";
      const incognito=/[（(](?:Incognito|无痕模式?|無痕模式?)[)）]|^(?:New Incognito Tab|无痕式新标签页|無痕式新分頁)\b/i.test(title);
      const isNewTab=/^(?:New Tab|新标签页|新分頁)\s*[-–]\s*Google Chrome(?:\s*[-–]\s*.+)?$/.test(title);
      const isOtherNewTab=i>=6 && /\S\s*[-–]\s*Google Chrome(?:\s*[-–]\s*.+)?$/.test(title);
      if(added.length===1 && key(current[0])===key(added[0]) && (!sub || sub==="AXStandardWindow") &&
        !incognito && (isNewTab || isOtherNewTab)){
        const target={pid:pid,window:key(added[0]),source:source && source.id};
        return {target:target};
      }
    }
    stop("WINDOW");
  }
  if(!windows.length && q.op==="find")return {missing:true};
  if(!windows.length && q.op==="accounts")return {refs:[]};
  if(!windows.length && q.op==="follow" && q.target)stop("WINDOW");
  // A changed tab or a different Chrome process is not a closed window.
  // Report only a definite loss of the original window while tracking a job.
  if(q.op==="wait" && q.ref && q.ref.pid===pid && !windows.some(w=>key(w)===q.ref.window)){
    const confirmed=ax(app,"AXWindows");
    if(!confirmed)stop("PAGE");
    for(let i=0;i<confirmed.count;i++)if(key(confirmed.objectAtIndex(i))===q.ref.window)stop("PAGE");
    stop("CLOSED");
  }
  if(!windows.length)stop("CONNECT");
  const ref=q.ref;
  if(ref && ref.pid!==pid)stop("CHANGED");
  if(q.target && q.target.pid!==pid)stop("WINDOW");
  if(q.op==="background"){
    restoreHost(q.target);
    return {done:true};
  }
  // A deliberate selection always means Chrome's front project. Only find
  // may look for a specific, previously chosen project behind that window.
  function isFlowWindow(w){return /^Google Flow\s*[-–·]/.test(val(w,"AXTitle")||"");}
  // Only inspect the top-level document in the selected window. Never enter a
  // toolbar, other tab, sign-in form, cross-origin frame or non-project page.
  function topDocument(w) {
    let docs=[], count=0;
    function visit(e,depth) {
      if(depth>24 || ++count>400)stop("PAGE");
      const role=val(e,"AXRole");
      if(role==="AXWebArea"){docs.push(e);return;}
      if(["AXToolbar","AXTabGroup","AXMenuBar","AXTextField","AXButton","AXStaticText","AXRadioButton","AXMenu"].includes(role))return;
      for(const c of list(e,"AXChildren"))visit(c,depth+1);
    }
    visit(w,0);
    if(!docs.length && q.op==="wait")stop("PAGE");
    return unique(docs,ref?"CHANGED":"CONNECT");
  }
  const project=/^https:\/\/flow\.google\.com\/(?:u\/(?:0|[1-9]\d?)\/)?project\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/?$/;
  const home=/^https:\/\/flow\.google\.com\/(?:u\/(?:0|[1-9]\d?)\/)?(?:\?[^#]*)?$/;
  const canonical=url=>url.replace(/\/$/,"");
  if(q.op==="accounts"){
    // Only selected project pages in normal Flow windows. Never enumerate
    // browser profiles, background tabs, login pages or Chrome's account UI.
    const refs=[];
    let incomplete=false;
    for(const w of windows.filter(isFlowWindow)){
      try {
        const doc=topDocument(w), url=href(doc);
        if(!project.test(url))continue;
        if(val(w,"AXMinimized") || refs.length>=10){incomplete=true;continue;}
        refs.push({url:url,doc:key(doc),window:key(w),pid:pid});
      } catch {incomplete=true;}
    }
    return {refs:refs,incomplete:incomplete};
  }
  if(q.op==="useWindow"){
    const front=windows[0];
    if(!isFlowWindow(front) || val(front,"AXMinimized"))stop("HOME");
    const location=href(topDocument(front));
    if(!home.test(location) && !project.test(location))stop("HOME");
    const source=hostWindow(true);
    return {target:{pid:pid,window:key(front),source:source && source.id}};
  }
  let win;
  if(q.op==="find"){
    if(!project.test(q.url))stop("CHANGED");
    const matching=windows.filter(isFlowWindow).filter(w=>{
      try{return canonical(href(topDocument(w)))===canonical(q.url);}catch{return false;}
    });
    if(!matching.length)return {missing:true};
    win=unique(matching,"MULTIPLE");
  }else if(q.target){
    win=unique(windows.filter(w=>key(w)===q.target.window),"WINDOW");
    if(q.op==="show"){
      // Check the top-level origin only. Do not inspect sign-in fields or
      // follow a different tab if the user has moved on to another site.
      const location=ax(topDocument(win),"AXURL");
      if(!location || ObjC.unwrap(location.scheme)!=="https" ||
         !["flow.google.com","accounts.google.com","labs.google"].includes(ObjC.unwrap(location.host)) ||
         val(win,"AXMinimized"))return {shown:false};
      if(key(windows[0])!==q.target.window && $.AXUIElementPerformAction(win,$("AXRaise"))!==0)return {shown:false};
      const front=list(app,"AXWindows")[0];
      return {shown:Boolean(front && key(front)===q.target.window && normal[0].activateWithOptions(0))};
    }
    if(q.op==="follow" && !isFlowWindow(win))return {waiting:true};
  }else if(q.op==="connect"){
    win=windows[0];
    if(!isFlowWindow(win) || val(win,"AXMinimized"))stop("CONNECT");
  }else{
    if(!ref)stop("CONNECT");
    win=unique(windows.filter(w=>key(w)===ref.window),"CHANGED");
  }
  function page() {
    const doc=topDocument(win);
    const url=href(doc);
    if((q.op==="follow" || q.op==="new") && home.test(url))return doc;
    if(!project.test(url))stop(ref?"CHANGED":"CONNECT");
    if(q.url && canonical(url)!==canonical(q.url))stop("CHANGED");
    if(ref && (url!==ref.url || key(doc)!==ref.doc))stop("CHANGED");
    return doc;
  }
  const doc=page(), url=href(doc), binding={window:key(win),pid:pid,doc:key(doc),url:url};
  function guard(){
    const current=page();
    if(key(current)!==binding.doc || href(current)!==url || href(doc)!==url)stop("CHANGED");
  }
  function press(node,act){
    guard();
    if(!node||val(node,"AXEnabled")!==true||$.AXUIElementPerformAction(node,$(act||"AXPress"))!==0)stop("CONTROL");
  }
  if(q.op==="new" || (q.op==="follow" && home.test(url))){
    if(!q.target || !home.test(url))stop("CHANGED");
    if(q.url || q.created)return {waiting:true};
    function scanHome(){
      guard();
      const buttons=[], tabs=[];
      let count=0, blocked=false, welcome=false;
      function check(e,d){
        if(d>40 || ++count>1800)stop("PAGE");
        const role=val(e,"AXRole");
        if(!role || ["AXWebArea","AXTextField","AXTextArea","AXStaticText","AXImage","AXLink"].includes(role))return;
        if(role==="AXButton"){
          if(/^(Get started|开始使用|開始使用)$/i.test(label(e)))welcome=true;
          if(/^(New project|新建项目|创建项目|新项目)$/i.test(label(e)) && val(e,"AXEnabled")===true)buttons.push(e);
          return;
        }
        if(role==="AXRadioButton" && /^(Projects|项目|專案)$/.test(label(e)))tabs.push(e);
        if(role==="AXDialog" || role==="AXSheet" || role==="AXMenu" || val(e,"AXModal")===true)blocked=true;
        for(const c of list(e,"AXChildren"))check(c,d+1);
      }
      for(const c of list(doc,"AXChildren"))check(c,0);
      return {buttons:buttons,tabs:tabs,blocked:blocked,welcome:welcome};
    }
    let state=scanHome();
    if(state.welcome)return {waiting:true,welcome:true};
    const unselectedProjects=state.tabs.length===1 && val(state.tabs[0],"AXEnabled")===true && val(state.tabs[0],"AXValue")===0;
    const ready=!state.blocked && state.tabs.length>0 && (state.buttons.length===1 || (state.buttons.length===0 && unselectedProjects));
    if(!ready)return {waiting:true};
    const homeDoc=key(doc)+"/"+url.split("?")[0];
    if(q.op==="follow")return {homeDoc:homeDoc};
    if(q.homeDoc!==homeDoc)stop("CHANGED");
    if(state.buttons.length===0 && unselectedProjects){
      press(state.tabs[0]);
      for(let i=0;i<16;i++){
        delay(.15);
        state=scanHome();
        if(state.welcome || state.blocked)stop("CHANGED");
        if(state.buttons.length===1)break;
      }
    }
    if(state.buttons.length!==1)stop("CONTROL");
    press(state.buttons[0]);
    return {created:true};
  }
  function snapshot(){
    guard();
    const nodes=[],items=[],radio=[],text=[],pending=[],panels=[];
    let count=0;
    function visit(e,d,tile){
      if(++count>1800||d>54)stop("PAGE");
      const role=val(e,"AXRole");
      if(!role||role==="AXWebArea"||role==="AXTextField")return;
      if(role==="AXStaticText"){
        const value=clean(val(e,"AXValue"));
        text.push(value);
        if(/^(?:Queued|In queue|排队中|正在排队|已排队)$/i.test(value)){
          const waiting=tile || {};
          waiting.queued=true;
          if(!pending.includes(waiting))pending.push(waiting);
        }
        if(tile && /^(?:100|[1-9]?\d)%$/.test(value)){
          tile.percent=parseInt(value,10);
          if(!pending.includes(tile))pending.push(tile);
        }
        if(tile && q.op==="wait" && value===q.prompt)tile.ours=true;
        return;
      }
      const name=label(e);
      const node={role:role,name:name,e:e,level:role==="AXHeading"?val(e,"AXValue"):undefined};
      if(role==="AXGroup" && /^(Account settings|账号设置|帳戶設定|帳號設定)$/i.test(name)){
        panels.push(e);
        return;
      }
      const movie=role==="AXGroup" && /^(Generated video|生成的视频)$/.test(name);
      if(movie && tile && !items.some(i=>key(i.element)===key(tile.e)))items.push({title:tile.name,mode:"video",element:tile.e});
      if(role==="AXGroup" && name && !movie)tile=node;
      if(role==="AXImage" && tile) {
        const mode=/^(Generated video thumbnail|生成的视频缩略图)$/.test(name)?"video":
          /^(Tile displaying a user's image|显示用户图片的图块)$/.test(name)?"image":null;
        if(mode && !items.some(i=>key(i.element)===key(tile.e)))items.push({title:tile.name,mode:mode,element:tile.e});
      }
      if(role==="AXRadioButton" && val(e,"AXValue")===1)radio.push(name);
      if(role!=="AXGroup")nodes.push(node);
      if(["AXTextArea","AXImage","AXButton","AXPopUpButton","AXRadioButton","AXCheckBox","AXMenuItem"].includes(role))return;
      for(const child of list(e,"AXChildren"))visit(child,d+1,tile);
    }
    for(const child of list(doc,"AXChildren"))visit(child,0,null);
    const find=(role,re)=>nodes.filter(n=>n.role===role && re.test(n.name));
    const get=(role,re)=>unique(find(role,re),"CONTROL").e;
    if(q.op==="follow" && find("AXButton",/^(Get started|开始使用|開始使用)$/i).length &&
       !find("AXButton",/^(Start generation|开始生成)$/i).length)return {welcome:true};
    const headings=find("AXHeading",/^.{1,160}$/);
    const primary=headings.filter(n=>n.level===1);
    const title=unique(primary.length?primary:headings,"PAGE").name;
    if(ref && (q.op!=="account" || ref.title!==undefined) && title!==ref.title)stop("CHANGED");
    return {get:get,find:find,title:title,items:items,radio:radio,text:text,pending:pending,panels:panels};
  }
  const trigger=/^(Settings trigger|生成设置|设置触发器)$/i;
  const start=/^(Start generation|开始生成)$/i;
  const prompt=/^(What do you want to create\?|[你您](?:想|希望)创作什么[？?])$/i;
  const mode=q.mode==="video"?/^(Video|视频)$/i:/^(Image|图片|图像)$/i;
  const one=/^[×x]\s*1$/i;
  const selected=(s,re)=>s.radio.filter(x=>re.test(x)).length===1;
  function editor(s,empty) {
    const input=s.get("AXTextArea",prompt), submit=s.get("AXButton",start);
    s.get("AXButton",trigger);
    if(empty && (val(submit,"AXEnabled")!==false || clean(val(input,"AXValue")) ||
       val(s.get("AXCheckBox",/^Flow (?:Agent|智能体)$/i),"AXValue")!==0))stop("DRAFT");
    return {input:input,submit:submit};
  }
  function media(s) {return s.items.map(i=>({title:i.title,mode:i.mode}));}
  // Read only the site's Account settings group, not arbitrary text on
  // the canvas. In particular a generation price is never a balance.
  function accountPanel(group){
    const emails=[],amounts=[],close=[],switches=[];
    let count=0;
    function read(e,d){
      if(++count>140 || d>6)stop("ACCOUNT");
      const role=val(e,"AXRole");
      if(role==="AXGroup"){
        for(const child of list(e,"AXChildren"))read(child,d+1);
      }else if(role==="AXStaticText" && d===1){
        const email=clean(val(e,"AXValue"));
        if(/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(email) && email.length<=254)emails.push(email);
      }else if(role==="AXButton" && /^(Close account panel|关闭账号面板|關閉帳號面板|關閉帳戶面板)$/i.test(label(e)))close.push(e);
      else if(role==="AXLink"){
        const name=label(e);
        if(d===1 && /^(Switch account|切换账号|切換帳戶|切換帳號)$/i.test(name))switches.push(e);
        const match=/^(\d{1,3}(?:,\d{3})+|\d+)\s*(?:个\s*|個\s*)?Google Flow\s*(?:credits?|点数|點數|积分|積分)$/i.exec(name);
        if(match)amounts.push(Number(match[1].replace(/,/g,"")));
      }
    }
    read(group,0);
    const account={};
    if(emails.length===1 && switches.length===1 && close.length===1)account.email=emails[0];
    if(amounts.length===1 && Number.isSafeInteger(amounts[0]))account.credits=amounts[0];
    return {account:account,close:close.length===1?close[0]:null};
  }
  function verifyAccount(before){
    if(val(win,"AXMinimized") || before.panels.length || before.find("AXMenuItem",/.*/).length ||
       before.find("AXRadioButton",one).length)stop("MENU");
    const button=unique(before.find("AXButton",/^(Account details|账号详情|帳號詳細資料|帳戶詳細資料)$/i),"ACCOUNT");
    press(button.e);
    let panel,account;
    for(let attempt=0;attempt<9;attempt++){
      delay(attempt===0 ? .28 : .16);
      const current=snapshot();
      if(!current.panels.length)continue;
      panel=accountPanel(unique(current.panels,"ACCOUNT"));
      account=panel.account;
      if(account.email && (account.credits!==undefined || attempt>=5))break;
    }
    if(!panel || !panel.close)stop("ACCOUNT");
    press(panel.close);
    const after=waitForControl(s=>!s.panels.length,.16);
    if(after.panels.length || !account.email || after.title!==before.title ||
       (q.expectedEmail && account.email.toLowerCase()!==q.expectedEmail.toLowerCase()))stop("ACCOUNT");
    guard();
    return {account:account,snapshot:after};
  }
  if(q.op==="account"){
    if(!ref || val(win,"AXMinimized"))stop("ACCOUNT");
    const prior=windows[0];
    // Occluded windows can expose stale controls. Restore their stacking
    // order after this read and leave the user's foreground app alone.
    const raise=key(prior)!==key(win);
    if(raise && normal[0].active)stop("ACCOUNT");
    try {
      if(raise){
        const priorApp=$.NSWorkspace.sharedWorkspace.frontmostApplication;
        if($.AXUIElementPerformAction(win,$("AXRaise"))!==0)stop("ACCOUNT");
        if(normal[0].active && priorApp && key(list(app,"AXWindows")[0])===key(win))priorApp.activateWithOptions(0);
        delay(.55);
      }
      const before=snapshot();
      editor(before,false);
      const result=verifyAccount(before);
      return {account:result.account,ref:Object.assign(binding,{title:before.title}),
        items:media(result.snapshot),pending:result.snapshot.pending.length};
    } finally {
      if(raise && !normal[0].active && key(list(app,"AXWindows")[0])===key(win)){
        const previous=$.NSWorkspace.sharedWorkspace.frontmostApplication;
        $.AXUIElementPerformAction(prior,$("AXRaise"));
        if(normal[0].active && previous && key(list(app,"AXWindows")[0])===key(prior))previous.activateWithOptions(0);
      }
    }
  }
  let first=snapshot();
  if(first.welcome)return {waiting:true,welcome:true};
  editor(first,false);
  if(q.op==="connect"){
    guard();
    const front=list(app,"AXWindows")[0];
    if(!front || key(front)!==binding.window || val(win,"AXMinimized"))stop("CONNECT");
  }
  // Only return to the same initiating host window. A switch to another
  // browser window or app during sign-in is always respected.
  if(q.op==="follow")restoreHost(q.target);
  if(["connect","find","follow"].includes(q.op))return {ref:Object.assign(binding,{title:first.title}),items:media(first),pending:first.pending.length};
  if(!ref)stop("CHANGED");
  if(q.op==="status")return {items:media(first),pending:first.pending.length};
  if(q.op==="wait"){
    const mine=first.pending.filter(i=>i.ours);
    if(first.pending.length>1 || mine.length>1)stop("ITEM");
    const progress=mine.length ? mine[0] : q.onlyPending && first.pending.length===1 ? first.pending[0] : null;
    // A background Chrome window can expose the tile, but ignore menu
    // presses until it is visible. Do not steal focus or spend an import
    // attempt while a different Chrome window is in use.
    const deferred=q.onlyPending && (val(win,"AXMinimized") ||
      key(windows[0])!==key(win) && normal[0].active);
    return {items:media(first),pending:first.pending.length,queued:first.pending.some(t=>t.queued),percent:progress?progress.percent:null,deferred:!!deferred};
  }
  function raiseProject(){
    guard();
    if(normal[0].active || (q.op!=="download" && !hostWindow(true)))return {raised:false,deferred:true};
    // A selected original can finish while the user is in another app.
    // Reorder only within inactive Chrome and preserve whichever app was in front.
    const previous=$.NSWorkspace.sharedWorkspace.frontmostApplication;
    const raised=$.AXUIElementPerformAction(win,$("AXRaise"))===0;
    if(raised && normal[0].active && previous && key(list(app,"AXWindows")[0])===ref.window)previous.activateWithOptions(0);
    return {raised:raised};
  }
  if(q.op==="wakeQueue"){
    // An occluded Chrome window may keep showing "Queued" for a finished
    // job. Raise only the matching project within inactive Chrome. Keep
    // Antigravity in front and never reload, change tabs or replay a click.
    if(val(win,"AXMinimized") ||
       !(first.pending.length===1 && first.pending[0].queued || q.stalled && !first.pending.length) ||
       first.find("AXMenuItem",/.*/).length || first.find("AXRadioButton",one).length ||
       JSON.stringify(media(first))!==JSON.stringify(q.before))return {raised:false};
    try {editor(first,true);}catch{return {raised:false};}
    return raiseProject();
  }
  // A covered, inactive project can expose an old settings tree even after
  // a successful press. Before interacting, let Chrome refresh this project
  // behind the host. Re-read the controls and baseline before any action.
  if(["quote","submit","download"].includes(q.op) && !first.pending.length &&
      !val(win,"AXMinimized") && !first.find("AXMenuItem",/.*/).length && !first.find("AXRadioButton",one).length){
    if(q.op!=="download")editor(first,true);
    if(raiseProject().raised){
      delay(.65);
      const updated=snapshot();
      if(updated.pending.length || JSON.stringify(media(first))!==JSON.stringify(media(updated)))stop("CHANGED");
      first=updated;
    }
  }
  function waitForControl(ready,initial){
    delay(initial);
    let view=snapshot();
    // Read-only checks. A delayed menu must never cause another click.
    for(let i=0;i<5 && !ready(view);i++){delay(.18);view=snapshot();}
    return view;
  }
  if(q.op==="download"){
    if(val(win,"AXMinimized") || key(list(app,"AXWindows")[0])!==ref.window)stop("PENDING");
    if(q.expectedItems && (first.pending.length || JSON.stringify(media(first))!==JSON.stringify(q.expectedItems)))stop("ITEM");
    const target=s=>unique(s.items.filter(i=>i.mode===q.mode && i.title===q.title),"ITEM");
    if(first.find("AXMenuItem",/.*/).length || first.find("AXRadioButton",one).length)stop("MENU");
    const tile=target(first);
    press(tile.element,"AXShowMenu");
    const menu=waitForControl(s=>s.find("AXMenuItem",/^(Download|下载)$/i).length,.35);
    if(q.expectedItems && (menu.pending.length || JSON.stringify(media(menu))!==JSON.stringify(q.expectedItems)))stop("ITEM");
    if(key(target(menu).element)!==key(tile.element))stop("ITEM");
    press(menu.get("AXMenuItem",/^(Download|下载)$/i));
    const exact=/^(?:(?:\d{3,4}p|[1248]K)\s*)?(?:Original size|原始尺寸|原始大小|原始分辨率)(?:\s*[（(](?:\d{3,4}p|[1248]K)[)）])?$/i;
    const submenu=waitForControl(s=>s.find("AXMenuItem",exact).length,.42);
    if(q.expectedItems && (submenu.pending.length || JSON.stringify(media(submenu))!==JSON.stringify(q.expectedItems)))stop("ITEM");
    if(key(target(submenu).element)!==key(tile.element))stop("ITEM");
    const original=unique(submenu.find("AXMenuItem",exact),"ORIGINAL");
    press(original.e);
    return {downloaded:true};
  }
  if(q.op!=="quote" && q.op!=="submit")stop("CONTROL");
  let verified;
  if(q.expectedEmail){
    verified=verifyAccount(first);
    first=verified.snapshot;
  }
  if(first.pending.length)stop("BUSY");
  editor(first,true);
  if(first.find("AXMenuItem",/.*/).length || first.find("AXRadioButton",one).length)stop("MENU");
  const model=q.mode==="video" ? "Omni 1.2 Flash":"Nano Banana 3";
  function price(s) {
    if(!selected(s,mode)||!selected(s,one)||s.find("AXMenuItem",/.*/).length)stop("COST");
    const link=unique(s.find("AXLink",/^\d+(?:,\d{3})*\s*(?:(?:个|個)\s*)?(?:AI\s*)?(credits?|积分|積分|点数|點數)$/i),"COST");
    const credits=Number(link.name.replace(/[^\d]/g,""));
    const settings=s.radio.filter(v=>!one.test(v)&&!mode.test(v));
    const aspect=s.find("AXPopUpButton",/^(Aspect ratio|宽高比|画幅)[：:]/i);
    if(aspect.length)settings.push(unique(aspect).name.split(/[：:]\s*/).slice(1).join(":"));
    if(!settings.some(v=>/^\d+:\d+$/.test(v)))stop("COST");
    if(q.mode==="video"){
      const length=unique(s.text.filter(t=>/^\d+\s*(?:Sec|秒)$/i.test(t)),"COST");
      if(!settings.some(v=>/^\d{3,4}p\b/i.test(v)))stop("COST");
      settings.push(length);
    }
    const details=[model].concat(settings.map(x=>x.replace(/^(\d{3,4}p)\s+.*$/,"$1"))).join(" · ");
    return {credits:credits,details:details,settings:settings};
  }
  let quote;
  press(first.get("AXButton",trigger));
  try {
    let s=waitForControl(v=>v.find("AXRadioButton",mode).length,.42);
    if(!selected(s,mode)){
      if(q.op==="submit")stop("CHANGED");
      press(s.get("AXRadioButton",mode));s=waitForControl(v=>selected(v,mode),.6);
    }
    if(!selected(s,mode))stop("COST");
    // Chrome exposes the picker with a generic title. Pick the advertised
    // family explicitly, including during the final pre-submit check.
    press(s.get("AXPopUpButton",/^(Select model family|选择模型系列|选择模型)$/i));
    const models=v=>v.find("AXMenuItem",/./).filter(x=>x.name.replace(/^🍌\s*/,"")===model);
    const family=unique(models(waitForControl(v=>models(v).length,.4)),"MODEL");
    press(family.e);s=waitForControl(v=>!v.find("AXMenuItem",/.*/).length && selected(v,mode),.6);
    if(!selected(s,one)){
      if(q.op==="submit")stop("CHANGED");
      press(s.get("AXRadioButton",one));s=waitForControl(v=>selected(v,one),.5);
    }
    quote=price(s);
    delay(.46);
    if(JSON.stringify(price(snapshot()))!==JSON.stringify(quote))stop("COST");
  } finally {
    const current=snapshot();
    if(current.find("AXRadioButton",one).length)press(current.get("AXButton",trigger));
  }
  if(q.op==="quote")return verified?Object.assign({account:verified.account},quote):quote;
  if(!q.prompt||!q.expected||JSON.stringify(quote)!==JSON.stringify(q.expected)||
     !(q.expires>Date.now()))stop("CHANGED");
  delay(.3);
  const before=snapshot(), input=editor(before,true).input;
  if(before.pending.length || before.find("AXMenuItem",/.*/).length || before.find("AXRadioButton",one).length)stop("MENU");
  if(!Array.isArray(q.before) || JSON.stringify(media(before))!==JSON.stringify(q.before))stop("CHANGED");
  guard();
  if($.AXUIElementSetAttributeValue(input,$("AXValue"),$(q.prompt))!==0)stop("INPUT");
  delay(.55);
  const after=snapshot(), ready=editor(after,false);
  if(key(ready.input)!==key(input)||clean(val(ready.input,"AXValue"))!==q.prompt||
     val(after.get("AXCheckBox",/^Flow (?:Agent|智能体)$/i),"AXValue")!==0||
     val(ready.submit,"AXEnabled")!==true || JSON.stringify(media(before))!==JSON.stringify(media(after))||
     !(q.expires>Date.now()))stop("INPUT");
  guard();
  if(val(ready.submit,"AXEnabled")!==true || !(q.expires>Date.now()))stop("INPUT");
  // After this point a missing acknowledgement is never a safe retry.
  try {
    if($.AXUIElementPerformAction(ready.submit,$("AXPress"))!==0)stop("UNCERTAIN");
    return {submitted:true,items:media(after)};
  }catch{stop("UNCERTAIN");}
}
`;
