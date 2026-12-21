import {t} from "./i18n";

export type Setup = {
  platform:"win32"|"darwin"|"linux"; access:"ready"|"chrome"|"permission"|"unavailable";
  folder:boolean; ffmpeg:boolean; video:boolean;
};
type Escape = (value:string)=>string;
export type Task = {
  projectId?:string; title?:string; mode:"image"|"video"|"music"; state:string; stage?:string;
  time:number; until?:number; percent?:number;
};
export type TaskList = {pending:Task[]; recent:Task[]; incomplete:boolean};

export function setupStatus(info?:Setup, warningsOnly=false){
  if (!info) return "";
  const win=info.platform==="win32";
  const linux=info.platform==="linux";
  const issues=[];
  if(info.access==="chrome") issues.push(win
    ? t("请打开 Microsoft Edge 或 Google Chrome。","Open Microsoft Edge or Google Chrome.")
    : linux
      ? t("请安装或打开 Google Chrome、Chromium 或 Microsoft Edge。","Install or open Google Chrome, Chromium or Microsoft Edge.")
      : t("检查 Google Flow 面板中的浏览器和所需组件。","Check your browser and its requirements in the Google Flow panel."));
  if(info.access==="permission") issues.push(win
    ? t("请用普通权限打开 Chrome 或 Edge 和 Antigravity。","Open Chrome or Edge and Antigravity without administrator privileges.")
    : linux
      ? t("请确认系统已启用 AT-SPI2 并安装 Python GObject 绑定（Arch: python-gobject 与 at-spi2-core；Ubuntu: python3-gi 与 gir1.2-atspi-2.0）。","Enable AT-SPI2 accessibility and install Python GObject bindings (Arch: python-gobject and at-spi2-core; Ubuntu: python3-gi and gir1.2-atspi-2.0).")
      : t("请在系统设置的「隐私与安全性 → 辅助功能」中允许 Antigravity。","Allow Antigravity in System Settings → Privacy & Security → Accessibility."));
  if(info.access==="unavailable") issues.push(t("未能检测浏览器，请重新检查本机组件。","Could not check the browser. Recheck the desktop components."));
  if(!info.folder) issues.push(t("在 Google Flow 面板中重新选择浏览器下载目录。","Choose your browser download folder in the Google Flow panel."));
  if(!info.video) issues.push(t("视频导入不可用。请检查媒体组件或安装 FFmpeg 和 FFprobe。","Video import unavailable. Check media components or install FFmpeg and FFprobe."));
  if(!issues.length && warningsOnly) return "";
  const checks=[
    [t("浏览器与权限","Browser & access"), info.access==="ready"],
    [t("下载目录","Downloads"),info.folder],
    [t("视频导入","Video import"),info.video]
  ];
  return '<div class="cf-flow-checks"><div>'+checks.map(([name,ok])=>
    '<span class="'+(ok?"":"cf-task-notice")+'">'+(ok?"✓ ":"! ")+name+'</span>').join("")+'</div>'+
    issues.map(s=>'<p>'+s+'</p>').join("")+
    (!info.ffmpeg && info.video && !warningsOnly ? '<p>'+t("视频导入可用。完整时间线导出还需 FFmpeg 和 FFprobe。","Video import is ready. Full timeline export also needs FFmpeg and FFprobe.")+'</p>':"")+'</div>';
}

function status(row:Task){
  const labels:Record<string,string>={
    saved:t("已导入","Imported"),downloads:t("下载未完成，请核对保存目录","Download incomplete. Check your folder."),
    siteError:t("官网报错，请核对原项目，勿重复提交","Flow showed an error. Check the original project before resubmitting."),
    siteNotice:t("官网提示出错，仍在查收，请勿重试","Flow showed an error. Still checking. Please don’t retry."),
    importing:t("正在取回原件，请等待导入完成","Retrieving the original. Waiting for import to finish."),
    account:t("请核对原账号和项目窗口","Check the original account and project window."),
    match:t("未能唯一匹配，请核对原件","No unique match. Review the original."),
    verification:t("未能确认提交，请先核对官网","Submission unverified. Check Flow first."),
    interrupted:t("检查中断，请核对原项目","Check interrupted. Review the original project."),
    stopped:t("已停止本机跟踪","Local tracking stopped"),
    attempted:t("已尝试下载，请核对原件","Download attempted. Check the original."),
    manual:t("自动检查已结束，仍可查找","Automatic checks ended. Review available."),
    uncertain:t("提交状态不明，请勿重发","Submission unconfirmed. Do not resubmit."),
    paused:t("等待核对","Needs review"),
    monitoring:t("后台检查中","Checking in background"),
    ready:t("正在取回","Importing"),queued:t("官网排队中","Queued in Flow"),
    waiting:t("等待作品","Waiting for result"),rendering:t("正在生成","Generating"),
  };
  return (labels[row.stage || row.state] || labels.paused) +
    (row.percent!=null ? " · "+row.percent+"%" : "");
}

export function taskModal(data:TaskList|undefined,failed:boolean,esc:Escape,close:string){
  const heading=t("Flow 任务中心","Flow tasks");
  function rows(entries:Task[],pending:boolean){
    return entries.map((row,index)=>{
      const mode=row.mode==="image"?t("图片","Image"):row.mode==="video"?t("视频","Video"):t("音乐","Music");
      const action=pending?(row.mode==="music"?t("前往音乐","Open music"):row.state==="monitoring"?t("接管检查","Take over"):t("核对作品","Review")):t("打开工程","Open project");
      const date=(time:number)=>esc(new Date(time).toLocaleString(undefined,{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"}));
      return '<li><div><b>'+mode+' · '+esc(row.title||t("未找到原工程","Original project unavailable"))+'</b>'+
        '<span class="'+(pending || row.state==="saved"?"":"cf-task-notice")+'">'+esc(status(row))+'</span>'+
        '<small>'+date(row.time)+(row.until?t(" · 可查找到 "," · Review until ")+date(row.until):"")+'</small></div>'+
        (row.projectId && row.state!=="importing"?'<button type="button" class="cf-chip" data-task-row="'+(pending?"p":"r")+index+'">'+action+'</button>':"")+'</li>';
    }).join("");
  }
  return '<div role="dialog" aria-modal="true" aria-labelledby="cf-tasks-title" class="cf-modal cf-tasks">'+
    '<div class="cf-modal-head"><h3 class="cf-modal-title" id="cf-tasks-title">'+heading+'</h3>'+
    '<button type="button" class="cf-chip" id="btn-tasks-refresh">'+t("刷新","Refresh")+'</button>'+
    '<button type="button" class="cf-icon-btn" id="btn-close-modal" aria-label="'+t("关闭","Close")+'">'+close+'</button></div>'+
    (!data?'<p role="status">'+(failed?t("无法读取记录，请刷新。","Could not load tasks. Refresh to retry."):t("正在读取本机记录…","Reading local records…"))+'</p>':
    '<p>'+t("这里只查看本机记录。接管检查会暂停后台跟踪，不会重新提交。","This list uses local records. Taking over pauses background checks without resubmitting.")+'</p>'+
    (data.incomplete?'<p class="cf-task-notice">'+t("部分记录无法读取，请先核对官网，避免重复生成。","Some records are unavailable. Check Flow before creating again.")+'</p>':"")+
    '<h4>'+t("待取回","Pending")+' · '+data.pending.length+'</h4>'+
    (data.pending.length?'<ul>'+rows(data.pending,true)+'</ul>':'<p>'+t("没有待取回的作品。","No pending imports.")+'</p>')+
    '<h4>'+t("最近记录","Recent activity")+'</h4>'+
    (data.recent.length?'<ul>'+rows(data.recent,false)+'</ul>':'<p>'+t("后续的取回结果会显示在这里。","Future import results will appear here.")+'</p>'))+'</div>';
}
