# Windows x64 预览版验收 · Windows x64 preview verification

**0.7.0 · Edge 复测**　用普通 Edge 打开现有项目的「所有媒体」，保持窗口未最小化。运行 `.\verify-windows.ps1 -Flow`，核对 `Browser edge`，在插件中连接并分别查看图片和视频报价，到报价为止。若有现成音乐对话，选中后单独运行 `.\verify-windows.ps1 -Music`。无需发送、生成或下载。只装 Edge、双浏览器和 InPrivate 排除请分开记录。没有测试环境的项目标为未测。

**Edge check** · Keep All media selected in a regular Edge window. Run `.\verify-windows.ps1 -Flow` and look for `Browser edge`. Connect and request both quotes without submitting. Optionally select an existing music chat and run `.\verify-windows.ps1 -Music` separately. Report Edge-only, dual-browser and private window checks separately.

本清单供测试人员使用。首次安装请按照[快速上手](./WINDOWS_QUICKSTART.md)复制插件文件夹。两个 Windows 组件尚未签名。若 Windows 或单位策略阻止运行，请记录提示并停止，保持安全保护开启。

## 0.7.0 预览版复测

先在「AI 电商广告导演」选择「本地制作」，用一张测试商品图导出 8 秒有声竖片并在时间线播放。检查「游戏装备工厂」和「微信表情包工厂」默认也选中「本地制作」。无需填写密钥或提交付费生成。

在「广场」核对 13 套内置工作流，点「刷新社区」检查 6 套在线示例。安装「原图与成片对比」，用两张测试图在本机运行，再另存模板并导入预览，确认未带入个人路径且未自动运行。记录 FFmpeg 与 FFprobe 检测结果。

在简体中文项目中切到「所有媒体」，确认输入框提示以「直接撰写提示词」结尾。连接当前项目，核对账号和积分。分别查看生图和视频报价，停在确认前，无需生成。可用下文的 -Flow 自检核对 ChatBox 为 1。

将现有项目的「所有媒体」留在一个未最小化的浏览器窗口中，把另一个普通网页窗口置前。若「连接当前项目」未找到项目，点「选择已打开的项目」，核对邮箱和项目名后连接。打开「切换账号」再返回，确认账号、项目名、作品数和积分一致。核实账号前不应显示错误的零计数，也不应允许查价。

**[下载机甲示例素材](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0-windows-preview/Craft-Flow-Mecha-Sample.zip)**　解压后打开 **工作流 → 破框裸眼 3D → 本地两张图**，把 `01-sky.jpg` 放进背景，`02-mecha.png` 放进透明前景。保持自动优化边缘和高清选项开启，点击运行即可在本机导出海报和 4 秒视频。需 Python 3、Pillow 9.1+ 和带 libx264 的 FFmpeg。此模式不调用生成 API。只有选择「单图拆层 · API」才会请求单独计费的 Nano Banana 3。

确认两个文件都已预览，本地渲染后重新打开工程，核对背景、前景、海报和 30 fps 的 MP4。使用这组素材时默认导出为 1080 × 1440。

### 网页兼容性回归

在 Chrome 159 繁体中文界面中，打开原项目的「所有媒體」，检查账号与余额。输入框留空，分别查看图片和视频报价。确认切换模式后不再出现 `CONTROL`，并核对模型、显示比例及每次所需点数。到报价为止，不提交生成。Flow Music 可在原对话链接自带 `?t=true` 时检查连接，无需发送。新控件已做模拟测试，仍待真实页面复测。

## 0.5.1 预览版验收

Windows 11 已用 0.5.1 插件服务在已登录的 Chats 项目提交一张报价 0 积分的图片，约 52 秒后自动导入图层，重启服务后仍可读取。首次登录、付费生成及新视频和新音乐的自动回传仍待实测。 本次在隔离工程直接调用插件服务，未逐步点击面板。重开工程后，唯一的 2720 × 1530 图层与原图摘要相同，待取回任务为零。官网临时报错的恢复逻辑另用模拟测试覆盖。

打开「任务」核对待取回和已保存记录。在同一个账号和项目里只进行一次生成。已确认提交后若看到官网报错，保持原页打开，切勿点击重试。自动检查从原提交时间起最多持续 30 分钟。

## 0.4.8 预览版验收

0.4.8 预览版已在 Windows 11 上从原对话取回一首 35.184 秒的 MP3，重开工程后仍是时间线背景音乐。本次用的是已有作品，未发送新请求。

1. 在普通 PowerShell 里运行 `.\verify-windows.ps1 -RequireSigned`。未签名测试包应在启动程序前拒绝运行。普通自检应显示 unsigned 警告，并分别检查 UI Automation 和 Media Foundation。
2. 在浏览器确认实际下载盘符。用一个已知作品检查导入，核对图层、片段时长或背景音乐。断开自选磁盘后，插件应在点击官网生成按钮前停止。不要为复测重复提交。
3. 在设置中复制诊断信息，检查是否只包含版本、环境、连接、目录类型和恢复状态，再决定是否分享。不要发送账号、工程链接、文件路径或凭据。

## 下载与取回复测

- 已选的下载目录不可用时，确认插件提示重新选择文件夹，且本次未发起下载。
- 已请求下载但 60 秒内没有匹配的文件时，先核对工程和浏览器的实际下载位置。有文件时直接拖入，别重复下载。
- 两种情况都应保留原任务。超过 30 分钟后，在原工程、原账号、原项目点「查找已生成的作品」。核对标题、图层数量和尺寸，分别记录查找、下载和导入结果。不要为测试超时再次生成。

## 不花积分的检查

1. 在 Windows x64 中以普通权限打开 Antigravity App 2.34.0 或更新版本和普通 浏览器，确认 Craft Flow 出现在插件列表中。点顶部的「登录 Google Flow」打开面板，识别到项目后检查按钮是否显示「Google Flow」。截图前遮住邮箱、项目和作品。
2. 首次使用时，点「用 Google 账号登录 Flow」，由本人在浏览器中完成登录、验证和首次提示，确认登录本身没有创建项目。已有项目时，把目标账号的 Flow 项目素材库放到最前面，保持窗口未最小化。回到插件点「连接当前项目」，对比官网头像下的邮箱和余额。若需新项目，须由本人确认并只新建一次。无法核实账号时不要提交。没有余额读数时，应显示「未显示余额」，不能把未知值显示成 0。
3. 写一条测试提示词，分别在生图和生视频模式查看价格。核对官网的账号、项目、模式、数量和积分。确认官网没有新增任务。不要点「确认生成」。
4. 有第二个 Gmail 时，在另一个普通浏览器窗口选中它的 Flow 项目。回插件切换账号，核对邮箱、项目和余额，确认旧报价已清空。再次打开面板检查连接。若只有一个账号，记录此项未测。
5. 有可用样片时，尝试将已下载的原图和 MP4 分别拖入面板，核对图层显示和时间线播放。把手动导入和自动回传的结果分开记录。

### 复测 Chrome 158 和 159 的项目识别

请用插件文件夹里**同一版本**的 `verify-windows.ps1` 和 `dist/windows/flow-ui.exe`。如果首页停在 Quick Flows，选「项目」(Projects)。先打开已有图片或视频的项目，即使素材按「今天」等日期分组，也应显示正确的项目名。旧版应显示 `Heading 1`，允许出现日期标题。查价前关闭 Flow Agent。新版英文界面请停在 **All media**，保持侧栏展开。自检应显示 `DocumentTitle 1`、`MediaHeading 1` 和 `ChatsLink 1`。没有项目主标题时显示 `Heading 0`。侧栏显示项目名时应为 `Heading 1`，并且名称须与网页标题中的项目名一致。主标题重复或名称不一致时，检查会停止。空白聊天区会显示 `ChatBox 1` 和 `Prompt 0`，图片或视频直接模式会显示 `DirectBox 1` 和 `Prompt 1`。在插件内分别查价，看到报价就停。如果提示手动选择模式，请在官网空输入框键入 `/`，点选 `/image` 或 `/video`，不要按回车。返回插件重新查价。若失败，请只提供版本、失败步骤和脱敏后的诊断结果。

**经典界面中的 Flow Agent**　打开侧栏或底部的 Flow Agent 后运行 `-Flow`。看到 `AgentSettings 1` 和 `Turn off Flow Agent` 即表示已识别项目。此时允许底部输入框隐藏，显示 `Prompt 0`。关闭 Flow Agent 再运行一次，应显示 `DirectSettings 1` 和 `Prompt 1`。两种设置同时出现时，自检应停止。等页面稳定后重新检查。

## 音乐控件只读检查

在常用浏览器里打开 [Flow Music 工作室](https://www.flowmusic.app/session)，按官网提示登录。确认原对话和曲库已加载，保持这个标签页选中，窗口未最小化。用 0.7.0 预览包里的 `.\verify-windows.ps1 -Music` 单独检查。Profile、Composer、Producer 和 Settings 各显示 1 表示四项控件可见。它不会打开设置、填写草稿、发送或下载。没有已登录的对话时可跳过此项。

In the 0.7.0 preview, open the [studio](https://www.flowmusic.app/session) in a regular browser window, wait for the original chat and library to load and run `.\verify-windows.ps1 -Music`. A count of 1 for each control verifies visibility only. It never opens menus, writes a draft, sends or downloads.

## 可选诊断

在资源管理器打开已安装的 craft-flow 文件夹。在此目录打开 PowerShell，使用普通权限。请先确认文件来源可信。若系统或单位策略限制运行，请停止，记录错误并反馈。不要绕过执行策略或关闭安全保护。

默认诊断只做离线检查。

```powershell
.\verify-windows.ps1
```

需要检查已打开的 Flow 项目时，先在普通浏览器里把该项目素材库置前，再回到 PowerShell 运行下面的命令。它只核对当前项目，不创建项目、不生成，也不消耗积分。

```powershell
.\verify-windows.ps1 -Flow
```

自检通过只表示相应组件可以运行。还需在插件面板核实真实账号、报价、提交和取回行为。

## 单独确认后才测试生成

仅当账号本人明确同意本次测试和预算，且面板与官网的价格和参数一致时，才确认生成。每项只提交一次。优先在报价为 0 积分时验证图片回传。视频测试请单独核对积分上限、时间线播放和声音。核对生成后的实际扣点。

有待取回作品时，确认无法直接切换账号或再次提交。关闭面板，提交后 30 分钟内回到同一工程恢复检查。若错过自动检查期，在提交后 7 天内从原账号和原项目查找。确认恢复没有再次提交。测试放弃取回时先选「保留记录」，验证可以继续查找。仅在已备份原件且本人不再需要跟踪时才清除本机记录，清除后官网作品仍应保留。网页状态不明时先查看官网，不要重试生成。

请记录插件、Windows、浏览器、Antigravity 的版本，以及操作步骤、预期结果、实际结果、首次出错位置和是否扣点。请不要附带密码、验证码、Cookie、API Key、完整邮箱、项目链接或敏感作品。区分真实等待和人为延后检查。

## English

**0.7.0 retest**

In **AI Product Ad Director**, choose **Local** and use a test photo to export an eight-second vertical video with sound. Play it on the timeline. Check that Game Gear Foundry and WeChat Sticker Factory also default to **Local**. No API key or paid generation is needed.

Check the 13 bundled workflows and choose **Refresh community** for six online examples. Install **Before & After**, run it with two test photos, then save and preview the shared template. Confirm it contains no personal paths and does not run on import. Record FFmpeg and FFprobe availability.

In a Simplified Chinese project, select **All media** and look for a prompt ending in “直接撰写提示词”. The -Flow check below should report ChatBox 1 before you switch modes. Connect, check the account and balance, then request one image quote and one video quote. Stop before confirming either generation.

Keep All media selected in an unminimized browser window and bring a separate non-Flow window to the front. If **Connect current project** fails, select **Choose an open project**. Confirm the email and title, connect, open **Switch account**, and return. Check that the account, project, counts and balance match. An unverified account should show neither media counts nor an active quote button.

**[Download the two mecha images](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0-windows-preview/Craft-Flow-Mecha-Sample.zip)**. Unzip the sample and open **Workflows → Naked-Eye 3D → Local pair**. Use `01-sky.jpg` as the background and `02-mecha.png` as the transparent foreground. Keep edge protection and HD on and run the pack for a poster and a four-second MP4. Local rendering uses Python 3, Pillow 9.1+ and FFmpeg with libx264. Only single-image extraction calls the separately billed Nano Banana 3 API. Reopen the project and check the two layers, poster and 1080 × 1440 MP4 at 30 fps.

In Chrome 159 with Traditional Chinese controls, open All media and check the account balance. Request one image quote and one video quote. Check the model, aspect ratio and cost for each mode and report any `CONTROL` error. Leave the composer empty. Check Flow Music with a conversation URL ending in `?t=true`. Stop before sending anything. These changes have been tested with simulated controls and still need confirmation on live pages.

On Windows 11, the 0.5.1 plugin service submitted one image quoted at zero credits in a signed-in Chats project. It imported the image as a layer in about 52 seconds and reopened it after a service restart. First sign-in, paid generation and automatic return of newly generated videos and music still need device testing. The service ran in isolation without panel clicks. After restart the project had one 2720 × 1530 layer with the original checksum and no pending tasks. A separate simulation covered temporary site errors after submission. Keep the original project open, check **Tasks** and avoid retrying during the 30-minute window.

The 0.4.8 preview imported an existing 35.184-second MP3 on Windows 11. It remained the background track after reopening the project. No new music was requested.

Distinguish an unavailable download folder from a 60-second timeout. Check the project and the browser’s actual download folder before requesting another download. Both cases should retain the original job. Confirm that finding the work, downloading it and importing the layer each succeeded separately. Never resubmit to test recovery.

For Chrome 158 and 159, use the script and helper from the same ZIP. Switch from Quick Flows to Projects and open a project containing date groups. In the classic layout expect `Heading 1` and turn Flow Agent off. In the English Chats layout, open **All media** with the sidebar expanded. Expect `DocumentTitle 1`, `MediaHeading 1` and `ChatsLink 1`. Expect `Heading 0` without a project heading, or `Heading 1` when the sidebar heading matches the project name in the page title exactly. Duplicate or mismatched project headings fail the check. In chat, expect `Prompt 0`. Direct mode should show `DirectBox 1` and `Prompt 1`. Check both prices in the panel. If prompted, type `/` in the empty web composer and click `/image` or `/video` without sending. Return to the panel and stop at the quote. Do not share email addresses, project URLs or credentials.

**Classic Flow Agent** · With the side panel or bottom toggle active, expect `AgentSettings 1` and `Turn off Flow Agent`. The bottom toggle may hide the prompt (`Prompt 0`). Turn Agent off and check for `DirectSettings 1` and `Prompt 1` before requesting a quote. If both types of settings are visible, the diagnostic stops. Wait and check again.

This optional test plan follows the [Windows quick start](./WINDOWS_QUICKSTART.md). Both Windows helpers are unsigned. On Windows 11 with Chrome 158, we checked a signed-in project, account and balance display, mode switching and both image and video quotes. On Windows 11, 0.4.7 recovered an earlier image into a layer and imported an existing 8.043-second clip to the timeline after the import folder matched Chrome.

- Check plugin discovery and panel startup with Antigravity App 2.34.0 or later and regular Chrome or Edge under a standard Windows x64 account. On first sign-in, complete verification yourself and check that signing in alone creates no project. Use an existing project if possible. Only the account owner should confirm creation of a new one. Compare the account, balance and project with Flow. Missing credits must stay unknown.
- Check both image and video prices without confirming. Verify no submission. If two accounts are available, switch between projects in separate windows. Verify the old quote is gone. Record manual file import separately from automatic retrieval.
- From the installed craft-flow folder, use the first PowerShell command above for offline checks. The second checks only the existing Flow project, without creating or generating anything. If local policy blocks execution, stop. Keep security protections enabled.
- Only test generation with the account owner’s explicit approval and budget. Confirm once per approved item. Check actual credit usage, image layers and timeline playback including audio. If uncertain, check Flow first.
- While an import is pending, check that account switching and another submission are blocked. Reopen the same project within 30 minutes of submission to check recovery. For up to 7 days, check the original project for results without resubmitting. Verify Keep record preserves recovery. Only clear the record after saving the result and checking that the owner no longer needs tracking. Verify the work remains on Flow.
- Record versions, observed behavior, whether credits were spent and the first failing step. Redact identity, credentials, project links and private media. Label simulated delays separately from real queue time.
