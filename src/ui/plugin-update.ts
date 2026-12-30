import { t } from "./i18n";

type Result = {
  state: "current" | "available" | "installed" | "error";
  current: string;
  platform?: string;
  version?: string;
  size?: number | null;
  canSwitch?: boolean;
  switching?: boolean;
  web?: boolean;
  channel?: "stable" | "preview";
  targetChannel?: "stable" | "preview";
  id?: string;
  reason?: string;
  backup?: string;
};

function explanation(reason?: string) {
  switch (reason) {
    case "location": case "unsupported": case "config":
      return t("仅支持标准安装目录和原版启动配置。请按安装指南手动升级。", "Use the install guide for custom folders, launch settings or unsupported platforms.");
    case "changed":
      return t("磁盘版本已变化，请重新加载 Craft Flow。", "The installed version changed. Reload Craft Flow.");
    case "busy":
      return t("有任务或作品正在等待完成。请稍后再检查更新。", "A task or import is pending. Check again when it finishes.");
    case "unsaved":
      return t("请先保存工程和设置，再检查更新。", "Save your project and settings first, then check again.");
    case "disk":
      return t("未能安装。请检查磁盘空间、写入权限和文件占用后重试。", "Could not install. Check disk space, write access and files in use.");
    case "restore":
      return t("还原未完成。请从 .gemini/config/craft-flow-backups 恢复旧版文件夹。", "Restore the previous folder from .gemini/config/craft-flow-backups.");
    case "invalid": case "checksum":
      return t("更新文件校验失败，已停止安装。请稍后重新检查。", "Verification failed. Installation stopped. Check again later.");
    case "limit":
      return t("GitHub 暂时限制了请求，请稍后重试。", "GitHub is limiting requests. Try again later.");
    case "no_stable":
      return t("尚未找到兼容的 Linux 正式版。", "No compatible Linux stable release is available yet.");
    case "expired":
      return t("版本信息已过期，请重新检查。", "This update offer expired. Check again.");
    case "unknown":
      return t("连接中断。请重新加载 Craft Flow 并确认版本。", "Connection interrupted. Reload Craft Flow and verify the version.");
    default:
      return t("暂时无法连接 GitHub，请稍后重试。", "Could not reach GitHub. Try again later.");
  }
}

// Patch only this section. A background check must not rebuild the settings
// form, discard unsaved fields, or move focus to the update action.
export function updatePanel(current: string, esc: (s: string) => string,
  request: (args: Record<string, string>) => Promise<Result>, prepare: () => Promise<boolean>) {
  let result: Result | undefined;
  let local: File | undefined;
  let phase: "idle" | "checking" | "confirm" | "installing" = "idle";
  function dismiss() {
    if (phase === "confirm") { phase = "idle"; local = undefined; }
  }
  function badge() {
    if (phase === "installing") return t("更新中", "Updating");
    if (result?.state === "installed") return t("待重载", "Reload");
    return result?.state === "available" ? t("有新版", "Update") : "";
  }
  function body() {
    const r = result;
    const title = ["Craft Flow " + current, r?.platform, r?.channel === "preview" ? t("预览版", "Preview") :
      r?.channel === "stable" ? t("正式版", "Stable") : ""].filter(Boolean).join(" · ");
    const button = (action: string, label: string, primary = false) =>
      '<button type="button" class="cf-btn' + (primary ? ' cf-btn-primary' : '') + '" data-update="' + action + '">' + label + '</button>';
    let details = t("打开面板时自动检查，确认后才下载。", "Checks on open. Downloads only after confirmation.");
    let actions = button("check", t("检查更新", "Check for updates"));
    if (phase === "checking" || phase === "installing") {
      details = phase === "checking" ? t("正在检查新版…", "Checking for updates…") :
        t("正在准备并校验安装包。请保持面板开启。", "Preparing and verifying the package. Keep this panel open.");
      actions = "";
    } else if (r?.state === "installed") {
      details = t("已安装 ", "Installed ") + r.version +
        t("。请在 Antigravity 中仅重启 Craft Flow 服务，再打开面板。旧版备份在 .gemini/config/craft-flow-backups/", ". Restart just the Craft Flow service in Antigravity, then reopen the panel. Backup in .gemini/config/craft-flow-backups/") + r.backup;
      actions = "";
    } else if (r?.state === "available") {
      const toStable = r.switching || (r.channel === "preview" && r.targetChannel === "stable");
      details = (toStable ? t("切换到正式版 ", "Switch to stable ") : t("可更新至 ", "Update available · ")) +
        r.version + (r.size ? " · " + (r.size / 1048576).toFixed(1) + " MB" : "");
      if (phase === "confirm") {
        details += local ? t("。按 GitHub 摘要校验 ", ". Check against GitHub's digest for ") + local.name :
          t("。从 GitHub 下载并校验", ". Download from GitHub and verify");
        details += t("。备份旧版，保留工程和设置。安装后需重启插件服务。", ". Back up the previous version and keep projects and settings. Restart the plugin service afterwards.");
        if (r.platform === "Windows x64") details += t(" Windows 组件尚未签名。", " Windows components are unsigned.");
        actions = button("cancel", t("取消", "Cancel")) + button("install", t("确认安装", "Confirm install"), true);
      } else {
        if (r.reason === "download") details += t("。下载中断，请重试或选择从 GitHub 下载的同版 ZIP。", ". Download interrupted. Retry or select the same ZIP from GitHub.");
        actions = button("check", r.switching ? t("返回预览版", "Back to preview") : t("重新检查", "Recheck")) +
          ((r.size || 0) <= 4194304 ? '<input type="file" accept=".zip" hidden data-update-file>' + button("file", t("选择 ZIP", "Choose ZIP")) : "") +
          button("review", toStable ? t("切换版本", "Switch channel") : t("更新", "Update"), true);
      }
    } else if (r?.state === "current") details = r.switching
      ? t("正式版比当前预览版旧，已保留预览版。", "Stable is older. Keeping the current preview.")
      : t("当前已是此渠道的最新版本。", "Up to date on this channel.");
    else if (r?.state === "error" && r.reason === "unsupported") {
      details = explanation(r.reason);
      actions = "";
    } else if (r?.state === "error") details = explanation(r.reason);
    if (r?.web) details += t("（版本信息来自 GitHub 发布页）", " (via GitHub Releases)");
    if (phase === "idle" && r?.canSwitch && !r.switching && r.state !== "installed")
      actions += button("stable", t("切换到正式版", "Switch to stable"));
    return '<div><strong>' + esc(title) + '</strong><div class="cf-update-note">' + esc(details) + '</div></div>' +
      (actions ? '<div class="cf-update-actions">' + actions + '</div>' : '');
  }
  function refresh() {
    const dot = document.getElementById("cf-update-badge");
    if (dot) dot.textContent = badge();
    const panel = document.getElementById("cf-update");
    if (panel) panel.innerHTML = body();
  }
  async function run(action: "auto" | "check" | "stable" | "install") {
    if (phase === "checking" || phase === "installing") return;
    const install = action === "install";
    const id = result?.id;
    if (install && (!id || phase !== "confirm")) return;
    phase = install ? "installing" : "checking";
    refresh();
    try {
      if (install && !(await prepare())) result = { current, state: "error", reason: "unsaved" };
      else if (install && local) {
        if ((result?.size != null && local.size !== result.size) || !local.size || local.size > 4194304) {
          result = {current, state:"error", reason:"checksum"};
          return;
        }
        const file = local;
        const archive = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1]);
          reader.onerror = reader.onabort = reject;
          reader.readAsDataURL(file);
        });
        result = await request({ action, id: id!, archive });
      } else result = await request(install ? { action, id: id! } : { action });
    } catch {
      result = { current, state: "error", reason: install ? "unknown" : "network" };
    } finally {
      phase = "idle";
      local = undefined;
      refresh();
    }
  }
  function bind() {
    const panel = document.getElementById("cf-update");
    if (!panel) return dismiss();
    panel.onchange = e => {
      const input = e.target as HTMLInputElement;
      if (!input.matches("[data-update-file]") || !input.files?.length || phase !== "idle") return;
      local = input.files[0];
      phase = "confirm";
      refresh();
    };
    panel.onclick = e => {
      const action = (e.target as Element)?.closest("button")?.dataset.update;
      if (action === "file") return panel.querySelector<HTMLInputElement>("[data-update-file]")?.click();
      if (action === "review") phase = "confirm";
      else if (action === "cancel") dismiss();
      else if (action === "check" || action === "stable" || action === "install") return void run(action);
      else return;
      refresh();
    };
  }
  return { badge, body, bind, dismiss, auto: () => run("auto") };
}
