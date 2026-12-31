# 装备、表情与电商广告 · Gear, stickers and product ads

**开发中**　0.6.0 下载包内置 10 套，开发版内置 13 套。下列三套在「工作流 → 广场」中选择，每次新建工程。[6 套社区模板](COMMUNITY_PLAZA.md)另计，刷新社区不会安装这三套。

**In development** · The 0.6.0 downloads include 10 workflows. The development branch has 13. Choose one of the three additions in **Workflows → Plaza**. Each run creates a new project. The six community templates are separate.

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

## 运行环境与中断处理 · Setup and recovery

[Mac](FLOW_QUICKSTART.md)、[Windows x64](WINDOWS_QUICKSTART.md) 和 [Linux](LINUX_QUICKSTART.md) 均需 Python 3 和 Pillow 9.1+，Linux 另需 Node.js 22+。广告需 FFmpeg（libx264、AAC）及 FFprobe，使用 Lyria 时还需 `loudnorm`。中文文案缺字时请安装思源黑体或 Noto Sans CJK。

All three platforms require Python 3 and Pillow 9.1+. Linux also requires Node.js 22+. Ads require FFprobe and FFmpeg with libx264 and AAC, plus `loudnorm` for Lyria. Install a matching font such as Noto Sans CJK if captions cannot render.

**中断后**　已完成的请求可能收费，失败不会自动重试。先查 API 用量和本次工程 `workflows/<runId>/` 内已保存的原图。装备和表情可保留合格原图，补齐缺失或不合格的组后切到「本地制作」，重新选齐整套。广告本地模式只收一张商品图，已生成的分镜可手动导入时间线。若生图、配乐或导出失败，回到该工程的 AI 面板，选中复用已通过检查的原图，确认剩余请求数后才补齐。请保持同一主题和参考图。文件或输入不匹配时会停止，主动取消不适用。已集齐原图时可直接确认本地制作，无需 Key，也不会上传参考图。广告默认改用本地配乐。已有的 Lyria 音轨保留在原工程，重新勾选 Lyria 会另发一次付费请求。

**After an interruption** · Completed requests may be billed. There is no automatic retry. Check provider usage and inspect saved originals under `workflows/<runId>/` in the project. For gear or stickers, keep valid sheets, supply missing or corrected ones and select the full set in **Local**. Local ads take one photo. You can import saved scenes into the timeline manually. If image generation, scoring or export fails, open its project and explicitly select reuse in AI mode. Review the remaining requests before confirming. Keep the same theme and reference. Changed or missing files stop the run. At least one verified image is required. Cancelled runs are excluded. With all images saved, confirm a local render without an API key or upload. Ads default to a local score. Any previous Lyria track stays in the original project. Selecting Lyria again requests new music and can incur another charge.
