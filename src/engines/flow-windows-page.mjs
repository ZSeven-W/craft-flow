// Normalize Chrome's UI Automation tree only inside a verified Flow document.
// Localized labels have to identify a unique control. Unrecognized controls,
// unloaded values or conflicting signals never select an arbitrary fallback.
export const labels={
  trigger:/^(Settings trigger|生成设置|设置触发器)$/i,
  start:/^(Start generation|开始生成)$/i,
  prompt:/^(What do you want to create\?|[你您](?:想|希望)创作什么[？?])$/i,
  agent:/^Flow (?:Agent|智能体)$/i,
  one:/^[×x]\s*1$/i,
  details:/^(Account details|账号详情|帳號詳細資料|帳戶詳細資料)$/i,
  account:/^(Account settings|账号设置|帳戶設定|帳號設定)$/i,
  close:/^(Close account panel|关闭账号面板|關閉帳號面板|關閉帳戶面板)$/i,
  switch:/^(Switch account|切换账号|切換帳號|切換帳戶)$/i,
  family:/^(Select model family|选择模型系列|选择模型)$/i,
  download:/^(Download|下载)$/i,
  original:/^(?:(?:\d{3,4}p|[1248]K)\s*)?(?:Original size|原始尺寸|原始大小|原始分辨率)(?:\s*[（(](?:\d{3,4}p|[1248]K)[)）])?$/i,
  newProject:/^(New project|新建项目|创建项目|新项目)$/i,
  welcome:/^(Get started|开始使用|開始使用)$/i,
};
export const clean=value=>String(value??"").replace(/[\u200b\ufeff]/g,"").trim();
export function unique(list,fail,code="CONTROL"){
  if(list.length!==1)fail(code);
  return list[0];
}
const ariaRoles=new Map(Object.entries({
  heading:"Heading",button:"Button",link:"Hyperlink",menuitem:"MenuItem",menuitemradio:"MenuItem",
  menuitemcheckbox:"MenuItem",textbox:"Edit",checkbox:"CheckBox",radio:"RadioButton",img:"Image",
  group:"Group",dialog:"Dialog",alertdialog:"Dialog",menu:"Menu",combobox:"ComboBox",option:"ListItem"
}));
export function windowsPage(nodes,fail) {
  if(!Array.isArray(nodes) || !nodes.length || nodes.length>2400)fail("PAGE");
  const indexes=new Map(), all=[], items=[], pending=new Set(),panels=[],tiles=new Map();
  for(const raw of nodes){
    if(!raw || !raw.id || typeof raw.id!=="string" || indexes.has(raw.id) ||
       typeof raw.name!=="string" || typeof raw.role!=="string")fail("PAGE");
    const parent=raw.parent ? indexes.get(raw.parent) : null;
    if(raw.parent && !parent)fail("PAGE");
    const depth=parent?parent.depth+1:0;
    if(depth>64)fail("PAGE");
    const role=raw.heading ? "Heading" : ariaRoles.get(raw.aria?.toLowerCase()) || raw.role;
    const name=clean(raw.name);
    const node={...raw,name,role,depth};
    indexes.set(raw.id,node);
    if(parent?.hidden || ["Document","Password"].includes(role)){
      node.hidden=true;
      continue;
    }
    if(parent?.panel){
      node.panel=parent.panel;
      node.panel.members.push(node);
      continue;
    }
    if(["Group","Dialog","Pane","Custom"].includes(role) && labels.account.test(name)){
      node.panel={members:[]};
      panels.push(node.panel);
      continue;
    }
    all.push(node);
    const movie=/^(Generated video|生成的视频)$/.test(name);
    const container=["Group","Custom","ListItem","Pane"].includes(role);
    const tile=container && name && !movie ? node : parent?.tile;
    node.tile=tile;
    if(role==="Text"){
      if(/^(?:Queued|In queue|排队中|正在排队|已排队)$/i.test(name)){
        const item=tile||node;
        item.queued=true;
        pending.add(item);
      }
      if(tile && /^(?:100|[1-9]?\d)%$/.test(name)){
        tile.percent=parseInt(name,10);
        pending.add(tile);
      }
      if(tile)(tile.text??=[]).push(name);
    }
    let mode;
    if((container && movie) || (role==="Image" && /^(Generated video thumbnail|生成的视频缩略图)$/.test(name)))mode="video";
    if(role==="Image" && /^(Tile displaying a user's image|显示用户图片的图块)$/.test(name))mode="image";
    if(mode){
      if(!tile || (tiles.has(tile.id)&&tiles.get(tile.id)!==mode))fail("ITEM");
      if(!tiles.has(tile.id)){
        items.push({mode,title:tile.name,node:tile});
        tiles.set(tile.id,mode);
      }
    }
  }
  const find=(role,pattern=/.*/)=>all.filter(node=>(Array.isArray(role)?role.includes(node.role):node.role===role) && pattern.test(node.name));
  const get=(role,pattern,code)=>unique(find(role,pattern),fail,code);
  const media=items.map(({title,mode})=>({title,mode}));
  return {find,get,items,media,panels,pending:[...pending],welcome:find("Button",labels.welcome).length>0 && !find("Button",labels.start).length,
    menu:find(["Menu","MenuItem"]).length>0,settings:find("RadioButton",labels.one).length>0};
}

export function inspectAccount(panel,fail) {
  const find=(role,re)=>panel.members.filter(n=>n.role===role && re.test(n.name));
  const close=unique(find("Button",labels.close),fail,"ACCOUNT");
  const emails=find("Text",/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/);
  const amounts=find("Hyperlink",/^(\d{1,3}(?:,\d{3})+|\d+)\s*(?:个\s*|個\s*)?Google Flow\s*(?:credits?|点数|點數|积分|積分)$/i);
  const account={};
  if(emails.length===1 && find("Hyperlink",labels.switch).length===1)account.email=emails[0].name;
  if(amounts.length===1){
    const credits=Number(amounts[0].name.replace(/\D/g,""));
    if(Number.isSafeInteger(credits))account.credits=credits;
  }
  return {close,account};
}

export function priceFor(page,mode,model,fail) {
  const selected=page.find("RadioButton").filter(n=>n.selected===true);
  if(page.menu || selected.filter(n=>mode.test(n.name)).length!==1 ||
     selected.filter(n=>labels.one.test(n.name)).length!==1)fail("COST");
  const link=page.get("Hyperlink",/^\d+(?:,\d{3})*\s*(?:(?:个|個)\s*)?(?:AI\s*)?(credits?|积分|積分|点数|點數)$/i,"COST");
  const credits=Number(link.name.replace(/\D/g,""));
  const settings=selected.map(n=>n.name).filter(v=>!mode.test(v)&&!labels.one.test(v));
  const aspect=page.find(["Button","ComboBox"],/^(Aspect ratio|宽高比|画幅)[：:]/i);
  if(aspect.length)settings.push(unique(aspect,fail,"COST").name.split(/[：:]\s*/).slice(1).join(":"));
  if(!Number.isSafeInteger(credits) || !settings.some(v=>/^\d+:\d+$/.test(v)))fail("COST");
  if(model==="Omni 1.2 Flash"){
    if(!settings.some(v=>/^\d{3,4}p\b/i.test(v)))fail("COST");
    settings.push(page.get("Text",/^\d+\s*(?:Sec|秒)$/i,"COST").name);
  }
  const details=[model,...settings.map(x=>x.replace(/^(\d{3,4}p)\s+.*$/,"$1"))].join(" · ");
  return {credits,details,settings};
}
