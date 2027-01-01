# Craft Flow · Mac 版快速上手

**0.7.0 工作流广场**　打开「工作流 → 广场」，可离线浏览 13 套内置工作流。新增「游戏装备工厂」「微信表情包工厂」和「AI 电商广告导演」。默认「本地制作」无需 Key 或积分，需 Python 3 和 Pillow 9.1+，短片还需 FFmpeg 和 FFprobe。「AI 生成 · 付费」单独按 API 计费，中断后可用「查找中断任务」复用已校验的完整图片。[素材规格与恢复](https://github.com/ZSeven-W/craft-flow/blob/v0.7.0/docs/FLAGSHIP_WORKFLOWS.md)

点「刷新社区」可另取 6 套在线示例，预览后按需安装并手动运行。点「保存为工作流」可另存模板，收到的 JSON 可在「广场 → 导入」预览。

**Workflow Plaza in 0.7.0** · Open **Workflows → Plaza** for 13 built-in workflows, including Game Gear Foundry, WeChat Sticker Factory and AI Product Ad Director. These three default to **Local**, which uses no key or credits. They need Python 3 and Pillow 9.1+. Video also needs FFmpeg and FFprobe. **AI · Paid API** is billed separately. Use **Find interrupted runs** to reuse verified images. [Inputs and recovery](https://github.com/ZSeven-W/craft-flow/blob/v0.7.0/docs/FLAGSHIP_WORKFLOWS.md)

Choose **Refresh community** to preview six additional online examples. Install and run them manually. Use **Save as workflow** to make a template and **Plaza → Import** to preview shared JSON.

**Mac 浏览器选择**　Google Flow 面板默认使用 Chrome。也可以选择实验性的 Ego-lite（需 `ego-browser`，使用独立的 Craft Flow 工作区，支持 Flow 和 Flow Music）或 Edge（需另装 `agent-browser`，仅用于图片和视频）。Edge 可使用独立的浏览器配置或已启用的本机调试连接。请在实际打开的窗口核对账号。切换前完成待取回任务并断开连接，切换后重新查价。

**Mac browser options** · Chrome is the default. The Google Flow panel also offers experimental support for Ego-lite with `ego-browser` (dedicated Craft Flow workspace, supports both Flow and Flow Music) and Edge with `agent-browser` (separate profile or existing local debugging connection, images and videos only). Check the signed-in account in that window. Finish pending imports and disconnect before switching, then request a new quote.

**[下载机甲示例素材](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-Mecha-Sample.zip)**　解压后打开 **工作流 → 破框裸眼 3D → 本地两张图**，把 `01-sky.jpg` 放进背景，`02-mecha.png` 放进透明前景。保持自动优化边缘和高清选项开启，点击运行即可在本机导出海报和 4 秒视频。需 Python 3、Pillow 9.1+ 和带 libx264 的 FFmpeg。此模式不调用生成 API。只有选择「单图拆层 · API」才会请求单独计费的 Nano Banana 3。

**[Download the two mecha images](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-Mecha-Sample.zip)**. Unzip the sample and open **Workflows → Naked-Eye 3D → Local pair**. Use `01-sky.jpg` as the background and `02-mecha.png` as the transparent foreground. Keep edge protection and HD on and run the pack for a poster and a four-second MP4. Local rendering uses Python 3, Pillow 9.1+ and FFmpeg with libx264. Only single-image extraction calls the separately billed Nano Banana 3 API.

**0.7.0 正式版 · 默认 Chrome 路径**　第一次使用时，在常用 Chrome 里亲自选账号、处理官网提示，打开项目的「所有媒体」。提交前请核对 **Chrome 设置 → 下载内容 → 位置** 和插件接收位置，请区分同名的本机和外置卷文件夹。插件只检查目录能否访问，无法自动判断 Chrome 保存在哪个目录。

**Chrome 159 和繁体中文界面**　查价前请留空输入框。切换模式失败时，可在官网的「指令」列表中手动选择生图或生视频，再回插件查价。不要发送聊天消息。Flow Music 支持官网带 `?t=true` 的对话链接。若对话改变，请先回原对话检查作品，切勿重复发送。

**本机检查与任务**　首次打开面板时，插件会检查 Chrome、访问权限、接收目录、视频导入能力及 FFmpeg / FFprobe。可在设置里点「重新检测」。目录可访问不代表它与 Chrome 下载位置相同。切换账号后，先核对邮箱、积分和项目再查价。

点顶栏「任务」可查看图片、视频和音乐的待取回记录，以及最近 30 条本机导入和异常记录。刷新只读本机数据。点「接管检查」会回到原工程并接手后台检查。

**官网提示出错时**　提交前看到「重试」和错误提示，插件会先停止发送。图片或视频已提交后，即使官网暂时提示出错，插件仍会在原来的 30 分钟内查收，不会点击重试或重新生成。请保持原项目打开，期间不要在同一项目里另发生成请求。只有核对账号、项目并确认唯一的新作品后，插件才会尝试取回原件。若出现多个候选作品、自动检查到期或旧版已暂停，请在提交后 7 天内点「核对作品」。

音乐请选中原对话，点「前往音乐」后连接并检查作品。本机历史只保存工程标识摘要、类型、状态和时间，不保存提示词、邮箱、文件路径或网页地址。

**版本切换**　部分 Mac 预览版提供「切换到正式版」按钮。在设置中检查正式版，核对目标版本后确认安装。不会降级。旧预览版看不到按钮时，按下方手动升级说明操作。

**更新受限**　0.7.0 在 GitHub API 限流时会自动改查同一仓库的发布页。缺少校验信息时会停止。请稍后再试，或按下方说明手动安装对应平台的公开版本。

- **长时间排队**　30 分钟自动检查结束后，仍可在提交后 7 天内从原账号、原工程点「查找已生成的作品」。先核对作品和已下载的原件，不要重新提交。
- **已有配乐**　在 Chrome 或 Ego-lite 的 Craft Flow 工作区选中原对话，在音轨工坊点「查找对话里的成曲」。核对账号、曲名和时长。只有一首时点「取回这首 MP3」，显示多首候选时点选其中一首。已有背景音乐会保留。取回无需发送新请求。
- **反馈问题**　打开设置，点「复制诊断信息」。检查内容后自行粘贴到 Issue。剪贴板被限制时可手动复制。报告只显示上次检查的环境和状态，不含账号、密钥、路径、提示词或作品名。

**取回提示**　如果下载目录不可用，点「选择文件夹」选中 Chrome 实际下载位置，再点「查找已生成的作品」。若 60 秒后仍未匹配到原件，先检查工程和下载目录。已有原件可直接拖入，无需重新生成。

**Mac 升级到 0.7.0**　0.5.0 至 0.6.0 正式版请在「设置 → 检查更新」升级。从 0.3.6 或 0.4.x 预览版升级，请手动安装一次正式版 ZIP。旧预览版只检查预览渠道。保存工程，等生成和取回完成，将旧的 `craft-flow` 文件夹移到插件目录外备份，再放入新版。保留插件数据目录，勿合并文件夹。只重启 Craft Flow 的 **studio** 服务，重新打开面板。以后可在「设置 → 检查更新」获取 Mac 正式版。

> **使用提示**
>
> - **模型**　新版 Chats 展开「所有媒体」或 All media。输入框为空时，插件会尝试切到生图或生视频。点「查看可用模型」，选择官网当前可识别的模型。查价后切换模型要重新查价。已有草稿请先自行处理。
> - **取回**　在原工程点「选择文件夹」，选择 Chrome 实际下载目录。图片、视频和音乐共用这一设置。插件不修改 Chrome。需要重置时点「恢复默认」。
> - **后台检查**　有本地工程且面板提示可以关闭时，关闭面板后仍会查收，最长到提交后 30 分钟。保留 Antigravity 插件服务和选中的 Chrome 项目页。图片和视频可点「暂停检查」。服务重启后回原工程继续，别重复生成。
> - **进入音乐工作室**　在「配音乐」点「打开 Flow Music」，或在常用 Chrome 打开 [Flow Music 工作室](https://www.flowmusic.app/session)。看到原对话就直接点「连接当前音乐对话」。只有官网要求时才登录。若打开了其他账号，请先在正确的 Chrome 个人资料中选中原对话。
> - **免 Key 音乐**　核对账号、模型和余额，准备草稿。接受单次扣点和出歌数量未知后，点「发送一次」。保持原对话选中。出现多首候选时，请选一首取回。已有配乐时新曲存到工程音轨。中断后回原工程检查作品。

在 Antigravity 里用自己的 Google Flow 积分生图、生视频。首次在常用 Chrome 登录，之后在插件里查价、确认生成和取回作品。这条路径无需 API Key、Chrome 扩展或单独安装 Node.js。官网改版或权限受限时，可从 Google Flow 下载原件，拖入插件。

English instructions are in the “English · Mac quick start” section below.

使用默认连接方式时，请准备好 Mac 上的 Antigravity App 2.34.0 或更新版本、普通 Google Chrome 和[可使用 Google Flow 的个人 Google 账号](https://support.google.com/flow/answer/16353333)。Google 要求年满 18 岁、完成年龄验证且所在地区受支持。部分功能还需 Google AI 订阅。

## 安装一次

下载 [Mac 正式版 0.7.0](https://github.com/ZSeven-W/craft-flow/releases/tag/v0.7.0)，选择文件名以 `-Mac.zip` 结尾的安装包。

升级前请等正在下载的文件完成，把旧的 craft-flow 文件夹移到插件目录外备份，保留数据和本机恢复记录。请勿合并两个版本。

1. 双击 Mac 版 ZIP 解压。找到包含 plugin.json 的 craft-flow 文件夹，保留这个访达窗口。
2. 在访达按 ⌘N 新开窗口，再按 ⇧⌘G 打开「前往文件夹」。复制下面这一行，粘贴并按回车。

       ~/.gemini/config/plugins/

3. 若找不到目录，先前往 ~/.gemini/，按 ⇧⌘N 依次新建缺少的 config 和 plugins 文件夹。将整个 craft-flow 文件夹拖入 plugins。安装后检查文件位置。

       ~/.gemini/config/plugins/craft-flow/plugin.json

4. 打开 Antigravity 左侧的 Plugins，选择 Craft Flow。点顶部的「登录 Google Flow」。识别到已连接或已保存的项目后，按钮显示「Google Flow」。找不到插件时，先确认没有多套一层文件夹。仍未显示时，保存工作，等其他任务完成后再重新打开 Antigravity。

升级后，请等当前任务结束，在 Customizations → Installed → Craft Flow → MCP 中重启 **studio**，关闭旧面板再打开。无需重启其他插件。

## 连接你的 Google Flow

macOS 的「辅助功能」允许 Antigravity 控制其他应用。Craft Flow 使用它操作 Chrome 的 Flow 网页、核对账号和积分、取回作品。若同意，点「打开辅助功能设置」，在「系统设置 → 隐私与安全性 → 辅助功能」里开启 Antigravity。列表中没有时，点「+」从「应用程序」添加。返回插件后会自动检查，也可以点「重新检查」。不授权时仍能在官网生成、下载后拖入原件。

可使用简体中文或英文界面。繁体中文常用控件已适配，若未识别，可切换英文界面再连接。根据你的情况选择入口。

- **已有项目**　在 Chrome 打开目标项目的素材库，把它放在其他 Chrome 窗口前面，回插件点「连接当前项目」。再次使用时也可点「继续上次项目」。
- **首次登录**　点「用 Google 账号登录 Flow」，在 Chrome 亲自选账号、完成 Google 验证和「开始使用」等提示。登录本身不会新建项目。
- **已登录或有多个 Gmail**　在目标账号的 Chrome 窗口打开 [Flow 首页](https://flow.google.com/)，放在其他 Chrome 窗口前面，回插件点「使用当前 Flow 窗口」。登录中也能这样换窗口。

若需要空白项目，先点官网头像核对账号和权益，再回插件点一次「确认账号并新建项目」。新建空白项目不扣积分。若官网弹出首次使用提示，点「查看 Flow 窗口」亲自处理，然后等原项目打开。请勿重复新建。

看到「已连接」后，核对邮箱、项目名和剩余积分。余额没显示时，可点「检查连接」或在官网头像下查看。**保持项目标签页选中，Chrome 窗口可以放在后台，请勿最小化。**

**多个 Chrome 窗口**　如果「连接当前项目」没找到窗口，点「选择已打开的项目」，按邮箱和项目名选择。插件只核对各窗口当前选中的 Flow 项目页。同一账号有多个同名项目时，请把目标窗口放在其他 Chrome 窗口前面，再点「连接当前项目」。

**未核实账号**　请确认原项目的「所有媒体」已经加载，收起网页上的账号或设置菜单，再点「检查连接」。无需退出 Google 或重新建项目。核实前不会显示作品数量，也不能查价或提交。

## 第一次先查价，不花积分

**连接已有项目**　新版 Chats 侧栏可以显示与网页标题一致的项目名。若项目主标题重复或名称不一致，插件会停止连接。请确认当前标签页是目标项目的「所有媒体」，保持侧栏展开，等页面加载完成再点「连接当前项目」。 经典界面开启 Flow Agent 时也能连接并核对账号。查价前请先在官网关闭 Flow Agent，保留未发送的草稿。

**新版 Chats 界面（0.7.0 正式版）**　展开侧栏，选中「所有媒体」「所有媒體」「全部媒體」或 **All media**。查价时插件会尝试在空白输入框里切换模式。若提示手动选择，请在空白框键入 `/` 并点选 `/image` 或 `/video`，回插件重新查价。无需发送聊天消息。

1. 选「生图」或「生视频」，输入想法，比如「清晨的湖面上漂着一只薄荷色纸船」。
2. 点「查看所需积分」。查价会选定模型和单份输出，但不会提交任务。只想测试连接，到这里就可以停下。
3. 准备生成时，请核对账号、项目、参数和积分，在两分钟内点一次「确认生成」。实际扣点由 Google Flow 结算。提交期间请勿同时编辑官网项目。
4. 保持 Chrome 项目页选中。看到后台查收提示后即可关闭面板。默认从系统「下载」取回，也可选择 Chrome 实际使用的其他目录。系统若询问下载或文件访问权限，请自行确认。面板约每 6 秒检查一次进度，最多检查 30 分钟。插件会尝试把原图加入图层，把 MP4 加入时间线。

**哪些功能另收费？** Google Flow 面板使用当前连接账号的积分。自动拆层、Omni API 和部分工作流使用另行配置的服务，按该服务计费。聊天里的视频工具不使用 Flow 积分。剪辑和导出可能需要 FFmpeg。

## 给短片配乐 · Mac 0.7.0

**Flow Music 是实验功能。** 默认使用 Chrome。要试用 Ego-lite，请先配置 `ego-browser`，在 Google Flow 面板选择 Ego-lite，在它的 **Craft Flow** 工作区只保留一个音乐对话。 在左侧点 **配音乐** 打开 **音轨工坊**，任选一种方式。

### Flow Music · 免 Key

Mac 上已用 Chrome 在独立工程中实测一次音乐生成、取回和自动入轨。Ego-lite 全流程和关闭面板后的查收仍待实测。音乐积分与图片、视频分开计算，单次扣点和出歌数量未知，余额可能延迟更新。

1. 在 **Flow Music** 点 **打开 Flow Music**。按官网提示登录，自行决定是否授权 Google One 权益。在制作人设置里选 **Lyria 4**，保持对话标签页选中、窗口未最小化。
2. 使用 Chrome 时，确认 Antigravity 已有 Mac 辅助功能权限。使用 Ego-lite 时，操作完网页后交回工作区。回插件点 **连接当前音乐对话**，核对账号、模型和音乐积分余额。
3. 写下配乐描述，点 **准备官网草稿**。这一步只填写官网输入框。核对无误且接受未知扣点时，点 **发送一次 · 扣点未知**。
4. 等面板提示后台检查已启动再关闭。只有一首匹配时，插件会尝试自动取回。如果同一条回复里能识别出 2 至 4 首歌，请在音轨工坊按标题和时长选一首导入。选曲不会再次发送生成请求。Chrome 在所选下载目录中匹配本次文件，最长 60 秒。Ego-lite 直接接收下载。空配乐轨会自动加入新曲。已有配乐时，新曲只存入 **工程音轨**。

没收到时先检查原对话。使用 Chrome 时还要检查所选下载目录。回原工程重新连接同一账号与对话，点 **检查作品**。插件不会自动重发。**结束本机跟踪** 只清除本机的待取回记录，不会取消官网任务。也可用 **导入本地音乐** 选择 MP3 或 WAV（最大 64 MiB）。

### Lyria API · 单独计费

使用已开通付费服务的 Gemini API Key，选 **Lyria 4**，写下配乐风格，按需 **添加器乐参考**，再点生成。对显示 **修改 · API** 的音轨，可指定要改的时间段，生成新版本。每次生成或修改都单独计费。

**选择配乐段落**　若要切换配乐，试听后点 **挂入时间线**。在 **剪成片** 里播放原曲，听到想用的段落时点 **设为入点**，再填 **淡入淡出各（秒）**。

## 换一个 Gmail

1. 先处理待取回的作品。点「切换账号」选择目标邮箱。可将两个账号的项目分别放在两个 Chrome 窗口，各自选中项目标签页，然后点「刷新列表」。
2. 记住的项目若已关窗，点「在 Chrome 打开」，等插件重新核对账号。列表里没有目标账号时，点「添加账号」，在 Chrome 里切换或登录，再按首次连接的步骤连接项目。
3. 切换后请核对邮箱和项目，重新查价。无法核实时，先在官网核对头像，再重新连接。切换 Flow 账号不会更改可选的 Craft Flow 个人资料或 API 设置。

## 排队太久或没收到作品

以下步骤适用于生图、生视频。配乐请用音轨工坊的 **检查作品**。请先看原工程、官网项目和所选下载目录文件夹。**不要为了取回作品重复生成。**

- **提交后 30 分钟内**　点「暂停检查」可暂停查收。看到后台查收提示后，关闭面板也会继续检查。回到同一个本地工程，打开 Google Flow。若看到「继续检查并自动取回」，点它即可继续。
- **0.7.0 正式版**　若旧版漏掉了带「。」等标点的作品，保留本机记录，升级后在原工程点「查找已生成的作品」。若提示同名，请点「打开原项目」，按画面核对后下载原件，再点「导入作品」。无需重新生成。
- **提交后 7 天内**　暂停、自动检查到期、插件服务重启或取回失败后，可在原工程点「查找已生成的作品」。需要能访问原账号和原项目。查找不扣积分，不会重新生成或自动下载。
- **找回原件**　若还在排队，可稍后再查。项目已关闭时，点「打开原项目」，等素材库加载后回插件点「刷新作品」。核对标题和类型，选中要取回的结果，再点「取回原图」或「取回原片」。
- **手动导入**　官网界面变化、标题重名、下载位置不同或超过 7 天，都可能影响取回。可从官网下载原件，拖入面板或点「导入作品」。支持 PNG、JPEG、WebP 图片（最大 6 MB）和 MP4 视频（最大 128 MB）。

若生成时尚未建本地工程，取回前请先留在原页面。没有原工程可切回时，请在原 Flow 项目下载原件，拖入插件，核对导入成功后再清除本机记录。

本机一次只保留一笔待检查记录，完成取回后才能再次生成或切换账号。若已手动导入或不再需要找回，点「放弃取回」，再点「清除本机记录」。这不会取消官网任务。要稍后再查，请选「保留记录」。

## 遇到问题

- **登录检查暂停**　关掉面板或等待 5 分钟后，可在首次点击起 30 分钟内点「继续登录」或「继续连接项目」。若插件服务重启、超时或已点「停止等待」，请重新连接已有项目。
- **误关 Chrome 窗口**　还没请求新建时，点「重新打开 Chrome」。已请求新建时，点「打开 Flow 首页」，找到刚才的项目并打开素材库，再点「连接当前项目」。
- **进度没有更新**　回到 Antigravity，保持原项目窗口未最小化，必要时让它露出一角。使用其他 Chrome 窗口时，取回可能暂停。插件有时会把项目移到其他 Chrome 窗口前面，让页面更新。
- **插件打开空白**　在 Customizations → Installed → Craft Flow → MCP 中找到 studio，点旁边的 ⋮ → Restart，仅重启该插件服务。已提交的作品请按上方步骤找回。

## 数据与卸载

Google 登录和验证由你在浏览器完成。插件从 Flow 网页读取当前邮箱和积分，不读取密码或 Cookie。提交时提示词会发给 Google Flow。使用 Chrome 取回原件时，插件最多用 60 秒匹配所选下载目录中的新文件名。导入的作品保存在本地工程中。

- 本机记住上次的项目编号和网址中可选的账号数字路径，并为最近最多 10 个账号分别保存邮箱摘要、打码邮箱和最近项目路径。
- 图片和视频的待取回记录包含项目路径、状态和比对摘要。可查找期为提交后 7 天，过期后插件会在下次读取时尝试清理。
- Flow Music 为每个工程单独保存待取回任务编号、时间和账号对话及配乐描述的比对摘要。取回成功或点 **结束本机跟踪** 后清除。
- 这些连接与找回记录不保存完整邮箱、余额、密码、Cookie、提示词或提交授权。若另行在「设置」中保存 API Key，密钥会写入本机配置文件。请勿分享该文件。

点「切换账号 → 忘记 → 确认忘记」可忘记其他账号的项目，当前连接可点「断开并忘记」。这些操作会保留官网项目和 Google 登录状态。仍打开的项目还可能出现在列表中。

卸载前请备份本地作品。打开 Customizations → Installed，在 Craft Flow 旁点 ⋮ → Uninstall。没有此项时，将 craft-flow 文件夹移出 plugins。可在 macOS 系统设置中撤销 Antigravity 的辅助功能权限，注意这也会影响依赖该权限的其他功能。

## English · Mac quick start

**0.7.0 stable · Default Chrome setup** · Choose your account in regular Chrome, complete any welcome prompts and open All media in the project. Compare **Chrome Settings → Downloads → Location** with the import folder before confirming. Check the volume as well as the folder name. The plugin checks folder access. It cannot determine where Chrome actually saves files.

**Chrome 159 and Traditional Chinese** · Leave the composer empty before checking a price. If mode selection fails, choose the image or video command in Flow, then return to the panel without sending a message. Flow Music accepts conversation links ending in `?t=true`. If the chat changes, check the original conversation before sending anything else.

**Checks and tasks**　On startup, Craft Flow checks Chrome, permissions, the receiving folder, video import and FFmpeg / FFprobe. Use **Re-check** in Settings. Compare the folder with Chrome’s actual download location even when access is available. After switching accounts, verify the email, credits and project before checking a price.

Open **Tasks** for pending images, videos and music, plus the last 30 local import and error events. Refresh reads local records only. **Take over** switches to the original project and takes over background checks.

**If Flow shows an error**　Before submission, an error with **Try again** blocks a new send. Once an image or video is submitted, checks continue for up to 30 minutes from the original submission, even if that message appears. Craft Flow never clicks **Try again** or resubmits. Keep the original project open and avoid starting another generation in it. Automatic import requires the same account, the same project and a single matching new result. If several results appear, checks expire or an earlier version paused the task, use **Review** within 7 days of submission.

For music, select the original chat, choose **Open music**, reconnect and check the track. History stores only a hashed project identifier, media type, status and time.

**Switch channels**　In supported Mac preview builds, choose **Switch to stable** in Settings, check the target version and confirm installation. Downgrades are blocked. If the button is missing, use the manual instructions below.

**Update limits**　If GitHub limits API requests, 0.7.0 checks this repository’s release page. Missing verification data stops installation. Retry later or follow the manual steps below for your platform.

- **Delayed results** · Automatic checks stop after 30 minutes. Use the same account and project to find completed work for 7 days after submission. Check existing downloads before trying another import.
- **Existing music** · Select the original chat in Chrome or in Ego-lite’s Craft Flow workspace. Use **Find existing track** in the audio panel. Check the profile, title and duration. Choose **Import this MP3** for one match or select one track from the list. This preserves existing background music and submits no generation request.
- **Troubleshooting** · Use **Settings → Copy diagnostics**. Review the report before sharing. If copying is blocked, select the displayed text manually. It includes the last environment and connection checks and excludes account details, paths, prompts, titles and keys.


**Recover a download** · If the folder is unavailable, use **Choose folder** to select Chrome’s actual download location, then **Find completed work**. If no match arrives within 60 seconds, check the project and the folder. Drop an existing original into the panel without generating again.

**Upgrading to Mac 0.7.0** · From 0.5.0–0.6.0 stable, use **Settings → Check for updates**. Install the stable ZIP manually once from 0.3.6 or a 0.4.x preview. Earlier previews only check the preview channel. Save your project and finish active jobs. Move the old `craft-flow` folder outside the plugins directory as a backup, then copy in the new folder. Keep the data directory intact. Restart only the Craft Flow **studio** service and reopen the panel. Use **Settings → Check for updates** for future stable releases.

> **Tips** · Keep All media open and the composer empty. Use **Check available models** and request a new quote whenever you change models. **Choose folder** sets the Chrome download location Craft Flow monitors for images, videos and music. It leaves Chrome settings untouched.
>
> When the panel says it is safe to close, checks can continue in the original project for up to 30 minutes after submission. Keep the plugin service running and the original Chrome tab selected. For images and video, choose **Pause checks** to stop. After a restart, resume in the original project.
>
> In Audio Studio, choose **Open Flow Music** or visit the [studio](https://www.flowmusic.app/session) in your regular Chrome profile. If the chat is already visible, choose **Connect current music chat**. Sign in only if prompted.
>
> Check the account, model and balance. Prepare a draft and send once only if you accept the unknown music credit cost and song count. If multiple tracks appear, choose one. Craft Flow fills an empty music slot or saves the track in Project tracks if a soundtrack already exists. Reconnect to check a delayed result without sending again.


Use your own Google Flow credits to create images and videos in Craft Flow. For the default setup you’ll need Antigravity App 2.34.0 or later, regular Google Chrome and [a personal Google account eligible for Flow](https://support.google.com/flow/answer/16353333?hl=en). You don’t need an API key, Chrome extension or separate Node.js installation for this workflow. If site changes or permission settings interrupt the connection, download the original from Flow and drag it into Craft Flow.

### Install once

Download [Mac 0.7.0 stable](https://github.com/ZSeven-W/craft-flow/releases/tag/v0.7.0). Choose the file ending in `-Mac.zip`.

Wait for active downloads to finish. Back up the old craft-flow folder outside the plugins directory and keep your data and recovery records. Keep the two versions separate.

1. Unzip the Mac download and locate the craft-flow folder containing plugin.json.
2. Open a second Finder window. Press Shift–Command–G, paste this line and press Return.

       ~/.gemini/config/plugins/

3. If needed, go to ~/.gemini/ and create the missing config and plugins folders. Drag the entire craft-flow folder into plugins. Check the final location.

       ~/.gemini/config/plugins/craft-flow/plugin.json

4. Open Plugins → Craft Flow in Antigravity. Choose **Sign in to Google Flow**. The button reads **Google Flow** once Craft Flow recognizes a saved or connected project. If the plugin is missing, check for an extra nested folder. If necessary, save your work and let running tasks finish before reopening Antigravity.

After upgrading, wait for active jobs to finish. Restart **studio** under Customizations → Installed → Craft Flow → MCP and reopen the panel. Use English or Simplified Chinese if a Traditional Chinese control is unavailable. Controls in other languages may go unrecognized.

### Connect your account

Mac Accessibility access lets Antigravity control other apps. Craft Flow uses it to operate the Flow page in Chrome, check credits and retrieve work. If you agree, choose **Open Accessibility settings** and enable Antigravity in System Settings → Privacy & Security → Accessibility. Use + to add it from Applications if needed. Return to the panel and choose **Check again** if prompted. Without access, you can still generate on the website and drop in a downloaded original.

- **Existing project** — Bring its media library to the front of Chrome and choose **Connect current project** in Craft Flow. Next time you can choose **Continue last project**.
- **New to Flow** — Choose **Sign in to Flow with Google**. Select your account, complete verification and review welcome prompts yourself in Chrome. Signing in alone creates nothing.
- **Already signed in or using multiple accounts** — Bring the desired account’s [Flow home page](https://flow.google.com/) to the front of Chrome and choose **Use current Flow window**. This also works during sign-in.

If you need a blank project, check your account and benefits under the Flow avatar, then choose **Confirm account and create project** once. Creating a blank project costs no credits. If a welcome prompt appears, choose **Show Flow window**, review it yourself and wait for the requested project. Avoid creating a second project.

Check your email, project and balance. If the balance is missing, choose **Check connection** or check the Flow avatar. Keep the project tab selected. Chrome can stay in the background. **Leave its window open without minimizing it.**

### Start with a free price check

**Multiple Chrome windows** · If **Connect current project** cannot find your project, select **Choose an open project** and check the email and project name. Only the selected Flow tab in each unminimized window is checked. If one account has two projects with the same name, bring the intended window to the front and choose **Connect current project**.

**Account not verified** · Wait for All media to load, close any account or settings menu in Flow, then select **Check connection**. Media counts, price checks and generation stay unavailable until the account is verified.

**Connect an existing project** · In Chats, the sidebar may repeat the project name from the page title. If there are multiple project headings or the names differ, Craft Flow stops. Expand the sidebar, select **All media** in the intended project and wait for the page to load before connecting. In the classic layout you can connect and check your account with Flow Agent on. Save any draft and turn Flow Agent off before requesting a quote.

**Chats layout (0.7.0 stable)** · In the sidebar, select **All media** (所有媒体, 所有媒體 or 全部媒體). Craft Flow tries to select the requested mode in an empty composer. If prompted, type `/`, click `/image` or `/video` and return to Craft Flow to check the price. Leave existing drafts intact.

1. Select **Image** or **Video** and enter a prompt such as “A mint-green paper boat drifting on a lake at dawn.”
2. Choose **Check credits**. This selects the model and a single output. You can stop here without submitting a job or spending credits.
3. To generate, review the account, project, settings and cost. Choose **Confirm generation** once within two minutes. Google Flow charges the credits. Avoid editing the online project during submission.
4. Leave the Chrome project selected and wait for background confirmation before closing the panel. You can choose a different download folder. Review any permission prompts. Craft Flow checks progress about every 6 seconds for up to 30 minutes. It tries to import the original image as a layer or the MP4 as a timeline clip.

**Other costs** — Automated layer extraction, Omni API and some workflows use separately billed services. The chat video tool does not use Flow credits. Editing or exporting may require FFmpeg.

### Add a soundtrack · Mac 0.7.0

**Flow Music is experimental.** Chrome is the default. To try Ego-lite, configure `ego-browser`, select Ego-lite in the Google Flow panel and keep a single music chat in its **Craft Flow** workspace. Select **Audio** to open **Audio Studio**.

#### Flow Music · no API key

In a Mac test with Chrome, a generated MP3 reached the timeline of an isolated project. The full Ego-lite workflow and collection with the panel closed still need live testing. Music credits are separate from image and video credits. The cost and number of songs per request are unknown. The balance may update later.

1. Under **Flow Music**, choose **Open Flow Music**. Sign in there if prompted and decide whether to grant access to Google One benefits. Select **Lyria 4** in Producer settings. Keep the chat tab selected and the window unminimized.
2. For Chrome, check that Antigravity has Mac Accessibility access. For Ego-lite, return control of the workspace after signing in. In the panel, choose **Connect current music chat**. Verify the account, model and music credit balance.
3. Describe your music and choose **Prepare draft**. This only fills the website composer. Review the text and choose **Send once · cost unknown** if you accept the unknown charge.
4. Wait for background confirmation before closing the panel. Craft Flow tries to import a single match automatically. If one reply contains two to four identifiable tracks, open Audio Studio and choose one by title and duration. Choosing a track does not submit a new request. With Chrome it checks the selected download folder for up to 60 seconds. With Ego-lite it receives the file directly. It adds the track to an empty music slot. If the timeline already has music, the new track stays in **Project tracks**.

If the track is missing, check the original chat. For Chrome, also check the selected download folder. Reconnect to the same account and chat from the original project and choose **Check track**. Craft Flow never resends automatically. **Stop tracking locally** clears the local record and leaves the website job running. You can also choose **Import audio** for an MP3 or WAV up to 64 MiB.

#### Lyria API · separate billing

With a paid Gemini API key, choose **Lyria 4**, describe your soundtrack, optionally add an **Instrumental reference** and generate. On tracks with **Edit · API**, specify the section to revise and create a new version. Every generation or edit is billed separately.

**Choose a section.** To switch tracks, preview the new track and choose **Add to timeline**. In **Scenes**, play the source track and click **Set in-point** where the music should start. Set **Each fade (s)** for the intro and outro.

### Switch accounts

Finish any pending import first. Choose **Switch account**. Keep each account’s project selected in its own Chrome window, choose **Refresh list** and select an email. Choose **Open in Chrome** for a remembered project that is closed, or **Add account** to switch or sign in yourself. Reconnect if needed. Check the new email and project and request a new quote. The optional Craft Flow profile and API settings stay unchanged.

### Recover a result

These steps apply to images and videos. For music, use **Check track** in Audio Studio. Check your local project, the Flow website and the selected download folder first. **Never generate again to recover a download.**

- **Within 30 minutes of submission**, return to the same local project and choose **Resume and import** if offered. Choose **Pause checks** to stop tracking. Wait for background confirmation before closing the panel.
- **0.7.0 stable** · If an earlier version missed a title containing punctuation, keep the local record and choose **Find completed work** in the original project after upgrading. For duplicate names, choose **Open original project**, check the preview, download the right original and choose **Import media**. No need to generate again.
- **Within 7 days of submission**, choose **Find completed work** after a pause, timeout, service restart or failed import. You need the original account and project. Searching spends no credits and never submits or downloads anything.
- **To retrieve an original**, choose **Open original project** if it is closed. Once the library loads, select **Refresh results**. If still queued, check later. Verify the title and type, select the result and choose **Import original image** or **Import original video**.
- **For manual import**, download from Flow and drag into the panel or choose **Import media**. This also works after 7 days or if site changes, duplicate titles or a custom download folder prevent retrieval. PNG, JPEG and WebP files up to 6 MB and MP4 files up to 128 MB are supported.

This Mac keeps one pending record at a time. Finish importing before generating again or switching accounts. If you have imported manually or no longer need recovery, choose **Stop recovery** and confirm **Clear local record**. This does not cancel the job on Flow. Choose **Keep record** to check later.

If you started without a local project, wait for the import before opening a project. If you cannot return to the original local project, download the original from Flow and drag it into the plugin. Verify the import before clearing the local record.

### Troubleshooting

- If sign-in pauses after 5 minutes or you close the panel, choose **Continue sign-in** or **Continue connecting** within 30 minutes of starting in the same plugin process. After a restart or timeout, reconnect the existing project.
- If the window closed, choose **Reopen Chrome**. If you already requested a project, choose **Open Flow home**, find it and choose **Connect current project**.
- Activity in another Chrome window can pause retrieval. Return to Antigravity and keep part of the project window visible if progress stalls. Craft Flow may bring it ahead of other Chrome windows to update the page.
- For a blank panel, go to Customizations → Installed → Craft Flow → MCP → studio → ⋮ → Restart. This restarts only the plugin service. Recover any submitted work using the steps above.

### Privacy and removal

You handle sign-in and verification in the browser. Craft Flow reads the email and balance shown on Flow, never passwords or cookies. Submitting sends your prompt to Flow. For Chrome imports, Craft Flow checks new filenames in the selected download folder for up to 60 seconds. Imported work stays in your local project.

This Mac remembers the last project ID and optional numeric account path. For up to 10 recent accounts it keeps an email hash, masked address and last project path. The image and video recovery record contains the project path, status and comparison hashes. Recovery lasts 7 days from submission. Craft Flow tries to clear an expired record the next time it reads it.

Flow Music keeps a separate pending record per project with the request ID, time and hashes of the account and chat combination and of the music prompt. Successful retrieval or **Stop tracking locally** clears it.

These records omit full addresses, balances, passwords, cookies, prompts and submission approvals. If you separately save an API key in Settings, it is written to a local configuration file. Keep that file private.

Choose **Switch account → Forget → Confirm removal** for a saved account or **Disconnect and forget** for the current connection. Your Google sign-in and online projects remain intact. Open projects may still appear in the list.

After backing up your work, choose Customizations → Installed → Craft Flow → ⋮ → Uninstall or move the craft-flow folder out of plugins. Revoking Antigravity’s Accessibility access in System Settings may affect other features that rely on it.

## 官方说明 · Official guides

- [Antigravity 本地插件安装与卸载 · Install and remove plugins](https://antigravity.google/docs/plugins/)
- [Antigravity 插件界面与服务重启 · App views and service restarts](https://antigravity.google/docs/mcp-apps/)
- [Mac 辅助功能权限 · Accessibility access](https://support.apple.com/guide/mac-help/allow-accessibility-apps-to-access-your-mac-mh43185/mac)
- [访达中前往文件夹 · Go to Folder in Finder](https://support.apple.com/guide/mac-help/go-directly-to-a-specific-folder-on-mac-mchlp1236/mac)

Craft Flow 是独立插件，与 Google 无隶属关系。Craft Flow is an independent plugin unaffiliated with Google.
