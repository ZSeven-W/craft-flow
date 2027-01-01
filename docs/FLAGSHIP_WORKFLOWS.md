# 装备、表情与电商广告 · Gear, stickers and product ads

**0.7.0**　Mac 正式版、Windows x64 未签名预览版和 Linux 预览版均内置 13 套工作流。打开「工作流 → 广场」，在下列三套中选一套，点「去运行」。每次运行会新建工程。[6 套社区模板](COMMUNITY_PLAZA.md)另计。旧版用户请升级插件，刷新社区不会安装这三套。

**0.7.0** · The Mac stable, Windows x64 unsigned preview and Linux preview packages include 13 workflows. Go to **Workflows → Plaza** and choose **Open** on one of the three cards below. Each run creates a new project. Upgrade the plugin to get these features. The [six online community templates](COMMUNITY_PLAZA.md) are separate.

**实测范围**　这三套在 Mac、Windows 和 Linux 上均通过了使用测试素材的本地处理检查。真实付费生成只在 Mac 测试。本次复用 6 张已有原图，补齐 11 张新图并请求 1 次 Lyria 4 配乐。网络和服务状态会影响等待时间。

**Test coverage** · All three workflows passed local processing checks with test assets on Mac, Windows and Linux. The live paid run on Mac reused six saved originals, generated eleven more images and requested one Lyria 4 soundtrack. Network and provider conditions can affect completion time.

## 制作方式与费用 · Modes and costs

- **本地制作 / Local**　默认使用本机素材，不调用生成 API，不消耗 Flow 积分。Local processing is the default. It makes no generation requests and uses no Flow credits.
- **AI 生成 · 付费 / AI · Paid API**　仅在面板确认后，提示词和选中的参考图才会发送到已配置的 Gemini 或 Vertex AI。下表为完整运行计划，API 单独计费，不抵扣 Flow 会员积分。The panel asks before sending prompts and any reference image to your configured Gemini or Vertex AI endpoint. The request counts below are for a full run. API charges are separate from Flow credits.

| 工作流 · Workflow | 本地输入 · Local input | AI 输入与请求 · Paid inputs and requests |
| --- | --- | --- |
| 游戏装备工厂 · Game Gear Foundry | 10 张不同的 5 列 × 2 行绿幕或透明图，每类一张，至少 500 × 200 px。10 distinct green-screen or transparent sheets, one per category, 5 columns × 2 rows each, minimum 500 × 200 px. | 必填画风和世界观，10 次生图。Describe the art style and setting for 10 image requests. |
| 微信表情包工厂 · WeChat Sticker Factory | 4 张不同的原生透明 RGBA PNG，各 3 列 × 2 行，至少 96 × 64 px，四角全透明，透明像素至少 10%。4 distinct RGBA PNGs, each 3 columns × 2 rows, minimum 96 × 64 px, transparent corners and at least 10% fully transparent pixels. | 1 张角色参考图，画风选填，4 次生图。One character reference, optional style, 4 image requests. |
| AI 电商广告导演 · AI Product Ad Director | 1 张商品图，短边至少 32 px。商品名和落版文案选填。One product photo, at least 32 px on each side. Optional title and closing line. | 同一商品图，可加场景描述，3 次生图。可另选 1 次 Lyria 4。Same photo, optional setting, 3 image requests and optionally 1 Lyria 4 request. |

**图片限制**　选用静态 PNG、JPEG 或 WebP，表情原图限 RGBA PNG。单张最多 24 MiB、1800 万像素。装备与表情批量选择时须一次选齐，单张超过 6 MiB 请逐项粘贴路径。按分类文件名或从 01 开始编号，核对顺序。每张按先上后下、从左到右排列，每格放一个不同主体，四周留空。装备绿幕图的主体避免绿色。

**Image limits** · Use still PNG, JPEG or WebP files up to 24 MiB and 18 megapixels each. Sticker sheets require RGBA PNG. Select a complete set of gear or sticker sheets by category filename or number them from 01. Paste individual paths for files over 6 MiB. Check the order. Place one distinct subject per cell, left to right across the top row first, with clear gutters. Avoid green objects on green screens.

## 导出结果 · Outputs

- **装备 / Gear**　100 张 256 × 256 透明 PNG，2560 × 2560 图集、坐标、预览、离线图鉴和压缩包。100 transparent 256 × 256 icons, a 2560 × 2560 `atlas.png`, `items.json` coordinates, `preview.jpg`, offline `inventory.html` and `equipment.zip`.
- **表情 / Stickers**　24 张 240 × 240 透明 PNG、同尺寸封面、50 × 50 图标和含义清单收进 `stickers.zip`。另有明暗底检查图。24 transparent 240 × 240 PNGs, a matching cover, 50 × 50 icon and `manifest.json` in the ZIP. Separate light and dark previews help check legibility. 请自行核对动作和含义，插件不会代为上架。Check the poses and meanings before submitting to WeChat yourself.
- **广告 / Ad**　三镜头按 2、3、3 秒剪成 8 秒竖片，成片作为一个片段进入时间线。Three shots of 2, 3 and 3 seconds form one 8-second timeline clip. `spot.mp4` (720 × 1280, 30 fps, H.264/AAC), `storyboard.jpg`, `storyboard.json` and `score.wav` (48 kHz stereo). 默认本机合成配乐。Lyria 4 默认关闭，启用需选择已开通付费服务的 Gemini API Key。The default soundtrack is composed locally. Optional Lyria 4 costs extra and requires paid Gemini API key mode.

### 实测作品 · Sample outputs

<p align="center">
  <img src="./screenshots/flagship-gear.png" alt="游戏装备工厂 · Game Gear Foundry offline inventory" width="90%" />
</p>

| 微信表情包工厂 · WeChat Sticker Factory | AI 电商广告导演 · AI Product Ad Director |
| --- | --- |
| <img src="./screenshots/flagship-stickers.png" alt="24 枚表情预览 · Sticker sheet preview" width="100%" /> | <img src="./screenshots/flagship-product.jpg" alt="商品短片分镜 · Product video storyboard" width="100%" /> |

这些作品来自上方的 Mac 付费实测。商品短片用三张 AI 分镜在本地剪辑，配乐由 Lyria 4 生成。使用「本地制作」时，插件会用你提供的一张商品图编排三个镜头并在本机合成配乐。

These examples come from the paid Mac test above. The product video uses three AI-generated stills edited locally with a Lyria 4 soundtrack. In **Local** mode, the editor creates three shots from one supplied product photo and composes the music locally.

## 运行环境与中断处理 · Setup and recovery

[Mac](FLOW_QUICKSTART.md)、[Windows x64](WINDOWS_QUICKSTART.md) 和 [Linux](LINUX_QUICKSTART.md) 均需 Python 3 和 Pillow 9.1+，Linux 另需 Node.js 22+。广告需 FFmpeg（libx264、AAC）及 FFprobe，使用 Lyria 时还需 `loudnorm`。中文文案缺字时请安装思源黑体或 Noto Sans CJK。

All three platforms require Python 3 and Pillow 9.1+. Linux also requires Node.js 22+. Ads require FFprobe and FFmpeg with libx264 and AAC, plus `loudnorm` for Lyria. Install a matching font such as Noto Sans CJK if captions cannot render.

### 下载慢或任务中断 · Slow downloads and interrupted runs

- 三套工作流按顺序逐张请求 1K 原图，已验证的旧版 2K 原图仍可复用。等待响应头的时限为图片 8 分钟、配乐 6 分钟。收到响应头后，连续 90 秒没有新数据就停止。每次请求最多 9 分钟，宿主或代理也可能提前断开。
- 服务中断、导出失败或主动取消后，不会自动重试。已提交的请求仍可能收费，请先查用量和工程内的 `workflows/<runId>/`。若断开时服务来不及保存记录，仍可查看已落盘的文件。不能续传半张图。
- 在同一工作流的 AI 面板中勾选「复用」。若原工程没有打开，可点「查找中断任务」查看最近 40 个工程，在列表里选择来源，再勾选复用。只有已保存校验记录的完整图片可选。保持原主题和参考图不变，核对剩余请求数后再确认。文件或输入不匹配时会停止。复用会新建工程。
- 图片齐全时可确认本地制作，无需 Key，也不上传参考图。广告恢复时默认用本机配乐。原工程保留已保存的 Lyria 音轨，重新勾选 Lyria 会另发一次付费请求。
- 也可以手动补齐装备或表情原图，在「本地制作」选齐整套。广告本地模式只收一张商品图。已有分镜可以手动导入时间线。

Requests run one at a time, using 1K for new images. Verified 2K originals are still reusable. Each request waits up to 8 minutes for image headers or 6 minutes for music headers. Once headers arrive, 90 seconds without new data stops the transfer. Each request has a 9-minute overall limit. The host or proxy may disconnect sooner.

1. After failure or cancellation, check provider usage. Submitted requests can be billed even if the result never arrives. Nothing is retried automatically. Inspect files in the project's `workflows/<runId>/` if the service stopped before it could save a recovery record. A partial download cannot be resumed.
2. In the same workflow, choose AI mode. Check **Reuse** in the original project, or choose **Find interrupted runs** to select a source from the last 40 projects and then check **Reuse**. Only completed, verified images qualify. Keep the same theme and reference. Review the remaining requests before confirming. Changed or missing files stop the run. Recovery creates a new project.
3. With all images saved, confirm a local render without a key or upload. Ads default to a local score. Any saved Lyria track stays in the original project. Selecting Lyria again requests new music and can incur another charge.
4. You can also supply a complete set of gear or sticker sheets in **Local**. Local ads take one photo. Saved scenes can be imported into the timeline manually.
