# Craft Flow · Windows x64 预览版 0.7.0

[下载 Windows x64 未签名预览包 · Download unsigned ZIP](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0-windows-preview/Craft-Flow-0.7.0-Windows-x64-preview.zip) · [校验值 · Checksums](https://github.com/ZSeven-W/craft-flow/releases/tag/v0.7.0-windows-preview)

**0.7.0 工作流广场**　打开「工作流 → 广场」，可离线浏览 13 套内置工作流。新增「游戏装备工厂」「微信表情包工厂」和「AI 电商广告导演」。默认「本地制作」无需 Key 或积分，需 Python 3 和 Pillow 9.1+，短片还需 FFmpeg 和 FFprobe。「AI 生成 · 付费」单独按 API 计费，中断后可用「查找中断任务」复用已校验的完整图片。[素材规格与恢复](https://github.com/ZSeven-W/craft-flow/blob/v0.7.0/docs/FLAGSHIP_WORKFLOWS.md)

点「刷新社区」可另取 6 套在线示例，预览后按需安装并手动运行。点「保存为工作流」可另存模板，收到的 JSON 可在「广场 → 导入」预览。

**Workflow Plaza in 0.7.0** · Open **Workflows → Plaza** for 13 built-in workflows, including Game Gear Foundry, WeChat Sticker Factory and AI Product Ad Director. These three default to **Local**, which uses no key or credits. They need Python 3 and Pillow 9.1+. Video also needs FFmpeg and FFprobe. **AI · Paid API** is billed separately. Use **Find interrupted runs** to reuse verified images. [Inputs and recovery](https://github.com/ZSeven-W/craft-flow/blob/v0.7.0/docs/FLAGSHIP_WORKFLOWS.md)

Choose **Refresh community** to preview six additional online examples. Install and run them manually. Use **Save as workflow** to make a template and **Plaza → Import** to preview shared JSON.

**Windows 浏览器选择**　Google Flow 和 Flow Music 都能使用普通版 Microsoft Edge，无需另外安装 Chrome、扩展或调试工具。两个浏览器都有时，先把希望使用的普通窗口放在最前面，保持标签页选中、窗口未最小化。没有可用的前台浏览器窗口时优先尝试 Chrome，只装 Edge 时使用 Edge。请勿使用 InPrivate 或无痕窗口。首次使用 Edge 请先核对账号和下载位置，先查价再决定是否生成。

**Windows browser choice** · Google Flow and Flow Music can use a regular Microsoft Edge window without Chrome, an extension or a debugging tool. When both browsers are installed, bring the preferred window to the front and keep the tab selected and unminimized. Without a usable front window, Craft Flow prefers Chrome if installed and otherwise uses Edge. Avoid InPrivate and Incognito. Check the account and download location before requesting a quote.

**[下载机甲示例素材](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0-windows-preview/Craft-Flow-Mecha-Sample.zip)**　解压后打开 **工作流 → 破框裸眼 3D → 本地两张图**，把 `01-sky.jpg` 放进背景，`02-mecha.png` 放进透明前景。保持自动优化边缘和高清选项开启，点击运行即可在本机导出海报和 4 秒视频。需 Python 3、Pillow 9.1+ 和带 libx264 的 FFmpeg。此模式不调用生成 API。只有选择「单图拆层 · API」才会请求单独计费的 Nano Banana 3。

**[Download the two mecha images](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0-windows-preview/Craft-Flow-Mecha-Sample.zip)**. Unzip the sample and open **Workflows → Naked-Eye 3D → Local pair**. Use `01-sky.jpg` as the background and `02-mecha.png` as the transparent foreground. Keep edge protection and HD on and run the pack for a poster and a four-second MP4. Local rendering uses Python 3, Pillow 9.1+ and FFmpeg with libx264. Only single-image extraction calls the separately billed Nano Banana 3 API.

**首次安装 · First install**　先核对 ZIP 的 SHA-256。用资源管理器「全部提取」，将含有 plugin.json 的整个 craft-flow 文件夹复制到下方目录。升级前请把旧文件夹移到插件目录外备份。打开 Antigravity → Customizations → Installed，确认 Craft Flow 已启用。无需管理员权限或运行脚本。两个 Windows 组件未签名，遇到系统拦截请停止，不要关闭安全保护。

Verify the ZIP checksum and extract all files. Back up any previous copy outside the plugins directory. Copy the entire craft-flow folder containing plugin.json to the folder below. Check Antigravity → Customizations → Installed. No administrator rights or shell scripts are needed. Both helpers are unsigned. Stop if blocked and keep security protections on.

`%USERPROFILE%\.gemini\config\plugins\`

**0.7.0 预览版**　第一次使用时，在常用浏览器里亲自选账号、处理官网提示，打开项目的「所有媒体」。提交前请核对 **浏览器设置 → 下载内容 → 位置** 和插件接收位置，尤其要核对盘符。插件只检查目录能否访问，无法自动判断浏览器保存在哪个目录。

**Chrome 159 和繁体中文界面**　查价前请留空输入框。切换模式失败时，可在官网的「指令」列表中手动选择生图或生视频，再回插件查价。不要发送聊天消息。Flow Music 支持官网带 `?t=true` 的对话链接。若对话改变，请先回原对话检查作品，切勿重复发送。

**本机检查与任务**　首次打开面板时，插件会检查浏览器、访问权限、接收目录、视频导入能力及 FFmpeg / FFprobe。可在设置里点「重新检测」。目录可访问不代表它与浏览器下载位置相同。切换账号后，先核对邮箱、积分和项目再查价。

点顶栏「任务」可查看图片、视频和音乐的待取回记录，以及最近 30 条本机导入和异常记录。刷新只读本机数据。点「接管检查」会回到原工程并接手后台检查。

**官网提示出错时**　提交前看到「重试」和错误提示，插件会先停止发送。图片或视频已提交后，即使官网暂时提示出错，插件仍会在原来的 30 分钟内查收，不会点击重试或重新生成。请保持原项目打开，期间不要在同一项目里另发生成请求。只有核对账号、项目并确认唯一的新作品后，插件才会尝试取回原件。若出现多个候选作品、自动检查到期或旧版已暂停，请在提交后 7 天内点「核对作品」。

音乐请选中原对话，点「前往音乐」后连接并检查作品。本机历史只保存工程标识摘要、类型、状态和时间，不保存提示词、邮箱、文件路径或网页地址。

**更新受限**　0.7.0 在 GitHub API 限流时会自动改查同一仓库的发布页。缺少校验信息时会停止。请稍后再试，或按下方说明手动安装对应平台的公开版本。

- **长时间排队**　30 分钟自动检查结束后，仍可在提交后 7 天内从原账号、原工程点「查找已生成的作品」。先核对作品和已下载的原件，不要重新提交。
- **已有配乐**　在浏览器选中原对话，在音轨工坊点「查找对话里的成曲」。核对账号、曲名和时长。只有一首时点「取回这首 MP3」，显示多首候选时点选其中一首。已有背景音乐会保留。取回无需发送新请求。
- **反馈问题**　打开设置，点「复制诊断信息」。检查内容后自行粘贴到 Issue。剪贴板被限制时可手动复制。报告只显示上次检查的环境和状态，不含账号、密钥、路径、提示词或作品名。

**取回提示**　如果下载目录不可用，点「选择文件夹」选中浏览器实际下载位置，再点「查找已生成的作品」。若 60 秒后仍未匹配到原件，先检查工程和下载目录。已有原件可直接拖入，无需重新生成。

**插件内更新**　0.4.5 及更早版本需手动安装一次 0.7.0。已用 0.4.6 至 0.4.8 和 0.5.1 至 0.6.0 预览版可直接点顶栏的「设置」（旧版也可能显示 API 或 Vertex AI）→「检查更新」。打开面板会从 GitHub 检查同平台、同渠道的版本，不发送账号、工程或密钥。确认后才下载。中断时会重试未完成的分段。仍失败时可选「选择 ZIP」，用同版 GitHub 安装包，插件会核对官方摘要。请先保存，等生成和取回结束。安装完成后在 Antigravity 里仅重启 Craft Flow 服务，再打开面板核对版本。旧版保存在用户主目录下的 `.gemini/config/craft-flow-backups/`，工程和设置仍在原处。

**Windows 经典界面**　开启 Flow Agent 时也能连接项目、核对账号。查价前请在官网关闭 Flow Agent。若同时看见普通设置和智能体设置，请等界面切换完成后重新查价。插件会暂停操作，不会自动提交。

> **预览版使用提示**
>
> - **模型**　新版 Chats 展开「所有媒体」或 All media。输入框为空时，插件会尝试切到生图或生视频。点「查看可用模型」，选择官网当前可识别的模型。查价后切换模型要重新查价。已有草稿请先自行处理。
> - **取回**　在原工程点「选择文件夹」，选择浏览器实际下载目录。图片、视频和音乐共用这一设置。插件不修改浏览器设置。需要重置时点「恢复默认」。
> - **后台检查**　有本地工程且面板提示可以关闭时，关闭面板后仍会查收，最长到提交后 30 分钟。保留 Antigravity 插件服务和浏览器中选中的项目页。图片和视频可点「暂停检查」。服务重启后回原工程继续，别重复生成。
> - **进入音乐工作室**　在「配音乐」点「打开 Flow Music」，或在常用浏览器打开 [Flow Music 工作室](https://www.flowmusic.app/session)。看到原对话就直接点「连接当前音乐对话」。只有官网要求时才登录。若打开了其他账号，请先在正确的浏览器个人资料中选中原对话。
> - **免 Key 音乐**　核对账号、模型和余额，准备草稿。接受单次扣点和出歌数量未知后，点「发送一次」。保持原对话选中。出现多首候选时，请选一首取回。已有配乐时新曲存到工程音轨。中断后回原工程检查作品。Windows 的新歌发送和无人值守取回尚待真机验证。

在 Antigravity 里用自己的 Google Flow 账号查价、确认生成，并尝试把原图或视频带回工程。这个流程不需要 Chrome 扩展或 API Key。英文说明见下方。

Windows 11 已用 0.5.1 插件服务在已登录的 Chats 项目提交一张报价 0 积分的图片，约 52 秒后自动导入图层，重启服务后仍可读取。首次登录、付费生成及新视频和新音乐的自动回传仍待实测。 此次未通过面板逐步点击。此前已取回已有视频和音乐。中文查价仍待真机验证。请先在已有项目核对邮箱、余额和报价，无需生成。

## 安装一次

**首次安装时检查**　下载 ZIP 后，把该文件的 SHA-256 与同一发布页的 SHA256.txt 逐字核对。安装前可在已解压的 craft-flow 文件夹打开普通 PowerShell，运行 `./verify-windows.ps1`。自检会在运行组件前核对文件和签名状态。若显示缺少文件、签名异常或系统拦截，请停止。若机构要求签名，请等签名版。

准备好 Windows x64、[Antigravity App 2.34.0 或更新版本](https://antigravity.google/docs/mcp-apps/)、普通版 Google Chrome 或 Microsoft Edge 和一个能使用 [Google Flow](https://flow.google.com/) 的个人 Google 账号。两个应用都用普通权限打开，不要选「以管理员身份运行」。登录、查价和生成需要保持 Chrome 开启。

升级前请等正在下载的文件完成，把旧的 craft-flow 文件夹移到插件目录外备份，保留数据和本机恢复记录。请勿合并两个版本。

1. 在资源管理器里右键点击文件名以 Windows-x64-preview.zip 结尾的安装包，选择「全部提取」。打开解压后的文件夹，找到里面含有 plugin.json 的 craft-flow 文件夹。
2. 按 Win + E 新开一个资源管理器窗口。在地址栏粘贴下面这行，按回车。

   `%USERPROFILE%\.gemini\config\plugins\`

3. 如果路径不存在，先在地址栏输入 %USERPROFILE%，再依次创建缺少的 .gemini、config 和 plugins 文件夹。将整个 craft-flow 文件夹复制到 plugins 里。安装后检查文件位置。

   `%USERPROFILE%\.gemini\config\plugins\craft-flow\plugin.json`

4. 打开 Antigravity，在 Customizations → Installed 中确认 Craft Flow 已启用，打开 Craft Flow，点顶部的「登录 Google Flow」。识别到已连接或已保存的项目后，按钮会显示「Google Flow」。找不到时，检查是否多套了一层同名文件夹。保存工作并等其他任务结束后，可重新打开 Antigravity。

## 第一次连接

- **已有项目**　在浏览器中打开目标账号的 Flow 项目素材库，保持该标签页选中、窗口未最小化。把它放在其他浏览器窗口前面，再回插件点「连接当前项目」。
- **第一次使用**　点「用 Google 账号登录 Flow」。请在浏览器里亲自选账号、完成 Google 验证和「开始使用」提示。如果首页在 Quick Flows，先点「项目」(Projects)。核对官网头像后，若需要空白项目，再回插件点「确认账号并新建项目」。没有收到创建结果时先检查官网，不要重复新建。
- **多个账号**　建议每个账号各用一个浏览器窗口，分别选中对应项目。点「切换账号」→「刷新列表」，选择目标邮箱。没看到时可点「添加账号」，亲自在浏览器中登录。若项目已关，点「在 Chrome 或 Edge 打开」并等待核对。切换后请重新查价。有作品待取回时先处理这笔任务。

## 先查价，不花积分

**多个浏览器窗口**　如果「连接当前项目」没找到窗口，点「选择已打开的项目」，按邮箱和项目名选择。插件只核对各窗口当前选中的 Flow 项目页。同一账号有多个同名项目时，请把目标窗口放在其他浏览器窗口前面，再点「连接当前项目」。

**未核实账号**　请等待「所有媒体」加载完，收起账号面板或设置菜单，点「检查连接」。核实前不会显示作品数量，也不能查价或提交。

**连接已有项目**　新版 Chats 侧栏可以显示与网页标题一致的项目名。若项目主标题重复或名称不一致，插件会停止连接。请确认当前标签页是目标项目的「所有媒体」，保持侧栏展开，等页面加载完成再点「连接当前项目」。

**新版 Chats 界面（0.7.0 预览版）**　展开侧栏，选中「所有媒体」「所有媒體」「全部媒體」或 **All media**。查价时插件会尝试在空白输入框里切换模式。若提示手动选择，请在空白框键入 `/` 并点选 `/image` 或 `/video`，回插件重新查价。无需发送聊天消息。

1. 在面板里核对邮箱、项目名和剩余积分。若提示「未显示余额」，点「检查连接」或在官网查看。选「生图」或「生视频」，输入描述，例如「一只纸船在晨光中的湖面漂过」。
2. 点「查看所需积分」。查价会在官网选择模型和单份输出，不提交生成。只想测试连接，到这里即可停下。
3. 要生成时，核对官网账号、价格和参数，在两分钟内点一次「确认生成」。Google Flow 按该账号结算积分。自动拆层、Omni API 等另用所配置服务的额度，单独计费。只使用 Google Flow 面板可跳过 API 设置。
4. 等到面板提示可以关闭。保持浏览器中的项目窗口打开，选中项目标签页，不要最小化。插件默认使用 Windows「下载」文件夹。如果浏览器下载到其他位置，在面板点「选择文件夹」，选中浏览器实际使用的本地目录即可。点「恢复默认」可清除选择，不会修改浏览器设置。遇到下载确认请自行处理。插件会尝试把原图加入图层，把 MP4 加入时间线。视频导入需要可用的 Windows 媒体组件，或 FFmpeg 和 FFprobe。

## 等待太久或没收到作品

- 点「暂停检查」可暂停查收。看到后台查收提示后，关闭面板也会继续检查，官网任务可能仍在继续。提交后 30 分钟内回到原本地工程，若看到「继续检查并自动取回」，可点它恢复。
- **0.7.0 预览版**　若旧版漏掉了带「。」等标点的作品，保留本机记录，升级后在原工程点「查找已生成的作品」。若提示同名，请点「打开原项目」，按画面核对后下载原件，再点「导入作品」。无需重新生成。
- 提交后 7 天内可点「查找已生成的作品」，在原账号和原项目中核对标题与类型，再选择要取回的原件。查找不消耗积分，不会再次生成。若下载过，请先检查本地工程和下载目录。若标题重复、下载位置不同或已超过 7 天，可在官网下载原件拖入面板。请勿为了找回作品重复提交。
- 本机一次只保留一笔待取回记录。先完成取回，再切换账号或提交下一次生成。如果已手动导入或不再需要找回，点「放弃取回」→「清除本机记录」。这会结束本机跟踪，不会取消官网任务或删除官网作品。想稍后再查时选「保留记录」。

## 隐私和帮助

插件通过 Windows UI Automation 操作Chrome 或 Edge 普通窗口中选中的 Flow 页面。登录和验证在 Google 页面由你完成。不要将密码或验证码发给任何人。提交会把提示词发给 Google Flow。取回时最多 60 秒匹配下载目录里的新文件名。自选下载位置仅保存在本机。

本机为最近最多 10 个账号记录打码邮箱、邮箱摘要和上次项目路径。待取回记录含项目路径、任务状态和用于比对的摘要。这些记录不保存完整邮箱、积分余额、密码、Cookie、提示词或提交授权。点「切换账号」→「忘记」可移除其他账号的项目记录。当前连接用「断开并忘记」。这不会退出 Google 或删除官网作品。

需要排查时参阅 [Windows 验收说明](./WINDOWS_VERIFY.md)。日常使用无需运行诊断脚本。卸载前先备份本地作品，再将 craft-flow 文件夹移出插件目录。另见 [Antigravity 本地插件安装说明](https://antigravity.google/docs/plugins/) 和 [Google Flow 使用条件](https://support.google.com/flow/answer/16353333)。

## English · Windows x64 preview

**0.7.0 preview** · Choose your account in a regular browser window, complete any welcome prompts and open All media in the project. Compare **Browser Settings → Downloads → Location** with the import folder before confirming. Check the drive as well as the name. The plugin checks folder access. It cannot determine where your browser actually saves files.

**Chrome 159 and Traditional Chinese** · Leave the composer empty before checking a price. If mode selection fails, choose the image or video command in Flow, then return to the panel without sending a message. Flow Music accepts conversation links ending in `?t=true`. If the chat changes, check the original conversation before sending anything else.

**Checks and tasks**　On startup, Craft Flow checks the browser, permissions, the receiving folder, video import and FFmpeg / FFprobe. Use **Re-check** in Settings. Compare the folder with your browser’s actual download location even when access is available. After switching accounts, verify the email, credits and project before checking a price.

Open **Tasks** for pending images, videos and music, plus the last 30 local import and error events. Refresh reads local records only. **Take over** switches to the original project and takes over background checks.

**If Flow shows an error**　Before submission, an error with **Try again** blocks a new send. Once an image or video is submitted, checks continue for up to 30 minutes from the original submission, even if that message appears. Craft Flow never clicks **Try again** or resubmits. Keep the original project open and avoid starting another generation in it. Automatic import requires the same account, the same project and a single matching new result. If several results appear, checks expire or an earlier version paused the task, use **Review** within 7 days of submission.

For music, select the original chat, choose **Open music**, reconnect and check the track. History stores only a hashed project identifier, media type, status and time.

**Update limits**　If GitHub limits API requests, 0.7.0 checks this repository’s release page. Missing verification data stops installation. Retry later or follow the manual steps below for your platform.

- **Delayed results** · Automatic checks stop after 30 minutes. Use the same account and project to find completed work for 7 days after submission. Check existing downloads before trying another import.
- **Existing music** · Select the original chat in your browser. Use **Find existing track** in the audio panel. Check the profile, title and duration. Choose **Import this MP3** for one match or select one track from the list. This preserves existing background music and submits no generation request.
- **Troubleshooting** · Use **Settings → Copy diagnostics**. Review the report before sharing. If copying is blocked, select the displayed text manually. It includes the last environment and connection checks and excludes account details, paths, prompts, titles and keys.


**Recover a download** · If the folder is unavailable, use **Choose folder** to select your browser’s actual download location, then **Find completed work**. If no match arrives within 60 seconds, check the project and the folder. Drop an existing original into the panel without generating again.

**In-panel updates** · If you have 0.4.5 or earlier, install this preview manually. From previews 0.4.6–0.4.8 or 0.5.1–0.6.0, use **Settings** (labeled **API** or **Vertex AI** in some earlier builds) → **Check for updates**. Opening the panel checks GitHub for your platform and channel without sending accounts, projects or keys. Save changes and wait for generation and imports to finish. Confirm to download and verify the package. Interrupted downloads retry missing parts. Use **Choose ZIP** with the matching GitHub package if needed. Its digest must match the release. Restart just the Craft Flow service in Antigravity and reopen the panel to verify the version. The previous folder stays under `.gemini/config/craft-flow-backups/` in your home directory. Projects and settings stay in place.

**Windows classic layout** · You can connect and check your account with Flow Agent on. Turn it off in Flow before requesting a quote. If both generation settings and Agent settings appear, Craft Flow stops before submitting. Wait for the controls to settle and request a new quote.

> **Preview tips** · Keep All media open and the composer empty. Use **Check available models** and request a new quote whenever you change models. **Choose folder** sets the browser download location Craft Flow monitors for images, videos and music. It leaves browser settings untouched.
>
> When the panel says it is safe to close, checks can continue in the original project for up to 30 minutes after submission. Keep the plugin service running and the original browser tab selected. For images and video, choose **Pause checks** to stop. After a restart, resume in the original project.
>
> In Audio Studio, choose **Open Flow Music** or visit the [studio](https://www.flowmusic.app/session) in your regular browser profile. If the chat is already visible, choose **Connect current music chat**. Sign in only if prompted.
>
> Check the account, model and balance. Prepare a draft and send once only if you accept the unknown music credit cost and song count. If multiple tracks appear, choose one. Craft Flow fills an empty music slot or saves the track in Project tracks if a soundtrack already exists. Reconnect to check a delayed result without sending again. Sending a new request on Windows and collecting it unattended still need device testing.


On Windows 11, the 0.5.1 plugin service submitted one image quoted at zero credits in a signed-in Chats project. It imported the image as a layer in about 52 seconds and reopened it after a service restart. First sign-in, paid generation and automatic return of newly generated videos and music still need device testing. This test used the plugin service directly. Earlier previews imported existing video and music. Chinese quotes still need testing. Check the account and both prices before confirming any request.

Use [Antigravity App 2.34.0 or later](https://antigravity.google/docs/mcp-apps/) and regular Google Chrome or Microsoft Edge with standard user privileges. You need a personal Google account with [access to Flow](https://support.google.com/flow/answer/16353333?hl=en). No Chrome extension or API key is required for this workflow.

1. Wait for active downloads to finish. Back up the old craft-flow folder outside the plugins directory and keep your data and recovery records. Keep the two versions separate.
2. In File Explorer, right-click the Windows x64 preview ZIP and select Extract All. Copy the entire craft-flow folder containing plugin.json into the following directory. Create any missing folders under %USERPROFILE% first.

   `%USERPROFILE%\.gemini\config\plugins\`

3. Check Customizations → Installed, then open Craft Flow and choose Sign in to Google Flow. Once Craft Flow recognizes your project, the button reads Google Flow. Bring your existing Flow project’s library to the front of your browser and choose Connect current project. Otherwise, choose Sign in to Flow with Google. Complete verification and any welcome prompts yourself. If the home page opens on Quick Flows, select Projects. Check the avatar before choosing Confirm account and create project. If the result is unclear, check Flow before creating another project.
4. Keep the project tab selected and the window open without minimizing it. For multiple accounts, select each project in its own browser window. Choose Switch account → Refresh list, or Add account to sign in yourself. Check the price again after switching.
5. Check your email, project and balance. For an unknown balance, use Check connection or check Flow directly. Enter a prompt and choose Check credits. This selects the model and one output. Stop here to test without spending credits.
6. To generate, verify the account, cost and settings, then choose Confirm generation once within two minutes. Google Flow charges the selected account. Optional services such as automatic layer extraction and Omni API are billed separately.
7. Keep the panel open until background checks are confirmed. Craft Flow defaults to Windows Downloads. If your browser saves elsewhere, select **Choose folder** and pick that local folder. **Reset to default** clears the preference without changing browser settings. Craft Flow tries to import images as layers and videos as timeline clips. Video import requires working Windows media components or FFmpeg and FFprobe.

**Multiple browser windows** · If **Connect current project** cannot find your project, select **Choose an open project** and check the email and project name. Only the selected Flow tab in each unminimized window is checked. If one account has two projects with the same name, bring the intended window to the front and choose **Connect current project**.

**Account not verified** · Wait for All media to load, close any account or settings menu in Flow, then select **Check connection**. Media counts, price checks and generation stay unavailable until the account is verified.

**Connect an existing project** · In Chats, the sidebar may repeat the project name from the page title. If there are multiple project headings or the names differ, Craft Flow stops. Expand the sidebar, select **All media** in the intended project and wait for the page to load before connecting.

**Chats layout (0.7.0 preview)** · In the sidebar, select **All media** (所有媒体, 所有媒體 or 全部媒體). Craft Flow tries to select the requested mode in an empty composer. If prompted, type `/`, click `/image` or `/video` and return to Craft Flow to check the price. Leave existing drafts intact.

### Recover a delayed result

- Use Pause checks to stop tracking. Wait for background confirmation before closing the panel. Within 30 minutes of submission, return to the same local project and choose Resume and import if available.
- **0.7.0 preview** · If an earlier version missed a title containing punctuation, keep the local record and choose **Find completed work** in the original project after upgrading. For duplicate names, choose **Open original project**, check the preview, download the right original and choose **Import media**. No need to generate again.
- For up to 7 days after submission, choose Find completed work to check the original account and project. Searching costs no credits and never submits a new job. Check the title and media type before importing. If a download was attempted, check your project and download folder first. If import fails, download the original and drag it into the panel. Never regenerate to recover a download.
- Resolve the one pending import before switching accounts or generating again. To end tracking after a manual import, choose Stop recovery → Clear local record. This leaves the job and existing work on Flow intact. Choose Keep record to check later.

The bundled helper uses Windows UI Automation with visible Flow controls. Sign in only on Google’s page. When you submit, Flow receives your prompt. Imports check new filenames in the chosen download folder for up to 60 seconds. The folder preference stays on this PC. The local account list keeps a masked address, email hash and project path for up to 10 recent accounts. Recovery keeps the project path, status and comparison hashes. These records omit passwords, cookies, full addresses, balances, prompts and approvals. Forgetting a connection leaves Google projects intact.

To uninstall, back up your work and move the plugin folder out of the plugins directory. For optional checks, see [Windows verification](./WINDOWS_VERIFY.md).

Craft Flow 是独立插件，与 Google 无隶属关系。Craft Flow is an independent plugin unaffiliated with Google.
