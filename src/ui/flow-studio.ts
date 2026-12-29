import { flowModels } from "../engines/flow-controls.mjs";
import { t } from "./i18n";
import { googleIcon } from "./google-account";
import { flowBrowser } from "./flow-browser";
import { accountButton, accountHelp, accountMenu, currentAccount, readFlowAccounts, type FlowAccount, type FlowAccounts, type FlowChoice } from "./flow-accounts";

export type Mode = "image" | "video";
type LibraryItem = {index:number; title:string};
type FlowReview = {
  title:string; items:LibraryItem[]; taskId:string; pending:boolean; attempted:boolean; needsOpen?:boolean;
  blocked?:"duplicate" | "filename";
};
type FlowTracking = {
  tracking:true; canBackground?:boolean; linkId:string; mode:Mode; expires:number;
  stage:"waiting" | "queued" | "rendering" | "ready"; percent?:number; needsWindow?:boolean; siteNotice?:boolean;
};
type ActiveTrack = {
  result:FlowTracking; next:number; timer?:number; clock?:number; busyCount:number;
};
export type FlowHost = {
  setupWarning?: () => string;
  canAsk: () => boolean;
  ask: (message: string) => Promise<void>;
  call: (args: Record<string, unknown>) => Promise<any>;
  escape: (value: string) => string;
  project: () => string | undefined;
  visible: () => boolean;
  redraw: () => void;
  notify?: (message:string) => void;
  clearFlowPrompts: () => void;
  complete: (args: Record<string, unknown>) => Promise<void>;
};

export function flowStudioPanel(host: FlowHost) {
  let mode: Mode = "image";
  const drafts = { image: "", video: "" };
  const models:Partial<Record<Mode,string[]>> = {};
  const chosen:Partial<Record<Mode,string>> = {};
  function modelArgs() {
    return connection.direct && chosen[mode] ? {model:chosen[mode]} : {};
  }
  let draftOwner: string | undefined;
  let accounts: FlowAccounts | undefined;
  // Desktop adapters (macOS, Windows, Linux) share the original mac* protocol.
  // The host, not the browser rendering this view, selects the adapter for this session.
  let desktopKind: "mac" | "windows" | "linux" = "mac";
  let windows = false;
  let linux = false;
  type Downloads = {drive?:string; custom:boolean; name?:string; invalid?:boolean};
  let downloads:Downloads | undefined;
  type BrowserBackend = "chrome" | "edge" | "ego-lite";
  let connection: {
    connected:boolean; title?:string; linkId?:string; helper?:boolean; images?:number; videos?:number;
    account?:FlowAccount; accountRequired?:boolean; accountIssue?:string; multipleProjects?:boolean; desktop?:string; downloads?:Downloads;
    backend?:BrowserBackend; backends?:Partial<Record<BrowserBackend, string>>;
    originals?:boolean; firstVideo?:string; firstImage?:string; direct?:boolean; mac?:string;
    remembered?:boolean; notSaved?:boolean; paused?:{taskId:string;created:boolean;remembered?:boolean;missing?:boolean;switching?:boolean};
    recovery?:{mode:Mode; uncertain:boolean; otherProject:boolean; siteError?:boolean};
    canBackground?:boolean; canTrack?:boolean; expires?:number; reviewUntil?:number; attempted?:boolean;
    library?:Record<Mode,LibraryItem[]>;
  } = {connected:false};
  const selection = {image:"", video:""};
  function selectedItem() {
    const items = connection.library?.[mode];
    return items?.find(item=>item.title===selection[mode]) || items?.[0];
  }
  function clearAccountDrafts() {
    drafts.image = drafts.video = "";
    draftOwner = undefined;
    host.clearFlowPrompts();
  }
  function updateConnection(result: typeof connection, switching = false) {
    if (result.desktop) {
      desktopKind = result.desktop === "windows" ? "windows" : result.desktop === "linux" ? "linux" : "mac";
      windows = desktopKind === "windows";
      linux = desktopKind === "linux";
    }
    if (!windows && !linux && connection.backends) result = {backend:connection.backend,backends:connection.backends,...result};
    if (result.downloads) downloads = result.downloads;
    else if ((windows || linux) && !downloads) downloads = {custom:false};
    if (result.linkId !== connection.linkId || result.account?.email !== connection.account?.email) {
      selection.image = selection.video = "";
      delete models.image; delete models.video;
      delete chosen.image; delete chosen.video;
    }
    if (result.connected && result.direct) {
      const owner = !result.accountRequired ? result.account?.email : undefined;
      // Never put the previous account's text into a new account's composer.
      // Keep the initial prompt while signing in, and preserve it on cancel.
      if ((owner && draftOwner && owner !== draftOwner) || (switching && (!owner || owner !== draftOwner))) {
        clearAccountDrafts();
      }
      if (owner) draftOwner = owner;
    }
    connection = result.accountRequired ? {...result,account:undefined} : result;
  }
  let quote: { credits: number; details: string; quoteId: string; projectId?: string } | null = null;
  let pending = "";
  let failure = "";
  let recovering = false;
  let lastDownloadIssue = "none";
  let review: FlowReview | undefined;
  let reviewIndex: number | undefined;
  let openedOriginal = false;
  let confirmEnd = false;
  let tracking: ActiveTrack | undefined;
  let checking: Promise<any> | undefined;
  let version = 0;
  let expiration: number | undefined;
  let autoDownload = false;
  let preferBuiltIn = false;
  let draftProject: string | undefined;
  const browser = flowBrowser(host, showFailure);
  type Start = "macStart" | "macResume" | "macPermission" | "macContinue" | "macSelect" | "macUseWindow" | "macSwitch" | "macAddAccount";
  type LoginChoice = "macShow" | "macSelect" | "macUseWindow" | "macCreate";
  type LoginState = {
    action:Start; stage:string; taskId?:string; timer?:number; checks:number; delayed?:boolean; welcome?:boolean; needsProjects?:boolean;
    choice?:LoginChoice; invoke?:(choice:LoginChoice)=>void; cancelled?:boolean; switchFailed?:boolean;
    switching:boolean; savedAccount:boolean;
  };
  let setup: LoginState | null = null;
  function clearLogin(cancel = false) {
    if (!setup) return;
    // Dismissing the dialog only suspends polling. Stop waiting is explicit.
    setup.cancelled = cancel;
    const {timer,taskId} = setup;
    const stop = setup.cancelled;
    setup = null;
    window.clearTimeout(timer);
    if (stop && taskId) void host.call({action:"macStop",taskId}).catch(() => {});
  }
  let handoff:Promise<void> | undefined;
  function close() {
    const projectId=draftProject;
    if (tracking && connection.canBackground && projectId && projectId===host.project()) {
      const {linkId,mode,expires}=tracking.result;
      const inflight=checking;
      handoff=(async()=>{
        try {
          if (inflight) await inflight;
          const result=await host.call({action:"macBackground",projectId,linkId,mode,expires});
          if (!result?.running) throw new Error();
        } catch {
          host.notify?.(t("后台检查未启动。请回到原工程点「继续检查」。","Background checks paused. Resume in the original project."));
        }
      })();
    }
    ++version;
    accounts = undefined;
    pauseTracking();
    clearReview();
    clearLogin();
    forgetQuote();
    pending = "";
  }
  function stopLogin() {
    if (setup?.switching || connection.paused?.switching) {
      const id = setup?.taskId || connection.paused?.taskId;
      clearLogin();
      // Invalidate a known task immediately, including during verification.
      // A concurrent start/resume can still return a new id. Stop only that
      // replacement before reading back the connection from the service.
      const inFlight = checking;
      const cancel = async () => {
        const stop = id ? host.call({action:"macStop",taskId:id}).catch(()=>{}) : undefined;
        const latest = await inFlight?.catch(()=>{});
        await stop;
        const taskId = latest?.taskId || latest?.paused?.taskId;
        if (taskId && taskId !== id) await host.call({action:"macStop", taskId});
      };
      const barrier = cancel();
      checking = barrier;
      void barrier.catch(()=>{}).finally(()=>{ if (checking === barrier) checking = undefined; });
      void request("status");
      return;
    }
    ++version;
    if (setup) clearLogin(true);
    else if (connection.paused) void host.call({action:"macStop",taskId:connection.paused.taskId}).catch(() => {});
    delete connection.paused;
    failure = "";
    if (host.visible()) host.redraw();
  }
  async function openMac(action: Start, selected?: FlowChoice) {
    if ((windows || linux) && action === "macPermission") return;
    if (pending || setup || browser.active() || recovering || tracking || draftProject !== host.project()) return;
    const nonce = ++version;
    forgetQuote();
    failure = "";
    const fromPause = action === "macContinue" || action === "macSelect";
    const initialProject = action === "macSwitch" && accounts?.projects && !connection.connected && !draftOwner;
    const switching = action === "macSwitch" || action === "macAddAccount" || (fromPause && !!connection.paused?.switching);
    const savedAccount = action === "macSwitch" || (switching && !!connection.paused?.remembered);
    accounts = undefined;
    const state: LoginState = {action, stage:fromPause || action === "macUseWindow" ? "resuming" : "opening", checks:0,
      switching, savedAccount,
      taskId:fromPause ? connection.paused?.taskId : undefined};
    setup = state;
    const current = () => nonce === version && setup === state && host.visible() && draftProject === host.project();
    let reading = false;
    const tick = async () => {
      if (!current()) { if (setup === state) clearLogin(); return; }
      const permission = action === "macPermission";
      const {choice,taskId} = state;
      const step = state.checks++ === 0 ? action : permission ? "status" : choice || "macPoll";
      reading = true;
      try {
        const initialSwitch = step === "macSwitch" || step === "macAddAccount";
        const operation = host.call({action:step, ...(taskId ? {taskId} : {}),
          ...(initialSwitch ? {linkId:connection.linkId, projectId:draftProject, ...(selected ? {accountId:selected.accountId} : {})} : {})});
        if (switching) checking = operation;
        const result = await operation.finally(()=>{ if (checking === operation) checking = undefined; });
        if (!current()) {
          if (setup === state) clearLogin();
          const returnedId = result.taskId || result.paused?.taskId;
          if (state.cancelled && returnedId && returnedId !== state.taskId) void host.call({action:"macStop",taskId:returnedId}).catch(() => {});
          return;
        }
        if (result.paused && !permission) {
          setup = null;
          failure = "";
          connection = {connected:false,mac:"ready",backend:connection.backend,backends:connection.backends,remembered:connection.remembered,paused:{...result.paused,...(switching ? {switching:true} : {})}};
          host.redraw();
          return;
        }
        if (result.connected || (permission && step === "status" && result.mac !== "permission")) {
          setup = null;
          failure = "";
          updateConnection(result,switching && !initialProject);
          autoDownload = false;
          host.redraw();
          return;
        }
        if (permission && state.checks >= 50) {
          setup = null;
          showFailure(t("尚未检测到权限。开启后请点「重新检查」。","Permission is still off. Once enabled, click Check again."));
          return;
        }
        if (!permission && !result.taskId) throw new Error(browserHint("未能打开项目，请检查 Chrome。", "Check the project in Chrome."));
        const stage = permission ? "permission" : result.stage;
        // A click may arrive during a read. A confirmation belongs only to
        // the home document the user saw. Never carry it over a navigation.
        const changed = !!taskId && taskId !== result.taskId;
        const stale = step === "macPoll" && state.choice === "macCreate" && (changed || stage !== "ready");
        if (choice || stale) state.choice = undefined;
        if (step === "macUseWindow") state.switchFailed = false;
        state.taskId = result.taskId;
        const delayed = step === "macShow" ? state.delayed : !!result.delayed;
        const welcome = step === "macShow" ? state.welcome : !!result.welcome;
        const needsProjects = step === "macShow" ? state.needsProjects : !!result.needsProjects;
        if (choice || changed || stage !== state.stage || delayed !== state.delayed ||
            welcome !== state.welcome || needsProjects !== state.needsProjects) {
          failure = stale || (changed && step === "macPoll" && stage === "ready")
            ? t("Flow 页面已更换，请重新核对账号后确认。","The Flow page changed. Check the account again before confirming.")
            : step === "macShow" && result.shown === false
            ? browserHint("请手动切到原来的 Chrome 窗口，插件会继续等待。","Switch to the original Chrome window. Craft Flow will keep waiting.") : "";
          state.stage = stage;
          state.delayed = delayed;
          state.welcome = welcome;
          state.needsProjects = needsProjects;
          host.redraw();
        }
      } catch (err: any) {
        if (!current()) return;
        if (step === "macUseWindow" && taskId) {
          state.choice = undefined;
          state.switchFailed = true;
          host.redraw();
          return;
        }
        if (step === "macShow") {
          state.choice = undefined;
          showFailure(browserHint("请手动切到原来的 Chrome 窗口，插件会继续等待。","Switch to the original Chrome window. Craft Flow will keep waiting."));
          return;
        }
        // A response may be lost after the website received New project.
        // Read back the server's attempt. Do not stop it or replay the click.
        clearLogin();
        const message = step === "macUseWindow"
          ? browserHint("请在要使用的 Chrome 窗口打开 flow.google.com，将首页放在最前面，再点「使用当前 Flow 窗口」。","Open flow.google.com in your preferred Chrome window and bring the home page to the front. Then choose Use current Flow window again.")
          : step === "macSelect"
          ? browserHint("请在 Flow 左侧选择「所有媒体」，把该项目窗口放在 Chrome 最前面，再点「连接当前项目」。","Select All media in the Flow sidebar, bring that Chrome window to the front, then choose Connect current project.")
          : step === "macCreate" ? t("还没收到项目创建结果。请先检查原窗口，避免重复新建。","Project creation is unconfirmed. Check the original window before creating anything else.")
          : err.message || browserHint("请打开 Chrome 后再试。","Open Chrome and try again.");
        if (!permission) {
          const next = version + 1;
          await request("status");
          if (version !== next || !host.visible() || (connection.connected && !switching) || recovering) return;
        }
        showFailure(message);
      } finally {
        reading = false;
        if (current()) state.timer = window.setTimeout(tick, state.choice ? 0 : state.stage === "ready" ? 3000 : permission ? 1800 : 1150);
      }
    };
    state.invoke = choice => {
      if (!current() || !state.taskId || state.choice) return;
      if (state.savedAccount && (choice === "macCreate" || choice === "macUseWindow")) return;
      if (choice === "macCreate" && (state.stage !== "ready" || state.switchFailed)) return;
      state.choice = choice;
      failure = "";
      window.clearTimeout(state.timer);
      host.redraw();
      if (!reading) void tick();
    };
    host.redraw();
    await tick();
  }

  function windowsPermissionHelp() {
    return browserHint("请以普通用户身份打开 Chrome 和 Antigravity，不要选择「以管理员身份运行」。然后重新检查连接。","Open Chrome and Antigravity normally, without choosing Run as administrator. Then check the connection again.");
  }
  function linuxPermissionHelp() {
    return t(
      "请确认已安装 Node.js >= 22 与 Chrome、Chromium 或 Edge，点「登录 Google Flow」启动专用浏览器配置，或在 Chrome 中启用 chrome://inspect/#remote-debugging 并点击「允许」。",
      "Ensure Node.js >= 22 and Chrome, Chromium, or Edge are installed. Click Sign in to Google Flow for Craft Flow's managed profile, or enable chrome://inspect/#remote-debugging and click Allow once in Chrome."
    );
  }
  function projectButton(disabled: string) {
    return `<button type="button" class="cf-chip" data-flow-projects ${disabled}>${t("选择已打开的项目","Choose an open project")}</button>`;
  }
  function loginCard(disabled: string) {
    const remembered = connection.remembered;
    const permission = connection.mac === "permission";
    const permissionHelp = t("如果列表里没有 Antigravity，点「+」，从「应用程序」中添加 Antigravity。","If Antigravity is missing, use + to add it from Applications.");
    const busy = pending || setup?.choice ? "disabled" : "";
    const selectProject = `<button type="button" class="cf-chip" data-select-login ${busy}>${t("连接当前项目","Connect current project")}</button>`;
    const forget = remembered ? `<button type="button" class="cf-chip" data-studio="macForget" ${disabled}>${t("忘记上次项目","Forget last project")}</button>` : "";
    const chooseProject = projectButton(disabled);
    if (setup) {
      const creating = setup.stage === "creating";
      const welcome = setup.welcome;
      const ready = setup.stage === "ready";
      const choosing = ready || setup.stage === "waiting";
      const canSwitch = choosing && (!remembered || setup.switching) && !setup.savedAccount &&
        !connection.paused?.remembered && !connection.paused?.created && setup.action !== "macResume";
      const message = setup.action === "macPermission" ? t("正在等待授权，完成后会自动检查。","Waiting for permission. The panel checks automatically. ") + permissionHelp
        : setup.choice === "macUseWindow" ? t("正在检查当前 Flow 窗口…","Checking the current Flow window…")
        : setup.switchFailed ? browserHint("没有切换窗口。请把要使用的 Flow 首页放在 Chrome 最前面，再点「使用当前 Flow 窗口」。","The window did not change. Bring the desired Flow home page to the front of Chrome, then choose Use current Flow window again.")
        : welcome ? (creating ? t("已请求新建项目，不会重复新建。","Project creation was requested and won’t be repeated. ") : "")
          + browserHint("请在 Chrome 中亲自查看并完成 Flow 的「开始使用」或其他官网引导。插件不会代你同意条款，完成后这里会自动更新。","Review and complete Flow’s Get started or other welcome prompts in Chrome. Craft Flow won’t accept terms for you. This panel will update automatically.")
        : setup.needsProjects ? browserHint("请在 Chrome 的 Flow 首页切到「项目」(Projects)。如果当前是 Quick Flows，切换后就能打开已有项目，或回这里确认新建。","Select Projects on the Flow home page in Chrome. If you’re on Quick Flows, switch tabs to open an existing project or come back here to confirm a new one.")
        : ready && setup.savedAccount ? browserHint("请在 Chrome 中核对 Flow 账号，打开所选账号的原项目，再点「连接当前项目」。","Check your Flow account in Chrome, open its saved project and choose Connect current project.")
        : ready && setup.switching ? t("请点击 Flow 头像，确认已选择要添加的账号。已有项目可直接打开并连接，也可新建空白项目。","Use the Flow avatar to check the account you want to add. Open and connect an existing project or create a blank one.")
        : ready ? browserHint("请在 Chrome 中点击 Flow 头像，核对账号和权益。确认后会用当前账号新建一个空白项目，不扣积分。","Click your Flow avatar in Chrome to check your account and benefits. Confirm to create one blank project with this account at no credit cost.")
        : creating && setup.delayed ? browserHint("仍在等待官网打开项目。若项目已在别的窗口打开，把素材库放在 Chrome 最前面，再点「连接当前项目」。不会再次新建。","Waiting for Flow to open the project. If it opened in another window, bring its library to the front in Chrome and choose Connect current project. No second project will be created.")
        : creating ? t("正在准备空白项目，请稍候…","Preparing your blank project…")
        : setup.stage === "opening" && setup.savedAccount ? t("正在核对所选账号和项目…","Checking the selected account and project…")
        : setup.stage === "opening" ? browserHint("正在打开 Chrome…","Opening Chrome…")
        : setup.stage === "resuming" ? browserHint("正在检查 Chrome 窗口…","Checking the Chrome window…")
        : setup.savedAccount ? browserHint("请在 Chrome 中确认已用所选账号登录 Flow，并保持原项目标签页打开。","Check that the selected account is signed in to Flow and keep the original project tab open in Chrome.")
        : setup.delayed ? browserHint("仍在等待登录。请检查 Chrome 中是否还有 Google 验证或 Flow 首次使用提示。若官网提示当前账号无法使用 Flow，请停止等待。","Still waiting. Check Chrome for Google verification or Flow’s welcome steps. If Flow says this account is ineligible, stop waiting.")
        : browserHint("请在 Chrome 选择账号，按提示完成 Google 验证。首次使用 Flow 时，请自行确认官网提示。完成后这里会自动更新。","Choose your account in Chrome and complete Google verification if prompted. Review any first-use prompts in Flow. This panel will update automatically.");
      return `<strong class="cf-flow-membership">${googleIcon} ${setup.switching ? setup.savedAccount ? t("切换账号","Switch account") : t("添加账号","Add account") : "Google Flow"}</strong>
        <p role="status" aria-live="polite">${message}</p>
        ${ready && !setup.switchFailed && !setup.savedAccount ? `<button type="button" class="cf-btn cf-btn-primary" data-create-login ${busy}>${setup.choice === "macCreate" ? t("正在新建…","Creating…") : t("确认账号并新建项目","Confirm account and create project")}</button>` : ""}
        ${choosing || (creating && (welcome || setup.delayed)) ? `<button type="button" class="${ready ? "cf-chip" : "cf-btn"}" data-show-login ${busy}>${welcome || ready || setup.needsProjects ? t("查看 Flow 窗口","Show Flow window") : creating ? t("查看原窗口","Show project window") : browserHint("前往 Chrome 登录","Sign in in Chrome")}</button>` : ""}
        ${canSwitch ? `<p>${setup.switching ? browserHint("在 Chrome 点击 Flow 头像切换账号。若已在另一个窗口登录，请将该窗口的 Flow 首页置前。","Use the Flow avatar to switch accounts in Chrome. If signed in elsewhere, bring that Flow home window to the front.") : browserHint("要换账号？在对应的 Chrome 窗口打开 flow.google.com，放到最前面，再点「使用当前 Flow 窗口」。","To switch accounts, open flow.google.com in the desired Chrome window, bring it to the front, then choose Use current Flow window.")}</p>
          <button type="button" class="cf-chip" data-use-window ${busy}>${t("使用当前 Flow 窗口","Use current Flow window")}</button>` : ""}
        ${setup.delayed && !creating && !welcome ? `<p>${browserHint("已在其他窗口打开项目？把素材库放在 Chrome 最前面，再点「连接当前项目」。","Already have a project open? Bring its library to the front in Chrome, then choose Connect current project.")}</p>` : ""}
        ${choosing || creating ? selectProject : ""}
        ${setup.action === "macSwitch" && !setup.taskId ? "" : `<button class="cf-chip" data-stop-login>${t("停止等待","Stop waiting")}</button>`}`;
    }
    if (connection.mac === "chrome" || connection.mac === "unavailable" || ((windows || linux) && permission)) {
      const missing = connection.mac === "chrome";
      const altReady = !windows && !linux ? (["ego-lite", "edge"] as const).filter(id => id !== connection.backend && connection.backends?.[id] === "ready") : [];
      const title = missing && windows ? t("未找到 Google Chrome 或 Microsoft Edge","Google Chrome or Microsoft Edge not found")
        : missing && linux ? t("未找到 Google Chrome、Chromium 或 Microsoft Edge","Google Chrome, Chromium or Microsoft Edge not found")
        : missing ? t(`未找到 ${activeBrowserName()}`,`${activeBrowserName()} not found`)
        : windows || linux ? browserHint("暂时无法连接 Chrome","Could not connect to Chrome")
        : connection.backend === "ego-lite" ? t("暂时无法连接 Ego-lite","Could not connect to Ego-lite")
        : t("暂时无法检查系统权限","Could not check Mac permissions");
      const help = missing && windows
        ? t("请安装或打开普通版 Microsoft Edge 或 Google Chrome，再点「重新检查」。只安装 Edge 就可以使用。","Open regular Microsoft Edge or Google Chrome, then choose Check again. Edge alone is enough.")
        : missing && linux
        ? t("请安装普通版 Google Chrome、Chromium 或 Microsoft Edge（Arch 可装 AUR google-chrome 或 extra 仓库 chromium；Ubuntu 可装官方 .deb 或 chromium），再点「重新检查」。","Install regular Google Chrome, Chromium or Microsoft Edge (Arch: google-chrome AUR or chromium; Ubuntu: official .deb or chromium), then choose Check again.")
        : missing && connection.backend === "edge"
        ? t("需要 Microsoft Edge 和 agent-browser。也可以切换回 Chrome。","Microsoft Edge and agent-browser are required. You can also switch to Chrome.")
        : missing && connection.backend === "ego-lite"
        ? t("需要 Ego-lite 和 ego-browser。也可以切换回 Chrome。","Ego-lite and ego-browser are required. You can also switch to Chrome.")
        : missing && altReady.length
        ? t(`未找到 ${activeBrowserName()}。你可以直接点击上方切换到已就绪的 ${altReady.map(id => id === "ego-lite" ? "Ego-lite" : "Edge").join(" / ")}。`,`${activeBrowserName()} not found. Switch to ${altReady.map(id => id === "ego-lite" ? "Ego-lite" : "Edge").join(" / ")} above.`)
        : missing ? t("请从 google.com/chrome 安装 Google Chrome 并打开一次，然后回到这里重新检查。无需安装浏览器扩展。","Install Google Chrome from google.com/chrome and open it once. Then check again here. No extension is needed.")
        : !windows && !linux ? t("请确认 Antigravity 可以使用系统设置中的「辅助功能」，然后重新检查。","Check Accessibility access for Antigravity in System Settings, then try again.")
        : permission && linux ? linuxPermissionHelp()
        : permission ? windowsPermissionHelp()
        : linux ? browserHint("请确认已使用 Node.js >= 22（内置 WebSocket）并已安装 Chrome，以通过原生本地 CDP 连接，再点「重新检查」。","Make sure Node.js >= 22 (with built-in WebSocket) and Chrome are available for native local CDP, then choose Check again.")
        : browserHint("请打开普通 Chrome 窗口，再点「重新检查」。如果仍然无法连接，请检查是否已完整解压并安装 Craft Flow 的 Windows 版。","Open a regular Chrome window and choose Check again. If the problem persists, make sure you extracted and installed the complete Windows version of Craft Flow.");
      return `<strong class="cf-flow-membership">${googleIcon}${title}</strong>
        <p role="status">${help}</p>
        ${altReady.map(id => `<button type="button" class="cf-btn cf-btn-primary" data-flow-backend="${id}" ${disabled}>${id === "ego-lite" ? t("切换到 Ego-lite","Use Ego-lite") : t("切换到 Edge","Use Edge")}</button>`).join("")}
        <button type="button" class="cf-btn ${altReady.length ? "cf-btn-ghost" : "cf-btn-primary"}" data-studio="status" ${disabled}>${t("重新检查","Check again")}</button>${forget}`;
    }
    if (permission) return `<strong class="cf-flow-membership">${googleIcon}${t("先允许 Antigravity 连接 Chrome","Allow Antigravity to connect to Chrome")}</strong>
      <p>${t("Mac 的「辅助功能」权限允许控制其他应用。Craft Flow 用它操作 Flow 的网页按钮，查看所需积分并取回作品。","Mac Accessibility permission allows control of other apps. Craft Flow uses it to operate Flow’s controls, check costs and retrieve results.")}</p>
      <ol class="cf-flow-steps"><li>${t("在系统设置中找到 Antigravity，打开右侧开关。","Find Antigravity in System Settings and turn it on. ")}${permissionHelp}</li><li>${t("回到这里，选择 Google 账号登录。","Return here to sign in with Google.")}</li></ol>
      <button type="button" class="cf-btn cf-btn-primary" data-mac-open="macPermission" ${disabled}>${t("打开辅助功能设置","Open Accessibility settings")}</button>
      <button type="button" class="cf-chip" data-studio="status" ${disabled}>${t("重新检查","Check again")}</button>${forget}`;
    if (connection.paused?.missing) return `<strong class="cf-flow-membership">${googleIcon}${browserHint("找不到原来的 Chrome 窗口","Original Chrome window unavailable")}</strong>
      <p role="status">${connection.paused.created
        ? t("已请求创建项目。请在 Flow 首页找到并打开刚才的项目，再回到这里点「连接当前项目」。插件不会重复新建。","Project creation was requested. Open the project from the Flow home page, then choose Connect current project here. Craft Flow won’t create another one.")
        : connection.paused.remembered
        ? browserHint("可以在 Chrome 重新打开上次的项目，不会新建项目。","Reopen your saved project in Chrome without creating a new one.")
        : browserHint("可以重新打开 Chrome 继续登录。若已在其他窗口打开项目，请将素材库放在 Chrome 最前面，再点「连接当前项目」。","Reopen Chrome to continue signing in. If a project is already open, bring its library to the front in Chrome and choose Connect current project.")}</p>
      <button type="button" class="cf-btn cf-btn-primary" data-mac-open="macContinue" ${disabled}>${connection.paused.created ? t("打开 Flow 首页","Open Flow home") : browserHint("重新打开 Chrome","Reopen Chrome")}</button>
      ${selectProject}
      <button type="button" class="cf-chip" data-stop-login ${disabled}>${t("停止等待","Stop waiting")}</button>`;
    if (connection.paused) return `<strong class="cf-flow-membership">${googleIcon} Google Flow</strong>
      <p>${connection.paused.remembered
        ? t("继续检查上次的项目窗口，不会新建项目。","Continue checking the saved project window without creating a new project.")
        : connection.paused.created
        ? t("已请求创建项目。继续后只检查原窗口，不会重复创建。","Project creation was requested. Continue to check the same window without creating another project.")
        : t("登录检查已暂停。首次点击后 30 分钟内可继续检查原窗口。登录后请核对账号，再确认新建项目或连接已有项目。","Sign-in checks are paused. Resume within 30 minutes of starting. Check your account before creating a project or connecting an existing one.")}</p>
      <button type="button" class="cf-btn cf-btn-primary" data-mac-open="macContinue" ${disabled}>${connection.paused.created || connection.paused.remembered ? t("继续连接项目","Continue connecting") : t("继续登录","Continue sign-in")}</button>
      ${selectProject}
      <button type="button" class="cf-chip" data-stop-login ${disabled}>${t("停止等待","Stop waiting")}</button>`;
    if (connection.multipleProjects) return `<strong class="cf-flow-membership">${t("选择项目窗口","Choose a project window")}</strong>
      <p role="status">${browserHint("上次的项目在多个 Chrome 窗口中打开。请把要用的窗口放在最前面，再点「连接当前项目」。","Your last project is open in multiple Chrome windows. Bring the one you want to the front, then choose Connect current project.")}</p>
      <button type="button" data-studio="macConnect" class="cf-btn cf-btn-primary" ${disabled}>${pending === "macConnect" ? t("正在连接…","Connecting…") : t("连接当前项目","Connect current project")}</button>
      ${chooseProject}${accountButton(disabled)}${forget}`;
    const bName = activeBrowserName();
    return `<strong class="cf-flow-membership">${t("用 Google Flow 会员积分创作","Create with Google Flow credits")}</strong>
      ${!remembered ? `<ol class="cf-onboard" data-first-steps><li>${t(`在 ${bName} 里选 Google 账号`,`Choose an account in ${bName}`)}</li><li>${t("打开项目的「所有媒体」或确认新建","Open All media or confirm a new project")}</li><li>${t("核对下载位置和积分，再确认生成","Check the folder and cost before generating")}</li></ol>` : ""}
      <button type="button" data-mac-open="${remembered ? "macResume" : "macStart"}" class="cf-flow-google" ${disabled}>${googleIcon}
        ${remembered ? t("继续上次项目","Continue last project") : t("用 Google 账号登录 Flow","Sign in to Flow with Google")}</button>
      <p>${remembered ? t(`用 ${bName} 打开上次连接的项目，不会新建项目或生成作品。`,`Reopen your last Flow project in ${bName} without creating anything.`)
        : t("无需扩展或 API Key。确认生成前不会花积分。若已登录，可直接连接当前项目。","No extension or API key is required. You approve the cost before generation. Already signed in? Connect your current project.")}</p>
      ${!remembered ? `<button type="button" data-mac-open="macUseWindow" class="cf-chip" ${disabled}>${t("使用当前 Flow 窗口","Use current Flow window")}</button>` : ""}
      <button type="button" data-studio="macConnect" class="cf-chip" ${disabled}>${pending === "macConnect" ? t("正在连接…","Connecting…") : t("连接当前项目","Connect current project")}</button>${failure ? chooseProject : ""}${accountButton(disabled)}${forget}`;
  }

  function forgetQuote() {
    window.clearTimeout(expiration);
    quote = null;
  }
  function showFailure(message: string) {
    forgetQuote();
    failure = message;
    if (host.visible()) host.redraw();
  }
  function completionFailure(message: string) {
    if (connection.direct && /^(?:\[FLOW_ACCOUNT\]|无法确认当前 Flow 账号|无法核实原账号)/.test(message)) {
      connection = {...connection,account:undefined,accountRequired:true};
      showFailure(browserHint("无法核实当前 Flow 账号。请核对 Chrome 中的账号和项目，再点「检查连接」。","Verify the Flow account and project in Chrome, then choose Check connection."));
      return;
    }
    showFailure(message);
  }
  function duplicateHelp() {
    return t("检测到同名作品，已停止自动取回。请打开原项目，按画面核对并下载原件，再点「导入作品」。无需重新生成。",
      "Multiple results have the same name. Automatic import stopped. Open the original project, check the preview, download the original and choose Import media. No need to generate again.");
  }
  const siteErrorHelp = () => t("Flow 官网显示出错，已暂停。请核对原项目，勿重复提交。插件未点击重试。","Flow displayed an error. Checks paused without retrying. Review the original project before submitting again.");
  function recover(uncertain = false, reason?: string, verifyImport = false, downloadIssue?: string) {
    pauseTracking();
    clearReview();
    connection.canTrack = false;
    recovering = true;
    lastDownloadIssue = downloadIssue || "none";
    const message = downloadIssue === "folder"
      ? browserHint("下载目录不可用，本次未发起下载。点「选择文件夹」选中 Chrome 实际下载位置，再查找已生成的作品。无需重新生成。","Download folder unavailable. No download started. Choose the folder Chrome uses, then find the completed work. No need to generate again.")
      : downloadIssue === "timeout"
      ? browserHint("60 秒内未匹配到原件。请检查 Chrome 下载位置。文件已下载可直接拖入工程，若未下载请核对文件夹后查找作品。无需重新生成。","No matching original arrived within 60 seconds. Check Chrome’s download location. Drop the downloaded file here, or check the folder and find the completed work. Do not generate again.")
      : reason?.replace(/^\[FLOW_[A-Z_]+\]\s*/, "");
    if (verifyImport && host.visible() && draftProject === host.project()) {
      // A failed response could mean a conflict before download, a lost
      // download, or a successful save. Only the receipt knows which remains.
      void request("status", message || t("取回已停止。请核对工程和下载文件夹。","Import stopped. Check your project and Downloads."));
      return;
    }
    showFailure(message || (uncertain ? t("等待已停止，官网可能仍在生成。请勿重复提交。", "Waiting stopped. Flow may still finish your request. Avoid resubmitting.")
      : t("已点击生成，尚未确认导入。请勿重复生成。", "Generation was submitted. Check the result before creating again.")));
  }
  function pauseTracking() {
    if (!tracking) return;
    window.clearTimeout(tracking.timer);
    window.clearInterval(tracking.clock);
    tracking = undefined;
  }
  function trackingClock(job: ActiveTrack) {
    const now = Date.now();
    const seconds = Math.max(0, Math.floor((now - (job.result.expires - 30 * 60_000)) / 1000));
    const elapsed = [Math.floor(seconds / 60), seconds % 60].map(n=>String(n).padStart(2,"0")).join(":");
    const next = Math.ceil((job.next - now) / 1000);
    const detail = next > 0 ? t(`${next} 秒后检查`,`Next check in ${next}s`) : t("正在检查…","Checking…");
    const remaining = Math.max(0, Math.ceil((job.result.expires - now) / 60_000));
    return t(`已等待 ${elapsed}`,`Waiting ${elapsed}`) + " · " + detail + " · " +
      t(`自动检查剩余约 ${remaining} 分钟`,`~${remaining} min left for automatic checks`);
  }
  function trackingStage(job: ActiveTrack) {
    if (job.result.needsWindow) return t("作品已就绪。请回到 Antigravity，并保持原项目窗口未最小化，插件会继续取回。","Your result is ready. Return to Antigravity and keep the original project window unminimized to continue.");
    if (job.busyCount) return t("另一个窗口正在检查，稍后自动继续。","Another window is checking. We’ll continue shortly.");
    const {stage,percent} = job.result;
    if (percent === 100) return t("官网进度 100% · 正在等待原件","Flow reports 100% · Waiting for the original");
    if (stage === "queued") return t("官网排队中","Queued in Flow");
    if (stage === "rendering" || typeof percent === "number") {
      const progress = typeof percent === "number" && Number.isFinite(percent) && percent >= 0 && percent <= 100 ? " · " + percent + "%" : "";
      return t("官网生成中","Generating in Flow") + progress;
    }
    if (job.result.siteNotice) return t("官网提示出错，作品仍可能生成。正在继续查收，请勿重试。","Flow showed an error. We’re still checking for the result. Please don’t retry.");
    return t("已提交，正在等待作品","Submitted, waiting for the result");
  }
  function startTracking(result: FlowTracking, resume = false) {
    if (tracking || pending || !host.visible() || host.project() !== draftProject) return;
    if (!result?.tracking || !result.linkId || result.linkId !== connection.linkId || result.mode !== mode ||
        !Number.isSafeInteger(result.expires)) {
      recover();
      return;
    }
    connection.expires = result.expires;
    connection.canBackground = !!draftProject && result.canBackground===true;
    clearReview();
    if (Date.now() >= result.expires) { recover(); return; }
    forgetQuote();
    failure = "";
    recovering = true;
    connection.canTrack = true;
    connection.recovery = {mode,otherProject:false,uncertain:false};
    const nonce = ++version;
    const job: ActiveTrack = {result, next:0, busyCount:0};
    tracking = job;
    const target = {linkId:result.linkId, mode:result.mode, projectId:host.project()};
    // An in-flight read cannot be allowed to import after pause, dismissal,
    // a project switch, or a second attempt to resume the same receipt.
    function current() {
      if (tracking !== job) return false;
      if (nonce !== version || !host.visible()) { pauseTracking(); return false; }
      if (target.projectId !== host.project()) {
        pauseTracking();
        connection.recovery!.otherProject = true;
        showFailure(t("已暂停。请回到原工程再检查。","Paused. Return to the original project to check it."));
        return false;
      }
      if (Date.now() >= result.expires) { recover(); return false; }
      return true;
    }
    function schedule(delay: number) {
      job.next = Date.now() + delay;
      job.timer = window.setTimeout(poll, delay);
      host.redraw();
    }
    async function poll() {
      if (checking) await checking.catch(()=>{});
      if (!current()) return;
      try {
        checking = host.call({action:"macTrack", ...target});
        const next: FlowTracking = await checking;
        if (!current()) return;
        if (!next?.tracking || next.linkId !== result.linkId || next.mode !== result.mode || next.expires !== result.expires ||
            !["waiting","queued","rendering","ready"].includes(next.stage)) {
          recover();
          return;
        }
        if (next.stage === "ready") {
          pauseTracking();
          connection.canTrack = false;
          void host.complete({action:"macImport", ...target});
          return;
        }
        job.result = next;
        job.busyCount = 0;
      } catch (error: any) {
        if (!current()) return;
        if (error.structuredContent?.errorCode === "FLOW_SITE_ERROR" || error.message?.startsWith("[FLOW_SITE_ERROR]")) {
          recover(false, siteErrorHelp());
          return;
        }
        if (error.structuredContent?.errorCode === "FLOW_DUPLICATE" || error.message?.startsWith("[FLOW_DUPLICATE]")) {
          recover(false, duplicateHelp());
          return;
        }
        const busy = error.structuredContent?.errorCode === "FLOW_TRACK_BUSY" || error.message?.startsWith("[FLOW_TRACK_BUSY]");
        // A previous process can leave a lock for 60s. Only retry a busy
        // progress read, never a submission or an import.
        if (!busy || ++job.busyCount > 12) {
          recover(false, error.message || t("进度检查已暂停。请核对原项目，无需重新提交。","Progress checks paused. Check the original project without resubmitting."));
          return;
        }
      } finally {
        checking = undefined;
      }
      schedule(6000);
    }
    job.clock = window.setInterval(()=>{
      if (!current()) return;
      const label = document.querySelector("[data-track-clock]");
      if (label) label.textContent = trackingClock(job);
    }, 1000);
    schedule(resume ? 0 : 6000);
  }
  function clearReview() {
    review = undefined;
    reviewIndex = undefined;
    openedOriginal = false;
    confirmEnd = false;
  }
  function pastReviewDeadline() {
    const until = connection.reviewUntil ?? (connection.expires && connection.expires - 30 * 60_000 + 7 * 86_400_000);
    return until !== undefined && Date.now() >= until;
  }
  function canReview() {
    return !!connection.linkId && !connection.recovery?.otherProject && host.project() === draftProject && !pastReviewDeadline();
  }
  async function manualRequest(action: "macReview" | "macOpenOriginal" | "macEndRecovery") {
    const discard = action === "macEndRecovery";
    if (pending || tracking || !recovering || !host.visible() || draftProject !== host.project() ||
        !connection.linkId || (discard ? !confirmEnd : confirmEnd || !canReview())) return;
    const nonce = ++version;
    const projectId = host.project(), linkId = connection.linkId;
    const current = () => nonce === version && host.visible() && projectId === host.project() && linkId === connection.linkId;
    pending = action;
    failure = "";
    if (!discard) clearReview();
    host.redraw();
    try {
      if (checking) await checking.catch(()=>{});
      if (!current() || (!discard && !canReview())) return;
      // A reopened panel must wait for the previous read or clear to finish
      // before fetching status. A late result cannot restore its selection.
      const operation = host.call(discard ? {action,linkId} : {action,linkId,mode,projectId});
      checking = operation;
      const response = await operation.finally(() => { if (checking === operation) checking = undefined; });
      if (!current()) return;
      if (discard) {
        recovering = false;
        await request("status");
      } else if (action === "macOpenOriginal") {
        openedOriginal = true;
      } else {
        const snapshot: FlowReview = response?.review;
        if (!snapshot || !Array.isArray(snapshot.items) || (snapshot.items.length &&
            (snapshot.pending || snapshot.needsOpen || typeof snapshot.taskId !== "string" || !snapshot.taskId ||
              snapshot.items.some(item => typeof item.title !== "string" || !item.title || !Number.isSafeInteger(item.index) || item.index < 0) ||
              new Set(snapshot.items.map(item => item.index)).size !== snapshot.items.length))) {
          throw new Error(t("无法核对作品列表。请打开原项目查看。","Could not verify the list of results. Check the original project."));
        }
        review = snapshot;
        if (snapshot.attempted) connection.attempted = true;
        if (snapshot.items.length === 1) reviewIndex = snapshot.items[0].index;
      }
    } catch (e: any) {
      if (!current()) return;
      confirmEnd = false;
      failure = action === "macOpenOriginal"
        ? browserHint("未能打开原项目。请在 Chrome 中打开原项目的素材库，再查找作品。","Open the original project’s library in Chrome, then check for results here.")
        : e.message?.replace(/^\[FLOW_[A-Z_]+\]\s*/, "") || t("请重新检查任务。","Check the task again.");
    } finally {
      if (nonce === version) {
        pending = "";
        if (host.visible()) host.redraw();
      }
    }
  }

  function begin(next: Mode, text?: string, review = false) {
    if (review) preferBuiltIn = false;
    accounts = undefined;
    clearLogin();
    pauseTracking();
    clearReview();
    if (draftProject !== host.project()) {
      browser.reset();
      recovering = false;
      preferBuiltIn = false;
      drafts.image = drafts.video = "";
      draftOwner = undefined;
      draftProject = host.project();
    }
    if (browser.active()) {
      host.redraw();
      return;
    }
    if (recovering) { void request("status"); return; }
    mode = next;
    autoDownload = false;
    if (text !== undefined) drafts[mode] = text;
    forgetQuote();
    failure = "";
    if (preferBuiltIn && host.canAsk()) {
      connection = {connected:false, helper:true};
      host.redraw();
      return;
    }
    void request("status");
  }
  async function loadAccounts(forget?:FlowChoice, projects=false) {
    if (pending || setup || tracking || recovering || browser.active() || !host.visible() || draftProject !== host.project()) return;
    const action = forget ? "macForgetAccount" : projects ? "macProjects" : "macAccounts";
    const nonce = ++version;
    const current = () => version === nonce && host.visible() && draftProject === host.project();
    forgetQuote();
    failure = "";
    autoDownload = false;
    pending = action;
    if (!forget) accounts = {accounts:[],projects};
    host.redraw();
    try {
      if (checking) await checking.catch(()=>{});
      if (!current()) return;
      const operation = host.call({action, linkId:connection.linkId, projectId:draftProject,
        ...(forget ? {accountId:forget.accountId} : {})});
      checking = operation;
      const result = await operation.finally(()=>{ if (checking === operation) checking = undefined; });
      if (current()) accounts = readFlowAccounts(result);
    } catch (err: any) {
      if (!current()) return;
      const message = err.message?.replace(/^\[FLOW_[A-Z_]+\]\s*/, "") || t("未能核对账号，请重新检查连接。","Could not verify accounts. Check the connection again.");
      await request("status");
      if (version === nonce + 1 && host.visible() && draftProject === host.project() && !recovering) showFailure(message);
    } finally {
      if (version === nonce) {
        pending = "";
        if (host.visible()) host.redraw();
      }
    }
  }
  async function request(action: "status" | "disconnect" | "quote" | "macConnect" | "macForget", importError?: string) {
    if (action === "quote" && (connection.accountRequired || !connection.connected || pending || setup || accounts || recovering)) return;
    accounts = undefined;
    clearLogin();
    pauseTracking();
    clearReview();
    const nonce = ++version;
    pending = action;
    failure = "";
    forgetQuote();
    const projectId = host.project();
    const args = action === "quote" ? { action, ...modelArgs(), linkId: connection.linkId, projectId, mode, prompt: drafts[mode].trim(), downloadOriginal: mode === "video" && autoDownload }
      : action === "disconnect" ? {action, linkId: connection.linkId} : action==="status" ? {action,projectId} : { action };
    if (host.visible()) host.redraw();
    try {
      if (handoff) await handoff;
      if (checking) await checking.catch(()=>{});
      if (nonce !== version || projectId !== host.project()) return;
      const res = await host.call(args);
      if (nonce !== version || projectId !== host.project()) return;
      const sameReceipt = res.linkId === connection.linkId && res.recovery?.mode === mode &&
        !res.recovery?.otherProject && (!connection.expires || connection.expires === res.expires);
      if (res.linkId !== connection.linkId || !res.originals) autoDownload = false;
      if (action === "disconnect" || action === "macForget") {
        clearAccountDrafts();
      }
      if (action === "quote" && (res.linkId !== args.linkId || (connection.account?.email && res.account?.email !== connection.account.email))) {
        throw new Error(t("Flow 账号或项目已变化，请检查连接后重新查看积分。","Your Flow account or project changed. Check the connection and request a new quote."));
      }
      updateConnection(res);
      if (action === "status") recovering = !!res.recovery;
      if (action==="status" && res.recovery) {
        mode = res.recovery.mode;
        if (res.resumed && res.canTrack && !res.recovery.otherProject && !res.recovery.uncertain && !importError && host.visible()) {
          pending="";
          startTracking({tracking:true,linkId:res.linkId,mode,expires:res.expires,stage:"waiting",canBackground:res.canBackground},true);
          return;
        }
        if (importError && sameReceipt) {
          connection.canTrack = false;
          failure = importError;
        } else if (res.recovery.uncertain) {
          failure = t("上次提交时连接中断，Flow 可能已收到请求。请先检查结果。","The connection dropped during submission. Check Flow before creating again.");
        }
      } else if (importError) {
        failure = t("本机已无这次生成的记录。请先核对工程和下载文件夹，避免重复导入或生成。","This recovery record is gone. Check your project and Downloads before importing or creating again.");
      }
      if (action === "quote" && res.connected && !res.accountRequired && args.prompt === drafts[mode].trim() &&
          args.mode === mode && res.quoteId && Number.isSafeInteger(res.credits) && res.credits >= 0) {
        quote = { ...res, projectId };
        expiration = window.setTimeout(() => {
          if (!host.visible() || quote?.quoteId !== res.quoteId) return;
          showFailure(t("报价已过期，请重新查看积分。","Quote expired. Check the cost again."));
        }, 119_000);
      }
    } catch (error: any) {
      if (nonce !== version || projectId !== host.project()) return;
      if (importError) {
        failure = importError;
        return;
      }
      if (action!=="status" && (error.structuredContent?.errorCode==="FLOW_REVIEW" || error.message?.startsWith("[FLOW_REVIEW]"))) {
        await request("status");
        return;
      }
      if (action === "quote" && (error.structuredContent?.errorCode === "FLOW_RECONNECT" || error.message?.startsWith("[FLOW_RECONNECT]"))) {
        connection = {connected:false,mac:"ready",backend:connection.backend,backends:connection.backends,remembered:true};
        failure = t("连接已中断。继续上次项目后可重新查价，提示词已保留。","Connection lost. Reopen the project to check credits. Your prompt is still here.");
        return;
      }
      const code = error.structuredContent?.errorCode || error.message?.match(/^\[(FLOW_[A-Z_]+)\]/)?.[1];
      const command = code === "FLOW_DIRECT_IMAGE" ? "/image" : code === "FLOW_DIRECT_VIDEO" ? "/video" : "";
      const message = action === "quote" && command ? t(
        "请在原项目的空白聊天框输入 /，点选 " + command + "。不用发送消息，回这里再点「查看所需积分」。",
        "In the same Flow project, type / in the empty chat and choose " + command + ". Leave it unsent, then return here and select Check credits."
      ) : code === "FLOW_SITE_ERROR" ? siteErrorHelp() : error.message?.replace(/^\[FLOW_[A-Z_]+\]\s*/, "") || t("无法连接 Google Flow。", "Could not reach Google Flow.");
      if (action === "quote" && connection.account) {
        await request("status");
        if (version === nonce + 1 && host.visible() && projectId === host.project() && !recovering) showFailure(message);
        return;
      }
      failure = message;
      if (action !== "quote" && (action !== "macConnect" || connection.direct)) connection = {connected:false, mac:connection.mac, backend:connection.backend, backends:connection.backends};
    } finally {
      if (nonce === version) {
        pending = "";
        if (host.visible()) host.redraw();
      }
    }
  }
  async function readModels() {
    if (!connection.direct || !connection.connected || pending || setup || tracking || accounts || connection.accountRequired) return;
    const nonce=++version, projectId=host.project(), linkId=connection.linkId;
    forgetQuote();
    pending="macModels";
    failure="";
    host.redraw();
    try {
      const result=await host.call({action:"macModels",linkId,projectId,mode});
      if (version!==nonce || projectId!==host.project()) return;
      if (linkId!==result.linkId || result.mode!==mode || connection.account?.email!==result.account?.email ||
          !Array.isArray(result.models) || !result.models.length || !result.models.every((m:string)=>flowModels[mode].includes(m)))
        throw new Error(t("请重新检查项目和账号。","Check your project and account again."));
      models[mode]=result.models;
      if (!result.models.includes(chosen[mode])) chosen[mode]=result.models[0];
    } catch(error:any) {
      if (version===nonce) {
        delete models[mode]; delete chosen[mode];
        failure=error.message || t("未能读取可选模型。","Could not read available models.");
      }
    } finally {
      if (version===nonce) {pending=""; if (host.visible()) host.redraw();}
    }
  }
  function downloadFolder(disabled:string) {
    if (!downloads || setup || tracking || accounts) return "";
    const prefix = desktopKind;
    const defaultLabel = desktopKind === "windows"
      ? t("Windows 的「下载」文件夹","Windows Downloads")
      : desktopKind === "linux"
        ? t("Linux 的「下载」文件夹","Linux Downloads")
        : t("Mac 的「下载」文件夹","Mac Downloads");
    const folder = downloads.invalid ? t("请重新选择","Choose again") :
      downloads.custom ? (downloads.drive ? downloads.drive + " / … / " : "") + (downloads.name || "") : defaultLabel;
    return `<div class="cf-flow-row" data-download-folder>
      <span>${t("插件接收位置","Import folder")} · <bdi>${host.escape(folder || "")}</bdi></span>
      <button type="button" class="cf-chip" data-download-action="${prefix}PickDownloads" ${disabled}>${pending===prefix+"PickDownloads" ? t("选择中…","Choosing…") : t("选择文件夹","Choose folder")}</button>
      ${downloads.custom ? `<button type="button" class="cf-chip" data-download-action="${prefix}ResetDownloads" ${disabled}>${t("恢复默认","Reset to default")}</button>` : ""}
      <small ${downloads.invalid ? 'role="alert"' : ""}>${downloads.invalid ? t("文件夹不可用，请重新选择后再生成。","Folder unavailable. Choose a folder before generating.") :
        browserHint("核对 Chrome 设置 → 下载内容 → 位置。即使都叫 Downloads，也要选同一个文件夹。","Check Chrome Settings → Downloads → Location. Two folders named Downloads can be on different drives.")}</small>
    </div>`;
  }
  async function chooseDownloads(action:string) {
    if (!downloads || pending || setup || accounts || tracking) return;
    const nonce = ++version;
    pending = action;
    failure = "";
    forgetQuote();
    host.redraw();
    try {
      const result = await host.call({action});
      if (nonce === version && result.downloads) downloads = result.downloads;
    } catch (err: any) {
      if (nonce === version) {
        const missingPicker = err?.structuredContent?.errorCode === "DOWNLOAD_PICKER_MISSING"
          || String(err?.message || "").includes("[DOWNLOAD_PICKER_MISSING]");
        failure = missingPicker
          ? t(
              "未检测到系统文件夹选择器（zenity 或 kdialog）。请安装 zenity（Ubuntu/GNOME: sudo apt install zenity）或 kdialog（Arch/KDE: sudo pacman -S kdialog）后重试。",
              "No native folder picker found (zenity or kdialog). Install zenity (Ubuntu/GNOME: sudo apt install zenity) or kdialog (Arch/KDE: sudo pacman -S kdialog) and try again."
            )
          : browserHint("无法设置下载位置。请选择 Chrome 使用的本地文件夹，或恢复默认位置。","Could not set the folder. Choose Chrome’s local download folder or reset to the default.");
      }
    } finally {
      if (nonce === version) {
        pending = "";
        if (host.visible()) host.redraw();
      }
    }
  }
  function recoveryCard(disabled: string) {
    const {escape:esc} = host;
    const expired = !!connection.expires && connection.expires <= Date.now();
    const tooLate = pastReviewDeadline();
    const different = connection.recovery?.otherProject || draftProject !== host.project();
    const blocked = !canReview() || disabled ? "disabled" : "";
    const title = review?.title || connection.title;
    const attempted = connection.attempted || review?.attempted;
    const resumable = canReview() && !attempted && !review?.blocked && !review?.items.length && connection.canTrack && connection.expires && !expired &&
      connection.recovery && !connection.recovery.uncertain;
    const label = resumable && !review && !openedOriginal
      ? (mode==="image" ? t("图片进度检查已暂停","Image checks paused") : t("视频进度检查已暂停","Video checks paused"))
      : (mode==="image" ? t("核对上次生成的图片","Check your last image") : t("核对上次生成的视频","Check your last video"));
    if (confirmEnd) return `<div class="cf-flow-connect cf-flow-review">
      <strong>${t("放弃取回这次作品？","Stop recovery for this result?")}</strong>
      <p>${t("清除本机记录后，插件将无法再跟踪这次生成。官网任务仍可能继续，已生成的作品会保留在 Flow。","Clearing the local record ends tracking here. The job may continue in Flow and existing work will stay there.")}</p>
      <button type="button" class="cf-btn" data-cancel-end-recovery ${disabled}>${t("保留记录","Keep record")}</button>
      <button type="button" class="cf-btn cf-btn-ghost" data-confirm-end-recovery ${disabled}>${t("清除本机记录","Clear local record")}</button>
    </div>`;
    const help = different ? t("请切回原来的本地工程，再查找作品。如果当时没有本地工程，或工程已删除，请到原 Flow 项目下载原件并拖入这里。确认导入后再清除本机记录，无需重新生成。","Switch back to the original local project to check for results. If there was no local project or it was deleted, download the original from Flow and drop it here. Verify the import before clearing the local record. Do not generate again.")
      : tooLate ? t("已超过 7 天，请在 Flow 原项目中下载作品，再拖入这里。","After 7 days, download the result from Flow and drop it here.")
      : openedOriginal ? browserHint("请确认 Chrome 已显示原项目的素材库，再刷新作品。","Once the original project’s library appears in Chrome, refresh results here.")
      : review?.needsOpen ? t("未找到原项目。请打开原项目，等素材库显示后再刷新。","Open the original project, wait for its library, then refresh here.")
      : review?.pending ? t("Flow 仍在生成。稍后刷新作品，无需重新提交。","Flow is still working. Refresh later without resubmitting.")
      : review?.blocked === "duplicate" ? duplicateHelp()
      : review?.blocked === "filename" ? t("已看到新作品，但无法核对文件名。请打开原项目下载原件，再点「导入作品」。无需重新生成。","A new result is visible, but its filename cannot be verified. Download the original from the project and choose Import media. No need to generate again.")
      : review && !review.items.length ? t("暂未找到新作品。稍后刷新，或打开原项目核对结果。","No new results found yet. Refresh later or check the original project.")
      : review ? t("请核对作品标题后再取回。","Check the title before importing.")
      : connection.recovery?.siteError ? siteErrorHelp()
      : expired ? t("已超过 30 分钟，自动检查已结束。提交后 7 天内仍可查找作品，无需重新生成。","The 30-minute automatic check has ended. Find results for 7 days after submission without creating again.")
      : resumable ? t("提交后 30 分钟内可继续自动检查，7 天内可手动查找。不会重复扣分。","Resume automatic checks within 30 minutes or find results manually for 7 days. No new charge.")
      : t("提交后 7 天内可以查找作品。查找不会重新生成或扣分。","Find results for 7 days after submission without creating again or spending credits.");
    const items = different || tooLate || review?.needsOpen ? [] : review?.items || [];
    const selected = items.find(item => item.index === reviewIndex);
    return `<div class="cf-flow-connect cf-flow-review">
      <strong>${label}${title ? " · "+esc(title) : ""}</strong>
      <p role="status">${help}</p>
      ${!different && !tooLate && Number.isFinite(connection.reviewUntil) ? `<p data-review-deadline>${t("可查找到","Find results until")} ${esc(new Date(connection.reviewUntil!).toLocaleString())}</p>` : ""}
      ${failure && !different ? `<p role="alert">${esc(failure)}</p>` : ""}
      ${attempted && !different && !tooLate ? `<p>${t("若已尝试下载，请先核对工程和下载目录，避免重复导入。","If you tried downloading, check the project and download folder before importing again.")}</p>` : ""}
      ${items.length > 1 ? `<select class="cf-select" data-review-select aria-label="${t("选择作品","Choose result")}" ${blocked}>
        <option value="">${t("请选择要取回的作品","Choose a result to import")}</option>
        ${items.map(item => `<option value="${item.index}" ${selected===item ? "selected":""}>${esc(item.title)}</option>`).join("")}
      </select>` : ""}
      ${selected ? `<strong data-review-title>${esc(selected.title)}</strong>` : ""}
      ${items.length ? `<button type="button" class="cf-btn cf-btn-primary" data-review-collect ${selected ? blocked : "disabled"}>${mode==="image" ? t("取回原图","Import original image") : t("取回原片","Import original video")}</button>` : ""}
      ${resumable ? `<button type="button" class="cf-btn cf-btn-primary" data-resume-tracking ${disabled}>${t("继续检查并自动取回","Resume and import")}</button>` : ""}
      ${!connection.linkId ? `<button type="button" class="cf-btn" data-recovery-retry ${disabled}>${t("重新检查","Check again")}</button>` :
        `<button type="button" class="cf-btn ${resumable || items.length ? "" : "cf-btn-primary"}" data-recover ${blocked}>${pending==="macReview" ? t("查找中…","Checking…") : review || openedOriginal ? t("刷新作品","Refresh results") : t("查找已生成的作品","Find completed work")}</button>
        <button type="button" class="cf-chip" data-open-original ${blocked}>${pending==="macOpenOriginal" ? t("打开中…","Opening…") : t("打开原项目","Open original project")}</button>
        <button type="button" class="cf-chip" data-end-recovery ${disabled}>${t("放弃取回","Stop recovery")}</button>`}
    </div>`;
  }
  function browserHint(zh: string, en: string) {
    const name = activeBrowserName();
    return t(zh.replaceAll("Chrome", name), en.replaceAll("Chrome", name));
  }
  function activeBrowserName() {
    if (windows) return t("Chrome 或 Edge","Chrome or Edge");
    if (linux) return t("Chrome、Chromium 或 Edge","Chrome, Chromium or Edge");
    if (connection.backend === "edge") return "Edge";
    if (connection.backend === "ego-lite") return "Ego-lite";
    return "Chrome";
  }
  function browserSwitcher(disabled: string) {
    if (windows || linux || !connection.backends || preferBuiltIn) return "";
    const { escape: esc } = host;
    const cur = connection.backend || "chrome";
    const items: Array<{ id: BrowserBackend; label: string }> = [
      { id: "chrome", label: "Chrome" },
      { id: "edge", label: "Edge" },
      { id: "ego-lite", label: "Ego-lite" },
    ];
    return `<div class="cf-flow-row" data-browser-switcher style="gap:6px;flex-wrap:wrap;margin-bottom:8px;">
      <span style="font-size:12px;opacity:.72;">${t("浏览器","Browser")}:</span>
      ${items.map(({ id, label }) => {
        const st = connection.backends?.[id];
        const mark = !connection.backends ? "…" : st === "ready" ? "●" : st === "permission" ? "◐" : "○";
        const active = id === cur && !!connection.backends;
        return `<button type="button" class="cf-chip ${active ? "is-active" : ""}" data-flow-backend="${id}" ${disabled || active ? "disabled" : ""} title="${esc(st || "checking")}">${mark} ${label}</button>`;
      }).join("")}
      ${cur === "chrome" ? "" : `<p>${cur === "edge"
        ? t("实验功能 · 需要 agent-browser。可连接已启用本机调试的 Edge，或打开独立的 Edge 窗口。","Experimental · Requires agent-browser. Connects to local Edge debugging or opens a separate Edge profile.")
        : t("实验功能 · 需要 ego-browser。请使用 Ego-lite 中的 Craft Flow 工作区。","Experimental · Requires ego-browser. Use the Craft Flow space in Ego-lite.")}</p>`}
    </div>`;
  }
  function modal(close: string) {
    const { escape: esc } = host;
    const { connected, title, images, videos } = connection;
    const desktopAvailable = ["ready","permission","chrome","unavailable"].includes(connection.mac || "");
    const checkingInitial = pending === "status" && !connected && !connection.mac && !preferBuiltIn;
    const showSetup = !!setup || (!connected && desktopAvailable && !preferBuiltIn);
    const direct = connected && connection.direct;
    const items = connection.library?.[mode] || [];
    const media = selectedItem()?.title || (mode === "image" ? connection.firstImage : connection.firstVideo);
    const assisted = host.canAsk() && !connected && !pending && !showSetup;
    const hasOriginals = connected && mode === "video" && connection.originals;
    const original = hasOriginals && connection.firstVideo;
    const disabled = pending || setup || browser.active() ? "disabled" : "";
    const header = `<div class="cf-modal cf-flow-panel" role="dialog" aria-modal="true" aria-labelledby="flow-title">
      <div class="cf-modal-head">
        <h3 id="flow-title" class="cf-modal-title">Google Flow ${windows
          ? `<span class="cf-flow-badge" data-flow-windows-preview>${t("Windows 预览版","Windows preview")}</span>`
          : linux
            ? `<span class="cf-flow-badge" data-flow-linux-preview>${t("Linux 预览版","Linux preview")}</span>`
            : `<small>${t("会员积分创作","Create with credits")}</small>`}</h3>
        <button class="cf-icon-btn" id="btn-close-modal" aria-label="${t("关闭","Close")}">${close}</button>
      </div>`;
    if (tracking) return `${header}
      <div class="cf-flow-connect" data-flow-tracking>
        <strong>${mode==="image" ? t("等待 Flow 图片","Waiting for your image") : t("等待 Flow 视频","Waiting for your video")}${title ? " · "+esc(title) : ""}</strong>
        <p class="cf-flow-ready" role="status" data-track-state>${esc(trackingStage(tracking))}</p>
        <p class="mono" data-track-clock>${esc(trackingClock(tracking))}</p>
        <p>${connection.canBackground ? browserHint("关闭面板后，插件会在提交后 30 分钟内继续检查并尝试取回原件。请保持 Antigravity 和 Chrome 项目页打开。","Closing this panel keeps checks and automatic import running for up to 30 minutes after submission. Keep Antigravity and the Chrome project open.") : browserHint("完成后将尝试自动取回。请保留 Chrome 项目标签页。关闭面板会暂停检查，提交后 30 分钟内可继续。","Craft Flow will try to import your result. Keep the project tab open in Chrome. Closing this panel pauses checks. Resume within 30 minutes of submission.")}</p>
        <p>${t("排队超过 30 分钟或重启后，请用原账号回到原工程，在提交后 7 天内点「查找已生成的作品」。无需重新提交。","After a restart or a wait over 30 minutes, use the same account and project to find results within 7 days of submission. No resubmission needed.")}</p>
        <button type="button" class="cf-chip" data-pause-tracking>${t("暂停检查","Pause checks")}</button>
      </div></div>`;
    if (recovering) return `${header}
      ${recoveryCard(disabled)}
      ${downloadFolder(disabled)}
      <p>${t("为避免取错作品，请先取回或确认放弃取回，再切换账号。","Import the result or confirm that you want to stop recovery before switching accounts.")}</p>
      <div class="cf-flow-row cf-flow-fallback" data-flow-drop>
        <span>${t("也可直接拖入下载好的原件。","You can also drop the original here.")}</span>
        <button type="button" class="cf-chip" data-flow-pick>${t("导入作品","Import media")}</button>
      </div></div>`;
    if (accounts) return `${header}${accountMenu(esc,accounts,pending,browserHint)}</div>`;
    if (setup?.switching || connection.paused?.switching) return `${header}
      <div class="cf-flow-connect">${loginCard(disabled)}</div>
      ${failure ? `<p role="alert">${esc(failure)}</p>` : ""}
    </div>`;
    return `${header}
      <div class="cf-flow-connect">
        ${browserSwitcher(connected || pending || setup ? "disabled" : "")}
        ${direct && !setup ? currentAccount(esc,pending || connection.accountRequired ? undefined : connection.account,disabled,title) : ""}
        ${direct && !setup && !pending && connection.accountRequired ? `<p role="status">${accountHelp(connection.accountIssue,browserHint)}</p>${projectButton(disabled)}` : ""}
        ${!pending && !setup && !connected ? host.setupWarning?.() || "" : ""}
        ${checkingInitial ? `<strong class="cf-flow-membership">${googleIcon}${t("正在检测可用浏览器…","Checking available browsers…")}</strong>
          <p role="status">${t("正在检查浏览器和连接权限…","Checking browser access…")}</p>`
          : showSetup ? `${loginCard(disabled)}
          ${!setup && !connection.paused && (host.canAsk() || connection.helper) ? `<details class="cf-flow-signin"><summary>${t("其他连接方式","Other connection options")}</summary>
          ${host.canAsk() ? `<button type="button" class="cf-chip" data-switch-browser ${disabled}>${t("改用内置浏览器","Use built-in browser")}</button>` : ""}
          ${connection.helper ? `<button type="button" data-studio="status" class="cf-chip" ${disabled}>${t("检查扩展连接","Check extension")}</button>` : ""}</details>` : ""}`
          : assisted ? browser.header() : `<strong>${connected ? esc(title || "Google Flow") : t("使用自己的 Google 账号", "Use your Google account")}</strong>`}
        ${connected && !setup && !connection.accountRequired && !(direct && pending) ? `<p class="cf-flow-ready" role="status">${direct ? t("免扩展 · ","Direct · ") : ""}${t(`已连接 · 可见图片 ${images || 0} 张，视频 ${videos || 0} 条。`, `Connected · ${images || 0} images and ${videos || 0} videos in view.`)}</p><p>${windows || linux
          ? browserHint("请在 Chrome 中选中项目标签页，保持窗口打开且不要最小化。","Keep the project tab selected in Chrome and leave its window open without minimizing it.")
          : browserHint("Chrome 可放在后台。请选中项目标签页，不要最小化窗口。","Chrome can stay in the background. Keep the project tab selected and the window unminimized.")}</p>`
          : !connected && !assisted && !showSetup && !checkingInitial && !pending ? `<p>${t("请在 Antigravity 已有的对话里点「⋯ → 插件 → Craft Flow」，使用内置浏览器查价和生成。也可在官网生成后拖入作品。", "In an existing Antigravity conversation, choose ⋯ → Plugins → Craft Flow to check prices and create with the built-in browser. Or create on Flow and drop the result here.")}</p>` : ""}
        ${connected && connection.notSaved ? `<p>${t("无法在本机记住项目，重启后请重新连接。","This project could not be remembered. Reconnect after restarting.")}</p>` : ""}
        ${assisted || showSetup || checkingInitial ? "" : `
        <div class="cf-flow-row">
          ${!connected ? `<button type="button" class="cf-btn cf-btn-primary" data-flow-open="studio">${t("打开官网 ↗","Open website ↗")}</button>` : ""}
          ${connected || connection.helper || pending ? `<button type="button" class="cf-btn" data-studio="status" ${disabled}>${pending==="status"?t("检查中…","Checking…"):t("检查连接","Check connection")}</button>` : ""}
          ${connected ? `<button type="button" class="cf-btn cf-btn-ghost" data-studio="disconnect" ${disabled}>${direct ? t("断开并忘记","Disconnect and forget") : t("断开","Disconnect")}</button>` : ""}
          ${connected && !direct && connection.mac === "ready" ? `<button type="button" class="cf-chip" data-studio="macConnect" ${disabled}>${t("连接当前项目（免扩展）","Use current project without extension")}</button>` : ""}
          ${connected && !direct && connection.mac === "permission" ? windows ? `<p>${windowsPermissionHelp()}</p>`
            : linux ? `<p>${linuxPermissionHelp()}</p>`
            : `<p>${t("免扩展模式需要 Mac 辅助功能权限，可控制其他应用。授权后点「检查连接」。","Direct mode requires Mac Accessibility access to control other apps. Check the connection again after granting access.")}</p><button type="button" class="cf-chip" data-mac-open="macPermission" ${disabled}>${t("打开辅助功能设置","Open Accessibility settings")}</button>` : ""}
          ${connected && host.canAsk() ? `<button type="button" class="cf-chip" data-switch-browser ${disabled}>${t("改用内置浏览器","Use built-in browser")}</button>` : ""}
        </div>`}
      </div>
      <div class="cf-flow-row">
        <div class="cf-seg">${(["image","video"] as const).map(kind=>`<button type="button" class="cf-seg-btn ${kind===mode ? "is-active":""}" data-studio-mode="${kind}" ${disabled}>${kind==="image"?t("生图","Image"):t("生视频","Video")}</button>`).join("")}</div>
        ${connected && !direct ? `<button class="cf-btn cf-btn-ghost" data-studio="latest" ${disabled}>${mode==="image"? t("取回首张图片","Import first image"):original ? t("下载原片并导入","Import original") : t("取回首条视频","Import first video")}</button>`:""}
      </div>
      ${direct && !connection.accountRequired ? `<div class="cf-flow-row">
        ${models[mode] ? `<select class="cf-select" data-flow-model aria-label="${t("模型","Model")}" ${disabled}>
          ${models[mode]!.map(m=>`<option value="${esc(m)}" ${m===chosen[mode]?"selected":""}>${esc(m)}</option>`).join("")}
        </select>` : ""}
        <button class="cf-chip" type="button" data-read-models ${disabled}>${pending==="macModels" ? t("读取中…","Checking…") : models[mode] ? t("刷新模型","Refresh models") : t("查看可用模型","Check available models")}</button>
      </div>` : ""}
      ${direct ? downloadFolder(disabled) : ""}
      ${direct && media && !connection.accountRequired && !pending ? `<div class="cf-flow-row cf-mac-media">
        ${items.length > 1 ? `<select class="cf-select" data-flow-media aria-label="${mode==="image"?t("选择项目图片","Choose project image"):t("选择项目视频","Choose project video")}" ${disabled}>
          ${items.map(item=>`<option value="${item.index}" ${item.title===media ? "selected":""}>${esc(item.title)}</option>`).join("")}
        </select>` : `<span>${esc(media)}</span>`}
        <button type="button" class="cf-chip" data-studio="latest" ${disabled}>${mode === "image" ? t("取回原图","Import image") : t("取回原片","Import video")}</button>
      </div>` : ""}
      ${hasOriginals ? `<div class="cf-flow-original">
        ${original ? `<p>${t("首条视频","First video")} · <strong>${esc(original)}</strong></p>` : ""}
        <label><input type="checkbox" data-flow-auto ${autoDownload?"checked":""} ${disabled} />${t("新视频生成后也自动取回原片","Also import the original after generation")}</label>
        <p>${t("每次取回原片时，最多留意「下载」文件夹 60 秒，只导入与作品标题匹配的新 MP4。","Each original download checks new filenames in Downloads for up to 60 seconds. Only the matching new MP4 is imported.")}</p>
      </div>` : ""}
      <textarea class="cf-prompt-textarea" aria-label="${mode==="image"?t("图片提示词","Image prompt"):t("视频提示词","Video prompt")}" id="flow-draft" rows="4" maxlength="5000" ${browser.active() || (pending && pending !== "status") ? "readonly":""} placeholder="${mode === "image" ? t("描述你想生成的画面…","Describe the image…") : t("描述动作、运镜和声音…","Describe motion, camera and audio…")}">${esc(drafts[mode])}</textarea>
      ${failure ? `<p role="alert" aria-live="polite">${esc(failure)}</p>`:""}
      ${assisted ? browser.controls() : ""}
      ${connected ? `<div class="cf-flow-price">
        ${quote ? `<strong>${quote.credits} ${t("积分","credits")}</strong> <span>${esc(quote.details)}</span>`
          : direct ? `<span>${esc(chosen[mode] || flowModels[mode][0])} · ${t("查价会选定该模型和单份输出。确认后才提交。","Checking selects this model and one output. Confirm before submitting.")}</span>`
          : `<span>${t("查询会将项目切换到所选模式、数量 1。确认后才会提交。","Checking sets the project mode and output count to one. Confirm before submitting.")}</span>`}
        <button type="button" id="flow-confirm" class="cf-btn cf-btn-primary" ${pending || setup || connection.accountRequired || (direct && downloads?.invalid && quote) || !drafts[mode].trim() ? "disabled":""}>
          ${quote ? t("确认生成","Confirm generation") : pending === "quote" ? t("正在查询…","Checking…") : t("查看所需积分","Check credits")}
        </button>
        ${direct ? `<p>${quote ? browserHint("使用当前 Chrome 中的 Flow 账号。确认后提交 1 份，报价保留 2 分钟。","Uses the Flow account in Chrome. Confirm one output within 2 minutes.")
          : connection.backend === "ego-lite" ? t("原件将直接导入工程。","Originals import directly into your project.")
          : downloads ? browserHint("请选择 Chrome 实际使用的下载文件夹。取回后，图片加入图层，视频加入时间线。","Choose the folder where Chrome saves downloads. Images go to layers and videos to the timeline.")
          : browserHint("取回后，图片加入图层，视频加入时间线。请将 Chrome 下载位置设为「下载」。","Originals go to your layers or timeline. Use the Downloads folder in Chrome.")}</p>` : ""}
      </div>`:""}
      ${assisted && !browser.active() ? `<div class="cf-flow-row">
        <button type="button" class="cf-chip" data-flow-open="studio"></button>
        ${connection.helper ? `<button type="button" class="cf-chip" data-studio="status">${preferBuiltIn ? browserHint("切回 Chrome","Use Chrome") : t("检查连接","Check connection")}</button>` : ""}
      </div>` : ""}
      <div class="cf-flow-row cf-flow-fallback" data-flow-drop>
        <span>${t("可将下载的原图或 MP4 拖到这里。", "You can also drop a downloaded image or MP4 here.")}</span>
        <button type="button" class="cf-chip" data-flow-pick>${t("导入作品","Import media")}</button>
      </div>
      ${direct || showSetup ? `<details class="cf-flow-signin cf-flow-privacy"><summary>${t("权限、积分与本机记录","Permissions, credits and local data")}</summary>
        ${windows ? `<p>${browserHint("Craft Flow 使用 Windows 界面自动化操作 Chrome 中的 Flow 网页。登录和验证由你完成，生成积分由 Flow 结算。自选下载位置仅保存在本机，不会改动 Chrome 设置。","Craft Flow uses Windows UI Automation to operate the Flow page in Chrome. You handle sign-in and verification. Flow charges credits for generation. Your folder preference stays on this PC and leaves Chrome settings unchanged.")}</p>` : linux ? `<p>${browserHint("Craft Flow 使用原生本机 CDP 连接 Chrome、Chromium 或 Edge 中的 Flow 网页，无需浏览器扩展。登录和验证由你完成，生成积分由 Flow 结算。自选下载位置仅保存在本机，不会改动浏览器设置。","Craft Flow uses native local CDP to operate the Flow page in Chrome, Chromium, or Edge with no browser extension. You handle sign-in and verification. Flow charges credits for generation. Your folder preference stays on this machine and leaves browser settings unchanged.")}</p>` : ""}
        <p>${t("插件通过 Flow 网页核对当前邮箱和积分，不读取密码或 Cookie。本机为已连接的账号记住脱敏邮箱、账号比对摘要、上次项目编号及网址中可选的账号数字路径。提交后 7 天内可查找作品，前 30 分钟可自动检查。过期记录会在后续检查时尝试清理。取回原件时，最多用 60 秒匹配下载目录里的新文件名。","Craft Flow checks the email and credits shown in Flow, never passwords or cookies. This device remembers a masked email, account hash, last project ID and optional numeric path per connected account. Look up results for 7 days after submission, with automatic checks for the first 30 minutes. Later checks try to clear expired records. Imports match new filenames in the download folder for up to 60 seconds.")}</p></details>` : ""}
    </div>`;
  }
  function bind() {
    if (!host.visible()) return;
    document.querySelectorAll<HTMLButtonElement>("[data-download-action]").forEach(button=>{
      button.onclick = () => {
        if (button.isConnected && !button.disabled && host.visible()) void chooseDownloads(button.dataset.downloadAction!);
      };
    });
    if (recovering) {
      const nonce = version, snapshot = review;
      const current = () => nonce === version && host.visible() && !pending && recovering && !tracking;
      const pause = document.querySelector<HTMLButtonElement>("[data-pause-tracking]");
      const resume = document.querySelector<HTMLButtonElement>("[data-resume-tracking]");
      const check = document.querySelector<HTMLButtonElement>("[data-recover]");
      const retry = document.querySelector<HTMLButtonElement>("[data-recovery-retry]");
      const open = document.querySelector<HTMLButtonElement>("[data-open-original]");
      const choose = document.querySelector<HTMLSelectElement>("[data-review-select]");
      const collect = document.querySelector<HTMLButtonElement>("[data-review-collect]");
      const stop = document.querySelector<HTMLButtonElement>("[data-end-recovery]");
      const keep = document.querySelector<HTMLButtonElement>("[data-cancel-end-recovery]");
      const discard = document.querySelector<HTMLButtonElement>("[data-confirm-end-recovery]");
      if (pause) pause.onclick = () => { if (version === nonce) { pauseTracking(); host.redraw(); } };
      if (resume) resume.onclick = () => {
        if (!current() || confirmEnd || review?.blocked || !connection.canTrack || connection.attempted || !connection.linkId || !connection.expires || !connection.recovery ||
            connection.recovery.uncertain || connection.recovery.otherProject || host.project() !== draftProject) return;
        startTracking({tracking:true, linkId:connection.linkId, mode, expires:connection.expires, stage:"waiting",canBackground:connection.canBackground}, true);
      };
      if (check) check.onclick = () => { if (current()) void manualRequest("macReview"); };
      if (retry) retry.onclick = () => { if (current()) void request("status"); };
      if (open) open.onclick = () => { if (current()) void manualRequest("macOpenOriginal"); };
      if (choose) choose.onchange = () => {
        if (!current() || confirmEnd || !canReview() || review !== snapshot) return;
        reviewIndex = review?.items.find(item => String(item.index) === choose.value)?.index;
        host.redraw();
      };
      if (collect) collect.onclick = () => {
        if (!current() || confirmEnd || !canReview() || !review || review !== snapshot || !review.taskId) return;
        const item = review.items.find(item => item.index === reviewIndex);
        if (!item) return;
        const taskId = review.taskId;
        collect.disabled = true;
        clearReview();
        connection.canTrack = false;
        void host.complete({action:"macCollect", linkId:connection.linkId, mode, projectId:draftProject,
          taskId, mediaTitle:item.title, mediaIndex:item.index});
      };
      if (stop) stop.onclick = () => { if (current()) { confirmEnd = true; host.redraw(); } };
      if (keep) keep.onclick = () => { if (current()) { confirmEnd = false; host.redraw(); } };
      if (discard) discard.onclick = () => { if (current()) void manualRequest("macEndRecovery"); };
      return;
    }
    const nonce = version, linkId = connection.linkId;
    const current = () => nonce === version && host.visible() && !tracking && !recovering &&
      linkId === connection.linkId && draftProject === host.project();
    if (accounts) {
      const sheet = accounts;
      const live = () => current() && accounts === sheet && !pending && !setup;
      const button = (selector:string, run:()=>void) => {
        const el = document.querySelector<HTMLButtonElement>(selector);
        if (el) el.onclick = () => { if (live() && !el.disabled) run(); };
      };
      const back = document.querySelector<HTMLButtonElement>("[data-flow-accounts-close]");
      if (back) back.onclick = () => { if (current() && sheet === accounts && !sheet.forget) void request("status"); };
      if (sheet.forget) {
        button("[data-flow-forget-cancel]",()=>{accounts={...sheet,forget:undefined};host.redraw();});
        button("[data-flow-forget-confirm]",()=>void loadAccounts(sheet.forget));
        return;
      }
      button("[data-flow-accounts-refresh]",()=>void loadAccounts(undefined,!!sheet.projects));
      button("[data-flow-add-account]",()=>void openMac("macAddAccount"));
      document.querySelectorAll<HTMLButtonElement>("[data-flow-account], [data-flow-forget-account]").forEach(el=>{
        const id = el.dataset.flowAccount ?? el.dataset.flowForgetAccount;
        const choice = sheet.accounts.find(item=>item.accountId === id);
        if (!choice || choice.current) return;
        el.onclick = () => {
          if (!live() || el.disabled) return;
          if (el.dataset.flowAccount === id) void openMac("macSwitch",choice);
          else if (choice.remembered) {accounts = {...sheet,forget:choice};host.redraw();}
        };
      });
      return;
    }
    const showAccounts = document.querySelector<HTMLButtonElement>("[data-flow-accounts]");
    if (showAccounts) showAccounts.onclick = () => { if (current() && !showAccounts.disabled) void loadAccounts(); };
    const showProjects = document.querySelector<HTMLButtonElement>("[data-flow-projects]");
    if (showProjects) showProjects.onclick = () => { if (current() && !showProjects.disabled) void loadAccounts(undefined,true); };
    const stopLoginButton = document.querySelector<HTMLButtonElement>("[data-stop-login]");
    if (stopLoginButton) stopLoginButton.onclick = () => { if (current() && !stopLoginButton.disabled) stopLogin(); };
    const login = setup, shownTask = login?.taskId;
    for (const [selector, choice] of [
      ["[data-show-login]", "macShow"], ["[data-select-login]", "macSelect"],
      ["[data-use-window]", "macUseWindow"], ["[data-create-login]", "macCreate"]
    ] as const) {
      const button = document.querySelector<HTMLButtonElement>(selector);
      if (button) button.onclick = () => {
        if (!current() || button.disabled || login !== setup || shownTask !== setup?.taskId) return;
        if (!login && choice === "macSelect") void openMac("macSelect");
        else login?.invoke?.(choice);
      };
    }
    document.querySelectorAll<HTMLButtonElement>("[data-flow-backend]").forEach(btn => {
      btn.onclick = async () => {
        if (!current() || btn.disabled) return;
        const target = btn.dataset.flowBackend as BrowserBackend;
        if (!target || target === connection.backend) return;
        const nonce = ++version;
        pending = "macSetBackend";
        failure = "";
        forgetQuote();
        host.redraw();
        try {
          const res = await host.call({ action: "macSetBackend", backend: target });
          if (nonce !== version) return;
          connection = { ...connection, backend: res.backend, backends: res.backends, mac: res.mac, connected: false };
          await request("status");
        } catch (err: any) {
          if (nonce !== version) return;
          failure = err?.message || t("切换浏览器失败。", "Could not switch browser.");
        } finally {
          if (nonce === version) {
            pending = "";
            if (host.visible()) host.redraw();
          }
        }
      };
    });
    document.querySelectorAll<HTMLButtonElement>("[data-mac-open]").forEach(btn => {
      btn.onclick = () => { if (current() && !btn.disabled) void openMac(btn.dataset.macOpen as Start); };
    });
    if (setup?.switching || connection.paused?.switching) return;
    const switchBrowser = document.querySelector<HTMLButtonElement>("[data-switch-browser]");
    if (switchBrowser) switchBrowser.onclick = () => {
      if (!current() || switchBrowser.disabled) return;
      clearLogin();
      preferBuiltIn = true;
      connection = {connected:false, helper:true};
      autoDownload = false;
      forgetQuote();
      failure = "";
      host.redraw();
    };
    document.querySelectorAll<HTMLButtonElement>("[data-studio-mode]").forEach(btn => {
      btn.onclick = () => { if (current() && !btn.disabled) {mode = btn.dataset.studioMode as Mode; autoDownload = false; forgetQuote(); failure = ""; host.redraw();} };
    });
    const listModels = document.querySelector<HTMLButtonElement>("[data-read-models]");
    if (listModels) listModels.onclick = () => { if (current() && !listModels.disabled) void readModels(); };
    const model = document.querySelector<HTMLSelectElement>("[data-flow-model]");
    if (model) model.onchange = () => {
      if (!current() || model.disabled || !models[mode]?.includes(model.value)) return;
      chosen[mode]=model.value;
      forgetQuote();
      failure="";
      host.redraw();
    };
    const selector = document.querySelector<HTMLSelectElement>("[data-flow-media]");
    if (selector) selector.onchange = () => {
      if (!current() || selector.disabled) return;
      selection[mode] = connection.library?.[mode].find(item=>item.index===Number(selector.value))?.title || "";
    };
    const auto = document.querySelector<HTMLInputElement>("[data-flow-auto]");
    if (auto) auto.onchange = () => {
      if (!current() || auto.disabled) return;
      autoDownload = auto.checked;
      forgetQuote();
      failure = "";
      host.redraw();
    };
    const field = document.getElementById("flow-draft") as HTMLTextAreaElement;
    if (document.querySelector("[data-browser-run]")) browser.bind(mode, field);
    const confirm = document.getElementById("flow-confirm") as HTMLButtonElement | null;
    field.oninput = () => {
      if (!current() || field.readOnly) return;
      drafts[mode] = field.value;
      if (!confirm) return;
      if (quote) {
        forgetQuote();
        confirm.textContent = t("查看所需积分","Check credits");
        document.querySelectorAll(".cf-flow-price strong, .cf-flow-price span").forEach(el => el.remove());
      }
      confirm.disabled = !!pending || !!setup || !!connection.accountRequired || !field.value.trim();
    };
    document.querySelectorAll<HTMLButtonElement>("[data-studio]").forEach(btn => {
      btn.onclick = () => {
        if (!current() || btn.disabled || accounts) return;
        const action = btn.dataset.studio!;
        if (action === "latest") {
          if (connection.accountRequired || pending || setup) return;
          forgetQuote();
          btn.disabled = true;
          const original = mode === "video" && connection.originals && connection.firstVideo;
          const item = selectedItem();
          const mediaTitle = item?.title || (mode === "image" ? connection.firstImage : connection.firstVideo);
          void host.complete({action, linkId:connection.linkId, mode, projectId:host.project(),
            ...(connection.direct ? {mediaTitle, ...(item ? {mediaIndex:item.index} : {})} : {}),
            ...(original ? { downloadOriginal:true, videoTitle:original } : {})});
        }
        else {
          if (action === "status") preferBuiltIn = false;
          void request(action as "disconnect" | "status" | "macConnect" | "macForget");
        }
      };
    });
    if (confirm) confirm.onclick = () => {
      if (!current() || confirm.disabled || pending || setup || accounts || !connection.connected || connection.accountRequired) return;
      if (!quote || quote.projectId !== host.project()) { void request("quote"); return; }
      const { quoteId, credits, projectId } = quote;
      forgetQuote();
      confirm.disabled = true;
      void host.complete({action:"generate", ...modelArgs(), linkId:connection.linkId, mode, prompt:drafts[mode].trim(), quoteId, credits, projectId, downloadOriginal: mode === "video" && autoDownload});
    };
  }
  // Use the connection already checked by the panel. Rendering the toolbar
  // must not inspect Chrome or start another sign-in while recovering a result.
  function headerLabel() {
    if (connection.connected || connection.remembered || connection.paused?.remembered ||
        connection.paused?.created || recovering || tracking || review) return "Google Flow";
    return t("登录 Google Flow", "Sign in to Google Flow");
  }
  function diagnostics() {
    const checked = !!(connection.desktop || connection.mac || connection.connected);
    return {
      support:connection.mac,
      connected:checked ? connection.connected : undefined,
      accountRequired:checked ? !!connection.accountRequired : undefined,
      downloads, issue:lastDownloadIssue,
      recovery:tracking ? "tracking" : !recovering ? (checked ? "none" : undefined)
        : connection.recovery?.otherProject ? "other-project" : pastReviewDeadline() ? "expired"
        : connection.recovery?.uncertain ? "uncertain" : "review",
    };
  }
  return { begin, modal, bind, headerLabel, diagnostics, showFailure:completionFailure, recover, close, startTracking, refresh: () => request("status"),
    imported: () => { lastDownloadIssue = "none"; pauseTracking(); clearReview(); recovering = false; } };
}
