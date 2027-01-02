<p align="center">
  <img src="../assets/logo.svg" alt="Craft Flow" width="92" />
</p>

<h1 align="center">Craft Flow</h1>

<p align="center">
  <strong>Google Antigravity 里的 AI 原生创作工作室</strong><br />
  让 AI 助手排镜头、改标题，再到侧栏微调剪辑和排版。<br />
  <sub>用自己的 Google Flow 积分生图、生视频，无需 API Key 或 Chrome 扩展。</sub>
</p>

<p align="center">
  <a href="../README.md">English</a> &middot; <b>简体中文</b>
</p>

<p align="center">
  <a href="https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-0.7.0-Mac.zip"><strong>下载 Mac 正式版 0.7.0</strong></a> &middot;
  <a href="https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-0.7.0-Linux.zip"><strong>下载 Linux 正式版 0.7.0</strong></a> &middot;
  <a href="https://github.com/ZSeven-W/craft-flow/releases/tag/v0.7.0-windows-preview"><strong>Windows x64 0.7.0 未签名预览版</strong></a><br />
  <sub>0.7.0 新增 · <a href="FLAGSHIP_WORKFLOWS.md">100 件游戏装备、24 枚微信表情、8 秒商品短片</a></sub><br />
  <a href="https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-Mac.html">Mac 离线演示页</a> &middot;
  <a href="CREATIVE_TOOLS.zh-CN.md">创作工具与画廊</a> &middot;
  <a href="FLOW_QUICKSTART.md">Mac 安装说明</a> &middot;
  <a href="WINDOWS_QUICKSTART.md">Windows 安装说明</a> &middot;
  <a href="LINUX_QUICKSTART.md">Linux 安装说明</a> &middot;
  <a href="#zseven-w-开源生态">ZSeven-W 生态</a>
</p>

<br />

<p align="center">
  <img src="hero-preview-zh.png" alt="海边的蓝色纸船和 Craft Flow 的 Google Flow 查价面板。账号与报价为示例。" width="100%" />
</p>
<p align="center"><sub>纸船图片由 Google Flow 生成，面板中的账号与积分报价为示例。</sub></p>

## 为什么选 Craft Flow

**你和 AI 助手编辑的是同一个工程。** 有了纸船的图片和视频，就可以在 Antigravity 里告诉助手你想怎么剪。

> 用 Craft Flow 把纸船这张图放在片头，停留两秒，再接上视频，保留原声。打开时间线让我调一下，先别导出。

打开侧栏的 **剪成片**，你可以手动调整镜头顺序和转场时长，也可以接着说「把视频开头那一秒剪掉」。用已有素材做这些剪辑，不消耗 Flow 积分。

需要新素材时，先在支持的浏览器里登录 Google，再回到 **Google Flow** 面板查看所需积分、确认生成。取回的图片进入图层，视频进入时间线。

| 功能 | 你可以怎么用 |
| --- | --- |
| 💬 **在对话里改图** | 打开带可编辑文字的 SVG 海报，告诉助手「把标题改成《纸船出海》，保留字号和位置」。回到画布上，双击标题就能继续修改。 |
| 🧾 **先查价再确认，可恢复排队任务** | 点 **查看所需积分** 核对模型、比例和点数，再决定是否提交。提交后 30 分钟内可恢复检查，7 天内可尝试找回作品。找回时不会重新提交生成。 |
| 👤 **多 Gmail 换号与草稿隔离** | 支持在面板里切换多个 Gmail 账号（本机仅以打码邮箱和摘要记住最近最多 10 个账号），换号自动隔离提示词草稿，避免串号误发。 |
| 🧊 **4 层 RGBA 3D 拆层与可编辑 SVG** | 摆放图层、查看 3D 爆炸拆层、双击直改分层 SVG 矢量文字、裁剪时间线均可在本机完成。配置 Gemini API Key 或 Vertex AI 后还支持自动拆层和 8K 透明图层放大。 |
| 🎵 **Lyria 4 / Flow Music 配乐与剪成片** | Mac 和 Linux 正式版、Windows 预览版均可试用免 Key 配乐。Mac 与 Arch Linux（Wayland/KDE，Chrome CDP）均已实测新歌自动入轨，Windows 11 已验证从原对话取回已有歌曲。也可用单独计费的 Gemini API 生成 Lyria 4 配乐、修改指定片段。 |
| 🧩 **开放工作流广场与 SHA-256 审计** | 内置 13 套工作流可离线浏览，点「刷新社区」可获取 6 套在线示例。支持[另存、分享和复用模板](COMMUNITY_PLAZA.md)，导入时先预览，手动确认运行。外部脚本请审查源码后再授权。 |

## 0.7.0 新增三套内置工作流

打开 **工作流 → 广场**，在内置工作流卡片上点 **去运行**。手边只有一张商品图，也可以先试「AI 电商广告导演」的「本地制作」。选图、运行，打开时间线就能看成片。

<p align="center">
  <a href="FLAGSHIP_WORKFLOWS.md"><img src="./screenshots/flagship-gear.png" alt="游戏装备工厂导出的百件装备离线图鉴" width="90%" /></a><br />
  <sub>游戏装备工厂 · 在离线图鉴里筛选装备、试穿换装，单独保存透明 PNG。</sub>
</p>

| 工作流 | 本地制作需要的素材 | 能拿到什么 |
| --- | --- | --- |
| 游戏装备工厂 | 10 张装备图，每张 5 列 × 2 行 | 100 枚透明图标、精灵图集和可试穿的离线图鉴 |
| 微信表情包工厂 | 4 张透明 PNG，每张 3 列 × 2 行 | 24 枚表情、封面、图标和明暗底预览 |
| AI 电商广告导演 | 1 张商品图 | 3 个镜头、带配乐的 8 秒竖屏 MP4 |

默认 **本地制作**，无需 API Key，不消耗 Flow 积分。需要生成新图时，选 **AI 生成 · 付费** 并核对请求次数。生图和可选的 Lyria 4 配乐走单独计费的 API。中断后可点 **查找中断任务**，复用校验通过的完整图片，再确认剩余请求。

[素材规格、环境要求和中断恢复](FLAGSHIP_WORKFLOWS.md) · [预览社区成片、整理投稿草稿](COMMUNITY_PLAZA.md#previews-and-drafts)

三套工作流都已在 macOS、Windows 和 Linux 通过本地处理测试。真实付费生成仅在 Mac 实测。

## 实机画廊

<table>
  <tr>
    <th width="50%">先查积分报价，再决定是否生成</th>
    <th width="50%">多 Gmail 账号切换与草稿隔离</th>
  </tr>
  <tr>
    <td align="center">
      <img src="./screenshots/zh-flow-price.png" alt="Craft Flow Google Flow 查价面板（示例账号与报价）" width="82%" />
      <p><sub>核对当前邮箱、项目、模型与积分报价后再点确认生成（截图使用示例账号与报价）。</sub></p>
    </td>
    <td align="center">
      <img src="./screenshots/zh-flow-accounts.png" alt="Craft Flow 多 Gmail 账号切换面板（示例账号）" width="96%" />
      <p><sub>支持跨 Chrome 窗口切换不同 Gmail 账号与项目，换号自动隔离草稿（截图使用示例账号）。</sub></p>
    </td>
  </tr>
  <tr>
    <th>4 层 RGBA 画布与 3D 爆炸视图</th>
    <th>分层可编辑 SVG 实时改字</th>
  </tr>
  <tr>
    <td>
      <img src="./screenshots/zh-extract-3d.png" alt="Craft Flow 4 层 RGBA 拆层与 3D 爆炸视图实机截图" width="100%" />
      <p><sub>单图拆出像素对齐的透明图层与补全背景，支持 3D 立体旋转检查、逐层放大至 8K与局部精修。</sub></p>
    </td>
    <td>
      <img src="./screenshots/zh-svg-editor.png" alt="Craft Flow 分层可编辑 SVG 实时修改文字界面" width="100%" />
      <p><sub>双击画布矢量文字实时改字、调排版与滤镜，内嵌照片层还可继续局部 AI 重绘。</sub></p>
    </td>
  </tr>
  <tr>
    <th>破框裸眼 3D 动态实测（内置工作流）</th>
    <th>工作流广场与 SHA-256 源码审计</th>
  </tr>
  <tr>
    <td align="center">
      <img src="./screenshots/naked-eye-3d-demo.webp" alt="Craft Flow 破框裸眼 3D 工作流 30fps 动态视差实测输出" width="68%" />
      <p><sub>内置 <code>naked-eye-3d</code> 工作流实测：前景 RGBA 主体冲破画框四边并投射真实阴影，同步输出 30fps 视差 MP4。</sub></p>
    </td>
    <td>
      <img src="./screenshots/zh-plaza.png" alt="Craft Flow 开放工作流广场 8 套工作流实机截图" width="100%" />
      <p><sub>图为旧版广场，当时收录 8 套。运行外部脚本前可通过 <a href="./screenshots/source-audit-modal.png">SHA-256 源码核验弹窗</a> 审阅完整源码。</sub></p>
    </td>
  </tr>
</table>

## 选择适合你的安装包

**[下载 Mac 正式版 0.7.0](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-0.7.0-Mac.zip)** · [Mac 安装说明](FLOW_QUICKSTART.md) · [Windows x64 预览说明](WINDOWS_QUICKSTART.md) · [Linux 安装说明](LINUX_QUICKSTART.md) · [Mac 发布说明与校验值](https://github.com/ZSeven-W/craft-flow/releases/tag/v0.7.0)

需要 [Antigravity App 2.34.0 或更新版](https://antigravity.google/docs/mcp-apps/)、支持的浏览器和[可使用 Google Flow 的账号](https://support.google.com/flow/answer/16353333?hl=zh-Hans)。Google 要求年满 18 岁、通过年龄验证且所在地区受支持。部分功能需要订阅。单独使用 IDE 或命令行看不到创作面板。

**浏览器支持**　Windows 上的 Flow 和 Flow Music 均支持 Chrome 或 Microsoft Edge。只装 Edge 就能用，请将普通窗口置前。Mac 默认使用 Chrome，[实验性的 Ego-lite](FLOW_QUICKSTART.md)（`ego-browser`，Craft Flow 工作区）支持 Flow 和 Flow Music，实验性的 Edge（`agent-browser`）仅用于图片和视频。Linux 可通过本机调试连接使用 Chrome、Chromium 或 Edge。

| 平台 | 选择安装包 | 使用前请留意 |
| --- | --- | --- |
| Mac | [下载 0.7.0 正式版 ZIP](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-0.7.0-Mac.zip) · [安装与卸载](FLOW_QUICKSTART.md) | 连接 Chrome 需要为 Antigravity 开启辅助功能权限。可使用 App 自带的 Node.js。支持英文和简体中文界面，新增繁体中文常用控件识别。 |
| Windows x64 | [下载 0.7.0 预览版 ZIP](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0-windows-preview/Craft-Flow-0.7.0-Windows-x64-preview.zip) · [安装](WINDOWS_QUICKSTART.md) · [测试清单](WINDOWS_VERIFY.md) | 两个组件均未签名。Windows 11 已用 0.5.1 插件服务在已登录的 Chats 项目提交一张报价 0 积分的图片，约 52 秒后自动导入图层，重启服务后仍可读取。首次登录、付费生成及新视频和新音乐的自动回传仍待实测。系统拦截时请停止，保留安全设置。 |
| Linux | [下载 0.7.0 正式版 ZIP](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-0.7.0-Linux.zip) · [安装](LINUX_QUICKSTART.md) | 面向 Ubuntu 和 Arch Linux 的正式版。需 Node.js 22 及以上版本，通过原生本机 CDP 连接 Chrome、Chromium 或 Edge。从 0.5.9 或 0.5.10 升级需手动安装一次 0.7.0。从 0.5.11 起，标准 ZIP 安装后可用「设置 → 检查更新」。Flow 网页版与 Flow Music 的登录、生成和自动回传已在 Arch Linux（Wayland/KDE，Chrome CDP）真机验证，并在 Ubuntu 完成 CI 验证。 |

**上手图解**　[登录、下载目录、排队恢复和配乐取回](./PREVIEW_WALKTHROUGH.md)。图中使用 Windows 预览版和示例数据。

**取回提示**　如果下载目录不可用，点「选择文件夹」选中浏览器实际下载位置，再点「查找已生成的作品」。若 60 秒后仍未匹配到原件，先检查工程和下载目录。已有原件可直接拖入，无需重新生成。

**0.7.0 设置入口**　点顶栏齿轮可检查更新或复制诊断信息。旁边的「API」或「Vertex AI」按钮可直接打开生成服务设置。

**Mac 升级到 0.7.0**　0.5.0 至 0.6.0 正式版请在「设置 → 检查更新」升级。从 0.3.6 或 0.4.x 预览版升级，请手动安装一次正式版 ZIP。旧预览版只检查预览渠道。保存工程，等生成和取回完成，将旧的 `craft-flow` 文件夹移到插件目录外备份，再放入新版。保留插件数据目录，勿合并文件夹。只重启 Craft Flow 的 **studio** 服务，重新打开面板。以后可在「设置 → 检查更新」获取 Mac 正式版。

**Windows 更新**　0.4.6 至 0.4.8 和 0.5.1 至 0.6.0 预览版可在「设置 → 检查更新」升级到 0.7.0。更早版本请手动安装 Windows ZIP。

**Mac 和 Windows 的多个浏览器窗口**　如果「连接当前项目」没找到窗口，点「选择已打开的项目」，按邮箱和项目名选择。插件只核对各窗口当前选中的 Flow 项目页。同一账号有多个同名项目时，请把目标窗口放在其他浏览器窗口前面，再点「连接当前项目」。

**项目连接**　支持简体中文界面中的「直接撰写提示词」。如果当前停在「对话」，请在 Flow 左侧切换到「所有媒体」，再回到插件点「连接当前项目」。若标题不一致或同时出现多个项目主标题，插件会停止连接。

**Mac 和 Windows 经典界面**　开启 Flow Agent 时也能连接项目、核对账号。查价前请在官网关闭 Flow Agent。若同时看见普通设置和智能体设置，请等界面切换完成后重新查价。插件会暂停操作，不会自动提交。

1. 解压对应平台的 ZIP，找到含有 `plugin.json` 的整个 `craft-flow` 文件夹。等正在下载的文件完成，把旧版文件夹移出插件目录备份，保留插件数据。如果因标题标点无法取回，请保留本机记录，提交后 7 天内升级并在原工程点「查找已生成的作品」。
2. 在 Mac 访达按 **⇧⌘G**，粘贴 `~/.gemini/config/plugins/`。在 Linux 文件管理器中打开同一路径。在 Windows 资源管理器地址栏粘贴 `%USERPROFILE%\.gemini\config\plugins\`。缺少的目录可以逐级创建。
3. 把整个 `craft-flow` 文件夹放进去，确认只有一层同名目录。打开 Antigravity 的 **Plugins → Craft Flow**。点顶部的 **登录 Google Flow**。识别到已连接或已保存的项目后，按钮显示 **Google Flow**。升级后等任务结束再重启 Craft Flow 的 **studio** 服务，重新打开面板。

想先看看效果？[下载 Mac 离线演示页](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-Mac.html)，用浏览器打开，可切换查看实测原图和 8 秒有声视频，并复制安装路径。两份作品分别生成。

### 用两张图做破框动画

**[下载机甲示例素材](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-Mecha-Sample.zip)**　解压后打开 **工作流 → 破框裸眼 3D → 本地两张图**，把 `01-sky.jpg` 放进背景，`02-mecha.png` 放进透明前景。保持自动优化边缘和高清选项开启，点击运行即可在本机导出海报和 4 秒视频。需 Python 3、Pillow 9.1+ 和带 libx264 的 FFmpeg。此模式不调用生成 API。只有选择「单图拆层 · API」才会请求单独计费的 Nano Banana 3。

## 第一次先查价，不花积分

1. **连接项目。** 已有项目时，把它的素材库放在浏览器最前面，回插件点 **连接当前项目**。首次使用点 **用 Google 账号登录 Flow**，在浏览器里亲自选 Gmail、完成验证和首次提示。核对官网头像后按需点 **确认账号并新建项目**。
2. **看报价。** 核对面板里的邮箱和项目，选 **生图**，输入「一只蓝色折纸船停在海边，晨光照亮了浅水中的贝壳」，点 **查看所需积分**。这会选择模型和单份输出。只想试用连接，到这里就可以停下。
3. **决定是否生成。** 核对参数和[积分消耗](https://support.google.com/flow/answer/16526234?hl=zh-Hans)，两分钟内点一次 **确认生成**。保持面板开启、浏览器中的项目标签页选中、窗口未最小化。插件默认从系统「下载」文件夹取回原件。可先点 **查看可用模型**，更换模型后重新查价。Chrome 另存到其他目录时，点 **选择文件夹** 指定实际下载位置。官网改版、登录验证或下载设置都可能影响取回。

[查价面板](./screenshots/zh-flow-price.png) · [切换账号](./screenshots/zh-flow-accounts.png)　截图使用示例账号和报价。

**换 Gmail**　点 **切换账号 → 刷新列表**。每个账号可在不同浏览器窗口中选中一个项目。缺少账号时点 **添加账号**，亲自登录后重新连接。切换后重新查价。余额未显示时请在官网头像下核对。

**排队或误关面板**　面板提示可以关闭后，插件服务可在后台查收。保持浏览器中的项目选中。提交后 30 分钟内可在原工程继续检查。7 天内可点 **查找已生成的作品**，在原账号和原项目中核对。找回不会重复生成。若标题重名或下载失败，请从官网下载原件拖入插件。每次只能保留一笔待取回记录，先处理完再换号或发起下一次生成。清除本机记录不会取消官网任务。

## 哪些功能用会员积分？

| 使用方式 | 费用和要求 |
| --- | --- |
| Google Flow 面板里的生图、生视频 | 使用当前 Flow 账号的积分，确认前显示报价。 |
| 自动拆层、生成 SVG、Omni API、Lyria 3.5 配乐等 | 可在 **设置** 选择 Gemini API Key 或 Vertex AI，按对应服务单独计费。聊天工具 `generate_video` 不使用会员积分。 |
| 摆放图层、修改 SVG 文字、剪辑已有素材 | 在本机处理。渲染和导出可能需要 FFmpeg 或 Python。 |

**Lyria 4 · Flow Music 实验功能**　在 **配音乐 → 音轨工坊 → Flow Music** 连接已登录的 [Flow Music 对话](https://www.flowmusic.app/session)，核对草稿后确认发送一次。音乐积分独立结算，单次扣点未知，余额可能延迟更新。如果同一条回复里能识别出 2 至 4 首歌，可按标题和时长选一首导入，无需再次发送。只有一首匹配时，插件会尝试自动取回，时间线未配乐时自动加入。Mac 上已用 Chrome 实测一次生成、取回和自动入轨，Ego-lite 仍待全流程实测。Windows 11 已验证取回已有歌曲，新歌发送后自动入轨仍待实测。也可手动导入 MP3 或 WAV。详见[配乐指南](CREATIVE_TOOLS.zh-CN.md#lyria-4)。

完整的 [12 个创作模块、13 套内置工作流和 6 套社区示例](CREATIVE_TOOLS.zh-CN.md) 与 [工作流开发指南](FLOW_PACK_AUTHORING.md) 包含依赖和费用说明。使用已有素材做本地运镜时，请为 Kinetic 提供首帧或可用图层，否则提示词可能触发图片 API。

**工作流**　[视频步骤](FLOW_PACK_AUTHORING.md#omni-video-steps)可使用单独计费的 Omni 1.2 Flash API 续写或编辑视频。插件也会防止多个任务同时修改参考素材库时互相覆盖。

## 权限与隐私

- Craft Flow 通过浏览器中可见的 Flow 网页控件工作。Mac 辅助功能可让 Antigravity 控制其他应用。Windows 预览版使用系统界面自动化。Linux 正式版通过本机 Chrome 开发者工具协议（CDP）连接浏览器。也可在官网下载原件后拖入插件。
- 登录和验证由你在 Google 页面完成。插件核对网页显示的邮箱和积分，不读取密码或 Cookie。提交时提示词发送至 Google Flow。通过文件夹取回时，插件最多用 60 秒匹配所选下载目录中的新文件名。Ego-lite 在 Craft Flow 工作区直接接收下载。
- 本机为最近最多 10 个账号记住打码邮箱、比对摘要和上次项目路径。可在面板中忘记项目。设置中保存的可选 API Key 会写入本机配置文件。请勿分享配置文件，仅运行你信任的外部脚本。

## ZSeven-W 开源生态

Craft Flow 是 **[ZSeven-W](https://github.com/ZSeven-W)** AI 原生设计、创作工坊与 Agent 基础设施开源生态的一部分：

### 设计、创作工坊与 Agent Skills
- **[OpenPencil](https://github.com/ZSeven-W/openpencil)** — 开源 AI 原生矢量设计工具，支持多 Agent 并发协作画布（Design-as-Code `.op`），配套 **[DSH OpenPencil](https://github.com/ZSeven-W/dsh-openpencil)** 与 **[Codex OpenPencil](https://github.com/ZSeven-W/codex-openpencil)** 侧栏插件
- **[DSH Game Studio](https://github.com/ZSeven-W/dsh-game-studio)** — 一句话做 2D / 3D 小游戏，侧栏边聊边玩、替换 AI 美术素材，一键发布 Web、GitHub Pages 或 `< 4 MB` 微信小游戏
- **[Craft Skills](https://github.com/ZSeven-W/craft-skills)** — 面向 AI Agent 的研究实证与评测驱动技能集（日记漫画、原生透明生图、单路径微缩场景、Qwen 生图改写等）
- **[OpenLark](https://github.com/ZSeven-W/openlark)** — 开源 AI 原生协同套件（文档、表格、多维表格、幻灯片、白板与 Rust MCP）

### Agent 插件、真机驱动、QA 与记忆
- **[DSH Crew](https://github.com/ZSeven-W/dsh-crew)** — 从 Claude Code、Codex、Antigravity 与 Grok 调度 DSH Agent 协作
- **[DSH iOS](https://github.com/ZSeven-W/dsh-ios)** &amp; **[DSH Android](https://github.com/ZSeven-W/dsh-android)** — 在对话侧栏里实时操控 iOS 模拟器 / USB iPhone 与 Android 真机 / 模拟器
- **[DSH QA](https://github.com/ZSeven-W/dsh-qa)**、**[DSH Browser](https://github.com/ZSeven-W/dsh-browser)** &amp; **[DSH Computer](https://github.com/ZSeven-W/dsh-computer)** — 留痕探索式自动化 QA、浏览器驱动与 macOS 桌面自动化插件
- **[DSH Noema](https://github.com/ZSeven-W/dsh-noema)** / **[Noema](https://github.com/ZSeven-W/noema)** — 本地优先、可审计的 Coding Agent 长期记忆系统
- **[DSH Harbor](https://github.com/ZSeven-W/dsh-harbor)** — 已装插件只读能力台账与跨配置版本漂移检查器
- **[Rish App](https://github.com/ZSeven-W/rish-app)** — 运行在 iOS 与 Android 上的本地优先口袋 Agent，带真实工作区与操作审批
- **[Jian](https://github.com/ZSeven-W/jian)** · **[Zode](https://github.com/ZSeven-W/zode)** · **[agent-rs](https://github.com/ZSeven-W/agent-rs)** — Rust 原生跨端 `.op` UI 框架、终端 AI 编程 CLI 与纯 Rust 异步 Agent 运行时

## 许可与反馈

[安装与开发说明](INSTALL_AGENT.md) · [反馈故障或建议功能](https://github.com/ZSeven-W/craft-flow/issues/new/choose) · [查看已有问题](https://github.com/ZSeven-W/craft-flow/issues) · [MIT 许可](../LICENSE)

反馈请注明系统、浏览器、Antigravity 和 Craft Flow 版本、卡在哪一步及是否扣点。请遮住邮箱、项目链接和密钥。Craft Flow 是独立插件，与 Google 无隶属关系。
