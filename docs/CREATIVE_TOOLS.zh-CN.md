# Craft Flow 创作工具指南

[返回首页](./README.zh-CN.md) · [English](./CREATIVE_TOOLS.md) · [工作流编写指南](./FLOW_PACK_AUTHORING.md)

## 先选创作方式

| 想做什么 | 从哪里开始 | 怎样计费 |
| --- | --- | --- |
| 用自己的 Google Flow 积分生图、生视频 | 在 Craft Flow 点 **登录 Google Flow** 或 **Google Flow**，核对账号和项目，点 **查看所需积分**。 | 先看报价，再决定是否确认。积分由 Google Flow 结算。这条路径无需 API Key 或 Chrome 扩展。 |
| 在 Mac 和 Linux 正式版、Windows 预览版用 [Flow Music](#lyria-4) 积分配乐 | **配音乐 → 音轨工坊 → Flow Music**。可连接浏览器中的音乐对话，或导入下载好的音轨。 | 音乐积分独立结算，余额可能延迟更新。 |
| 通过 API 拆层、生成 SVG、配乐、旁白或视频 | 在 **设置** 里选择 Gemini API Key 或 Vertex AI。使用前核对服务、项目和计费方式。 | 按对应服务单独计费。一次工作流可能发起多次请求。在 Flow 面板切换 Gmail 不会更改 API 设置。 |
| 摆放图层、改 SVG 文案、剪辑已有素材 | 在编辑器或时间线打开现有文件。 | 这些操作在本机完成。渲染和导出可能需要下文列出的本机软件。 |

**生视频有两个入口。** 面板初始选中 Google Flow。聊天工具 `generate_video` 默认使用 Omni API，不能使用 Flow 积分。选 `auto` 也可能调用外部服务。想在本机给现成图片加运镜，请选 **Kinetic 本地**，提供有效首帧并使用生成功能。未提供首帧时，Kinetic 可以复用工程里至少两张可见图层。如果两种素材都没有，输入了提示词，就会先调用图片 API 生成首帧。**续写** 和 **编辑** 使用 Omni API。

<a id="lyria-4"></a>

## 用 Lyria 4 给短片配乐 · 0.7.0

**Flow Music 仍属实验功能。** Mac 默认使用 Chrome，也可在 Google Flow 面板选择 Ego-lite，在它的 **Craft Flow** 工作区只保留一个音乐对话。Windows 支持 Chrome 或 Edge。Linux 可按[安装指南](LINUX_QUICKSTART.md)连接 Chrome、Chromium 或 Edge。 点左侧 **配音乐**，在 **音轨工坊** 选择来源。

### Flow Music · 免 API Key

Mac 上已用 Chrome 在独立工程中完成一次生成和自动入轨。Ego-lite 全流程仍待实测。Windows 11 已验证从原对话取回已有歌曲。**音乐积分与图片、视频积分分开计算。** 余额可能延迟更新，官网不一定会在发送前显示单次扣点和出歌数量。

1. 在 **Flow Music** 点 **打开 Flow Music**。若已看到原对话可直接连接。按官网提示登录，自行决定是否授权 [Google One 会员权益](https://support.google.com/flow/answer/17083870?hl=zh-Hans)。在制作人设置里选 **Lyria 4**，保持对话标签页选中、窗口未最小化。
2. Mac 使用 Chrome 时，确认 Antigravity 已有辅助功能权限。使用 Ego-lite 时，操作完网页后交回工作区。点 **连接当前音乐对话**。核对账号、模型和音乐积分余额，写下配乐描述，例如「轻柔的毛毡钢琴与木吉他，6/8 拍，纯器乐」。
3. 点 **准备官网草稿**，插件只会填写官网输入框。核对文字并接受未知扣点后，点 **发送一次 · 扣点未知**，等到面板提示可以关闭。保持原对话选中和插件服务运行，后台查收最长 30 分钟。
4. 只有一首匹配时，插件会尝试自动取回。如果同一条回复里能识别出 2 至 4 首歌，请在音轨工坊按标题和时长选一首导入。选曲不会再次发送生成请求。Ego-lite 直接接收下载，其他浏览器最多用 60 秒在所选下载目录中匹配本次文件。时间线没有配乐时会自动加入。已有配乐时，新曲只存入 **工程音轨**，原配乐保留。

**没收到配乐？** 先检查原对话。使用文件夹取回时，还要核对所选下载目录。回到原工程，重新连接同一账号与对话，点 **检查作品**。手动检查会停止自动查收，不会重发请求。**结束本机跟踪** 只清除待取回记录，不会取消官网创作。已有文件可点 **导入本地音乐**，选择 MP3 或 WAV（最大 64 MiB），导入全程在本机完成。

**取回已有歌曲**　如果在别的设备生成过配乐，本机没有待取回任务，在浏览器中选中原对话，点 **查找对话里的成曲**。核对账号、曲名和时长，两分钟内点 **取回这首 MP3** 或从候选列表里选一首。Windows 11 已验证已有歌曲取回和重开工程后的背景音轨。新歌发送后无人值守取回仍待实测。

### Lyria API · 单独计费

使用你选定的付费 Gemini API Key。选 **Lyria 4**，输入风格，例如「轻柔钢琴，最后八小节加入弦乐」。可勾选 **纯音乐**，也可点 **添加器乐参考**，选择无歌声、无说话声的 MP3 或 WAV（建议 3–30 秒，最大 6 MiB）。点击生成时，插件才会把参考文件发到配置的 API。[Gemini API](https://aistudio.google.com/docs/music-generation) 对 Lyria 4 每次生成或修改收取 0.10 美元，不使用会员积分。

**改一小段。** 在可编辑的 Lyria 4 音轨旁点 **修改 · API**，输入「只把第 20–30 秒的鼓点换成轻打击乐，保留旋律」，确认生成新版本。原音轨保留。导入的文件没有这项修改记录。

### 在剪成片里使用配乐

**从喜欢的段落开始。** 在 **工程音轨** 试听，点 **挂入时间线**。若音轨标有 **已挂入时间线**，直接打开 **剪成片**。播放原曲，听到合适的位置点 **设为入点**，也可以直接填 **配乐入点（秒）**。将 **淡入淡出各（秒）** 设为 1，配乐会在片头淡入一秒、片尾淡出一秒。设为 0 可关闭。渲染时配乐自动裁切或循环到片尾。

聊天生成配乐使用单独计费的 API。调用 `generate_audio` 时指定 `kind="music"` 和 `model="lyria-4"`。省略模型时仍用 3.5。带配乐的三套工作流也需单独选择 Lyria 4，启用配乐才会调用音乐 API。

## 试做三个例子

- **只查价，不提交。** 在 Google Flow 面板选 **生图**，输入「清晨的湖面上漂着一只白色纸船」，点 **查看所需积分**，停在报价页即可。余额没显示时，请在官网头像下核对。
- **复用现有图层，本地做动画。** 工程已有至少两张可见图层时，可以在聊天里说「用当前工程的图层跑 `naked-eye-3d`。把 `imagePath` 留空，用 `warm-comic` 画框，把 `popScale` 设成 1.24，导出海报和 MP4。图层不足就停止。」
- **用 API 做可改字的封面。** 确认计费方式后，试试「运行 `xhs-vertical-cover`，标题用《田野笔记》，在侧栏打开生成的 3:4 分层 SVG。」双击文字图层就能在本机改标题。

## 实机画廊

下方截图与作品来自 0.2 版。涉及 API 的示例使用了单独配置的服务。当前界面及可用模型可能有变化。

<table>
<tr><th width="50%">拆图层 · API 拆分与本地预览</th><th width="50%">生视频 · Omni API</th></tr>
<tr>
<td><img src="./screenshots/zh-extract-3d.png" width="100%" alt="四张透明图层在 3D 视图中分开展示" /></td>
<td><img src="./screenshots/zh-video-omni.png" width="100%" alt="视频预览与 Omni 生成、编辑选项" /></td>
</tr>
<tr><th>改矢量 · API 生成与本地编辑</th><th>工作流广场 · 浏览模板</th></tr>
<tr>
<td><img src="./screenshots/zh-svg-editor.png" width="100%" alt="SVG 编辑器中的可编辑标题和内嵌照片" /></td>
<td><img src="./screenshots/zh-plaza.png" width="100%" alt="按分类展示的工作流卡片" /></td>
</tr>
<tr><th>破框裸眼 3D · 本地渲染</th><th>贴纸组 · API 生成与本地切图</th></tr>
<tr>
<td align="center"><img src="./screenshots/naked-eye-3d-demo.webp" width="76%" alt="前景主体越过画框的动态海报" /><br /><a href="./screenshots/naked-eye-3d-poster.png">查看海报原图</a></td>
<td align="center"><img src="./screenshots/stickers-rgba-real.png" width="84%" alt="透明底橘猫模切贴纸整板" /></td>
</tr>
<tr><th>改空间 · 家具布局</th><th>脚本审阅 · 本机授权</th></tr>
<tr>
<td><img src="./screenshots/blueprint-2d.png" width="100%" alt="平面图里可以移动家具" /></td>
<td><img src="./screenshots/source-audit-modal.png" width="100%" alt="外部脚本首次授权前的工作流文件审阅界面" /></td>
</tr>
</table>

## 12 个创作模块与聊天工具

聊天与侧栏共享本机工程。`get_studio_state` 可以查看工程状态，`open_studio` 可以把改好的工程打开在侧栏。使用 Google Flow 积分时，账号、报价与提交都由你在面板确认。

| 模块 | 能做什么 | MCP 工具 |
| --- | --- | --- |
| 拆图层 | 用 API 将图片拆成 2–6 张 RGBA 图层。在本机移动、裁剪或用 3D 视图检查。蒙版重绘、扩图、超分和 Polish 光影融合会调用 API。 | `extract_layers`、`update_layers`、`add_layer`、`edit_layer`、`polish_project` |
| 改矢量 | 用 API 生成分层 SVG。在本机查看分组，修改文字、变换和滤镜。内嵌图片的 AI 精修会调用 API。 | `generate_layered_svg`、`inspect_svg`、`edit_svg` |
| 参考库 | 管理角色、商品和风格参考图。支持参考图的 API 请求可带入最多 14 张已启用的图片，部分模型上限更低。 | `manage_ingredients` |
| 视差片 | 在本机将图层渲染成 30 或 60 帧每秒的 MP4。支持环绕、推进、横移、呼吸和揭幕。 | `render_parallax` |
| 多图拼 | 在本机摆放图片。自动抠前景和 Polish 光影融合会调用 API。 | `create_collage` |
| 贴纸组 | 用 API 生成透明贴纸整板，再在本机裁成单张 PNG。 | `create_stickers` |
| 涂鸦画 | 在空白画布或照片上画草图，再交给图片 API 生成作品。 | `run_image_brush` |
| 材质字 | 用 API 把文字塑造成玻璃、陶土等材质。 | `create_form_fill` |
| 改空间 | 用 API 分析和重绘房间，在本机平面图里调整家具布局。 | `blueprint_studio` |
| 生视频 | 面板可选 Google Flow。聊天工具支持 Omni、已配置的 Veo 和 Kinetic，使用条件见上文。 | `generate_video` |
| 配音乐 | Mac 和 Linux 正式版、Windows 预览版可在面板试用 Flow Music，也可通过 API 请求 Lyria 配乐或 Gemini 旁白。 | `generate_audio`（仅 API） |
| 剪成片 | 在本机裁剪镜头、混合配乐和旁白、把现有字幕压入画面，再导出成片。自动转写语音会调用 API。 | `build_scene_timeline`、`caption_video`、`export_project` |

**工作流** 页另有 `list_workflows`、`run_flow_pack`、`create_flow_pack` 和 `manage_flow_packs`。`flow_browser_task` 专供内置浏览器实验模式接收明确发起的请求。使用普通 Chrome 连接时无需发起聊天任务。

## 13 套内置工作流和 6 套社区示例

在 **工作流 → 广场** 中先看源码和选项，再决定是否运行。可以把已安装的工作流钉选到侧栏，也可以从本机文件夹或 GitHub 导入。运行前请核对哪些步骤会调用外部服务。

| 工作流 | 产物 | 哪些步骤使用 API |
| --- | --- | --- |
| `gear-foundry` | 100 枚透明游戏图标、图集和离线图鉴 | 用 10 张素材图本地制作，或输入主题付费生图 10 次 |
| `sticker-factory` | 24 枚透明表情、封面和图标 | 用 4 张素材图本地制作，或用角色参考图付费生图 4 次 |
| `commerce-director` | 8 秒竖屏有声短片 | 用 1 张商品图本地制作，或付费生图 3 次并可选 Lyria 4 配乐 |
| `wechat-sticker-pack` | 贴纸切图、表情包 ZIP 和本地预览页 | 本机处理，需 Python 3 和 Pillow。请提供已有贴纸图。 |
| `flow-storyboard-reel` | 用现有视频和图片剪成短片，可加字幕和配乐 | 本机处理，需 Python 3、Pillow、FFmpeg 和 FFprobe。 |
| `naked-eye-3d` | 破框海报，可选 30 帧每秒的 MP4 | 「本地两张图」和「当前图层」只做本地合成。「单图拆层」会调用单独计费的 API。 |
| `ecommerce-studio` | 商品棚拍换景图 | 拆层、编辑和光影融合 |
| `xhs-vertical-cover` | 可改字的 3:4 竖版封面 | 生成 SVG |
| `mini-city-diorama` | 微缩城市环绕镜头 | 生成图层，随后在本机渲染 |
| `old-photo-revive` | 带轻微运镜的老照片 | 拆层及可选配乐 |
| `formfill-title-intro` | 16:9 材质字动态片头 | 生成材质字及可选配乐 |
| `x-article-cover` | 5:2、16:9 或方形分层封面 | 生成 SVG 及可选光影融合 |
| `sticker-to-reel` | 贴纸套组剪成的短片 | 生成贴纸及可选配乐。默认勾选配乐。 |

点 **工作流 → 广场 → 刷新社区** 查看「原图与成片对比」「三镜头竖版画册」等 6 套在线示例。模板需要从 GitHub 安装，运行时用本机 FFmpeg 和 FFprobe 处理自己的照片。选择 **保存为工作流** 可另存工程或表单参数。详见[分享、导入和投稿指南](COMMUNITY_PLAZA.md)。

[装备、表情和电商短片](FLAGSHIP_WORKFLOWS.md)默认使用本地制作，AI 任务中断后可复用已校验的完整图片。广场里还可以[查看社区成片静帧和整理投稿草稿](COMMUNITY_PLAZA.md#previews-and-drafts)。查看静帧不会运行工作流。

### 用两张图制作破框裸眼 3D

[机甲示例素材](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-Mecha-Sample.zip)

内置工作流 1.1.0 提供三种素材来源。在 **工作流 → 破框裸眼 3D → 本地两张图** 依次放入背景和透明前景 PNG，尽量用同尺寸、已对齐的图。确认预览后点击运行，插件会另建工程，导出海报和可选的无声视频。也可以在有图层的工程里选择 **当前图层**，最底下的可见图层作背景。只有 **单图拆层 · API** 会请求 Nano Banana 3。

默认开启的 **自动优化破框边缘** 按透明通道检测前景四边。宽的截面会跟随镜头保持在画布外，细笔画顺着轮廓收尖。它不能还原原图缺失的部位。若构图被推得太靠边，可关闭此项。视频需要 FFmpeg，默认 30 fps、长边 1440 像素，关闭高清后长边为 960 像素。

通过 `run_flow_pack` 调用时，在 `inputs` 同时传入 `backgroundPath` 和 `foregroundPath`，省略 `projectId` 和 `imagePath`。设 `protectEdges` 或 `highQuality` 为 `false` 可分别关闭护边或高清。复用现有工程时只传 `projectId` 和渲染参数。

### 自建工作流

把以下内容保存为 `~/.craft-flow/workflows/warm-poster/flow.json`，再刷新 **工作流**。运行时会请求图片 API。若只想在当前工作区使用，可改放到 `<workspace>/.craft-flow/workflows/warm-poster/`。

```json
{
  "schemaVersion": 1,
  "id": "warm-poster",
  "name": "Warm Poster",
  "zhName": "暖调海报",
  "runtime": "declarative",
  "inputs": [
    { "id": "headline", "label": "标题", "type": "text", "required": true, "default": "CRAFT FLOW" }
  ],
  "steps": [
    { "id": "cover", "action": "nb3.svg", "args": { "prompt": "暖米色纸纹海报，使用可编辑的标题文字『{{inputs.headline}}』", "aspectRatio": "16:9" } }
  ],
  "nextModule": "svg"
}
```

L1 声明式工作流组合内置操作。L2 脚本工作流会以你的用户权限运行 Python 或 Node.js 脚本。请审阅完整源码，只授权可信来源。Craft Flow 使用 SHA-256 校验已授权文件的完整性，脚本仍能访问当前用户有权限使用的本机资源。输入类型、操作参数和脚本接口详见[工作流编写指南](./FLOW_PACK_AUTHORING.md)。

## 本机软件要求

| 软件 | 什么时候需要 |
| --- | --- |
| [当前平台支持的浏览器](./README.zh-CN.md) | 用于连接 Google Flow。保持项目标签页选中，窗口不要最小化。服务端将 SVG 渲染为 PNG 时也可使用 Chromium。 |
| Python 3 和 Pillow 9.1 以上版本 | 图层合成、裁剪、贴纸切图、平面图、字幕卡片、视差和破框海报 |
| FFmpeg 和 FFprobe | 视频校验、运镜渲染、时间线导出、字幕烧录和转码。单独导入 Flow MP4 也可使用 macOS 媒体组件，Windows 预览版提供 Media Foundation 组件。Windows 11 已验证原片导入。 |

插件找不到工具时，检查插件服务使用的运行环境。可以通过 `CRAFT_FLOW_PYTHON`、`CRAFT_FLOW_FFMPEG` 和 `CRAFT_FLOW_FFPROBE` 指定对应程序，SVG 渲染器另支持 `CRAFT_FLOW_CHROME_PATH`。更改后只需重启 Craft Flow 的 **studio** 服务。

## 文件与常见问题

**作品存在哪里？** 插件优先使用 Antigravity 传入的数据目录，默认备用路径为 `~/.gemini/antigravity/plugin_data/craft-flow/`。启动参数 `--data-dir` 优先于 `CRAFT_FLOW_DATA_DIR`。请保留链接到工程的原始文件，清理数据前先备份工程和参考库。切换 Google 账号后，本机工程仍然共享。

**为什么已经有可用的 API？** 在设置里核对已保存的 Key、环境变量 `GEMINI_API_KEY` 或 `GOOGLE_API_KEY` 以及 Vertex AI 凭据。插件也可读取 `~/.baoyu-skills/.env`、`~/.gemini/.env` 和 `~/.env`。从设置保存的 Key 会写入本机 `config.json`。不要公开该文件，使用自定义网关前请核对请求地址。

**导入失败怎么办？** Google Flow 面板支持不超过 6 MiB 的 PNG、JPEG、WebP，以及不超过 128 MiB 的 MP4。较大的图片可改用支持本机路径的工具。SVG 工程磁盘上限为 128 MiB，单张内嵌图片上限为 6 MiB。拆出大图后，传输的 SVG 文本仍须控制在 7,500,000 字节内，超出时可先精简复杂路径。

**Mac 找不到 FFmpeg？**　Mac 0.7.0 也会在 `~/.local/bin` 查找 ffmpeg 和 ffprobe。把两个可执行文件放在同一目录，重启 Craft Flow 服务后打开设置，复制诊断信息核对检测结果。

**保存或导出失败怎么办？** 遇到 `UNSUPPORTED_STORAGE` 时，请将数据放到支持硬链接的本机磁盘。导出 MP4 时需确认 FFmpeg 能解码源文件。有效的 WebM 或 QuickTime 文件可以转码，损坏的片段需要重新取得原件。
