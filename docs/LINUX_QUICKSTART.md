# Craft Flow · GNU/Linux (Ubuntu & Arch Linux) 0.7.0

**[下载 Linux 预览包 · Download Linux ZIP](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0-linux-preview/Craft-Flow-0.7.0-Linux.zip)** · [SHA256.txt](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0-linux-preview/SHA256.txt) · [发布说明 · Release notes](https://github.com/ZSeven-W/craft-flow/releases/tag/v0.7.0-linux-preview)

**0.7.0 工作流广场**　打开「工作流 → 广场」，可离线浏览 13 套内置工作流。新增「游戏装备工厂」「微信表情包工厂」和「AI 电商广告导演」。默认「本地制作」无需 Key 或积分，需 Python 3 和 Pillow 9.1+，短片还需 FFmpeg 和 FFprobe。「AI 生成 · 付费」单独按 API 计费，中断后可用「查找中断任务」复用已校验的完整图片。[素材规格与恢复](https://github.com/ZSeven-W/craft-flow/blob/v0.7.0/docs/FLAGSHIP_WORKFLOWS.md)

点「刷新社区」可另取 6 套在线示例，预览后按需安装并手动运行。点「保存为工作流」可另存模板，收到的 JSON 可在「广场 → 导入」预览。

**Workflow Plaza in 0.7.0** · Open **Workflows → Plaza** for 13 built-in workflows, including Game Gear Foundry, WeChat Sticker Factory and AI Product Ad Director. These three default to **Local**, which uses no key or credits. They need Python 3 and Pillow 9.1+. Video also needs FFmpeg and FFprobe. **AI · Paid API** is billed separately. Use **Find interrupted runs** to reuse verified images. [Inputs and recovery](https://github.com/ZSeven-W/craft-flow/blob/v0.7.0/docs/FLAGSHIP_WORKFLOWS.md)

Choose **Refresh community** to preview six additional online examples. Install and run them manually. Use **Save as workflow** to make a template and **Plaza → Import** to preview shared JSON.

Linux preview for Ubuntu and Arch Linux on Wayland or X11. First sign-in, generation and automatic import still need live testing.

Linux 预览版面向 Ubuntu 和 Arch Linux 的 Wayland 或 X11 桌面。首次登录、生成及自动回传仍待真机验收。

**Upgrading from 0.5.9 or 0.5.10?** Install 0.7.0 manually once. Save your project and finish active downloads. Move the old `craft-flow` folder outside the plugins directory before installing the new ZIP. Keep your project data. Restart only Craft Flow’s **studio** service.

**从 0.5.9 或 0.5.10 升级**　请手动安装一次 0.7.0。先保存工程，等正在下载的文件完成。把旧版 `craft-flow` 文件夹移出插件目录备份，按下方说明手动安装新版 ZIP。保留工程数据，只重启 Craft Flow 的 **studio** 服务。

**Future updates** · After installing the 0.5.11 or later ZIP in the standard folder with the original launch configuration, use **Settings → Check for updates**. Review the version and channel before confirming. **Switch to stable** requires a compatible Linux stable package. This release is a preview.

**后续更新**　将 0.5.11 或更新版本的 ZIP 安装到标准目录并保留原版启动配置后，可点顶栏「设置 → 检查更新」。确认版本和渠道再安装。本版仍属预览版，有兼容的 Linux 正式包时才可切换到正式版。

## Requirements · 环境

- [Antigravity App 2.34.0 or later](https://antigravity.google/docs/mcp-apps/), Node.js 22+ with built-in WebSocket, and Google Chrome, Chromium or Microsoft Edge. Firefox is unsupported. The Flow credits workflow needs no browser extension or API key.
- 使用 Antigravity App 2.34.0 或更新版本、内置 WebSocket 的 Node.js 22 或更新版本，以及 Chrome、Chromium 或 Edge。暂不支持 Firefox。使用 Flow 积分无需浏览器扩展或 API Key。

**Arch Linux** · Install Node.js and Chromium. Optional packages add a folder picker, local media tools and download folder detection.

安装 Node.js 和 Chromium。可选工具用于选择文件夹、本地处理素材和识别下载目录。

```bash
sudo pacman -S nodejs chromium
# Optional · 可选 (KDE: kdialog, GNOME: zenity)
sudo pacman -S kdialog ffmpeg python-pillow xdg-user-dirs
```

**Ubuntu** · Install Node.js 22+ and a supported browser separately. Optional tools are listed below.

请先单独安装 Node.js 22 或更新版本和支持的浏览器。以下是可选工具。

```bash
sudo apt install zenity ffmpeg python3-pil xdg-user-dirs
```

## Install · 安装

1. Save the ZIP and `SHA256.txt` in the same folder. Run `sha256sum --ignore-missing -c SHA256.txt` there. Continue only if `Craft-Flow-0.7.0-Linux.zip` passes.

   将 ZIP 和校验文件保存在同一目录，在该目录运行 `sha256sum --ignore-missing -c SHA256.txt`。确认 Linux 安装包校验通过再继续。
2. Extract the ZIP. Copy the entire `craft-flow` folder to `~/.gemini/config/plugins/`. Check that `~/.gemini/config/plugins/craft-flow/plugin.json` exists.

   解压后把整个 `craft-flow` 文件夹放入 `~/.gemini/config/plugins/`。确认 `plugin.json` 在 `craft-flow` 下，避免多套一层同名目录。
3. Open **Antigravity App → Plugins → Craft Flow (Linux Preview)**. Check that the panel shows version 0.7.0.

   打开 **Antigravity App → Plugins → Craft Flow (Linux Preview)**。在面板中核对版本号为 0.7.0。

## First connection · 首次连接

1. Choose **Sign in to Google Flow**. Craft Flow looks for a browser with local debugging enabled. If none is available, it opens a dedicated browser profile. Sign in yourself, handle any welcome or verification prompts and check the account.

   点「登录 Google Flow」。插件会先查找已开启本机调试的浏览器，找不到时会打开独立的浏览器个人资料。请亲自登录、完成欢迎或验证提示并核对账号。
2. Open one Flow project, select **All media** in Chats and connect it in Craft Flow. Check the image or video quote. Stop before confirming to avoid spending credits.

   打开一个 Flow 项目，在 Chats 中选择「所有媒体」，回到插件连接项目并查看图片或视频报价。只查价时请停在确认前，不消耗积分。
3. For experimental music, use **Audio → Audio Studio → Flow Music** and open a [Flow Music session](https://www.flowmusic.app/session). Music uses separate credits and the cost per request may be unknown.

   试用配乐请在「配音乐 → 音轨工坊 → Flow Music」打开音乐对话。音乐积分单独结算，发送前可能看不到单次费用。

If a single reply lists two to four identifiable tracks, choose one by title and duration in Audio Studio. If no choice appears, check the original chat before sending anything else.

同一条回复出现 2 至 4 首可核对的歌曲时，在音轨工坊按标题和时长选择一首取回。没有看到候选时，请先核对原对话，避免重复提交。

## Troubleshooting · 排查

- **Browser · 浏览器** — If detection fails, set `CRAFT_FLOW_CHROME_PATH` (e.g. `/usr/bin/google-chrome-stable`) or `CRAFT_FLOW_EDGE_PATH` in the plugin environment. 若找不到浏览器，可在插件环境中用对应变量指定可执行文件路径。
- **Privacy · 隐私** — Local Chrome DevTools Protocol (CDP) access allows browser control. Prefer the dedicated profile. To connect your regular Chrome, review `chrome://inspect/#remote-debugging` and approve only expected prompts. Never expose the debugging port to the network. 本机调试允许控制浏览器，建议使用独立个人资料。若连接常用 Chrome，只批准预期的请求，勿对外开放调试端口。
- **Multiple tabs · 多个标签页** — If Craft Flow cannot identify one project, keep only the intended Flow project open and reconnect. 若多个标签页使插件无法确认目标，请只保留要使用的 Flow 项目页，再重新连接。
- **Folder picker · 选择文件夹** — If the picker is missing, install `zenity` or `kdialog`. 如果提示缺少文件夹选择器，请安装其中一个工具。
- **Downloads · 下载** — Version 0.7.0 also checks Snap and Flatpak download locations, including per-user Flatpak installations. Use **Choose folder** to match the actual browser location. Check the original project and the download folder before submitting again. 0.7.0 会检查 Snap 和 Flatpak 的下载位置，包括按用户安装的 Flatpak 浏览器。请用「选择文件夹」对齐实际下载目录。若未取回，先核对原项目和原件，避免重复生成。
- **Captions · 字幕** — Naked-Eye 3D uses system fonts. For Chinese, Japanese or Korean captions, install `fonts-noto-cjk` on Ubuntu or `noto-fonts-cjk` on Arch. The ZIP includes no fonts. 「破框裸眼 3D」使用系统字体，安装包不内置字体。如果中日韩字幕显示为方框，Ubuntu 可安装 `fonts-noto-cjk`，Arch 可安装 `noto-fonts-cjk`。
- **Diagnostics · 自检** — Run `bash ~/.gemini/config/plugins/craft-flow/verify-linux.sh`. Add `--cdp` for a read-only tab check. 执行自检脚本可核对环境，加 `--cdp` 可只读检查已连接的浏览器标签页。

## From source · 从源码安装

From a source checkout, run `npm ci`, `npm run build` and `bash ./install.sh`. Arch users can instead build `packaging/arch/PKGBUILD` locally.

在源码目录依次运行以上三条命令。Arch 用户也可使用仓库内的打包脚本。

```bash
cd packaging/arch
makepkg -si
craft-flow-install
```

After upgrading the Arch package, run `craft-flow-install` again as the desktop user to refresh the plugin in Antigravity.

Arch 系统包升级后，请用日常运行 Antigravity 的普通用户再次执行 `craft-flow-install`，更新该用户的插件。
