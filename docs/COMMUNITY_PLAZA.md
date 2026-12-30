# Workflow Plaza · 工作流广场

[English home](../README.md) · [中文首页](README.zh-CN.md) · [Community catalog · 社区仓库](https://github.com/ZSeven-W/craft-flow-community) · [Flow Pack spec · 开发规范](FLOW_PACK_AUTHORING.md)

**0.5.11** ships with eight packs on [Mac stable](FLOW_QUICKSTART.md), [Windows x64 preview](WINDOWS_QUICKSTART.md) and [Linux preview](LINUX_QUICKSTART.md). To try a community example there, copy its **Source URL** from the [community catalog](https://github.com/ZSeven-W/craft-flow-community) into **Workflows → Plaza → Import**. Review the workflow before running it.

**已发布的 0.5.11**（Mac 正式版、Windows x64 和 Linux 预览版）有 8 套工作流。想试社区示例，可到[社区仓库](https://github.com/ZSeven-W/craft-flow-community)复制对应的「导入链接」地址，粘贴到「工作流 → 广场 → 导入」。运行前先查看内容。

**Development branch only · 以下为开发分支功能**

Browse [10 packs](../dist/plaza/registry.json) offline, including WeChat Sticker Slicer and Flow Storyboard Reel. Some workflows call separately billed APIs when run.

开发分支可离线浏览 10 套工作流，新增「微信表情包」和「多镜头成片」。运行前请查看费用说明。标记为「免 Key 本地」的工作流使用现有素材，另行生成素材仍可能消耗积分或产生费用。

## Try a community workflow · 试用社区模板

1. Open **Workflows → Plaza → Refresh community** to fetch the catalog from GitHub. Normal browsing uses bundled entries and the last successful sync. A failed refresh leaves local workflows available.
2. Open **Source**, then choose **Install** or **Update**. The plugin checks the file against the catalog’s SHA-256 and blocks overwriting an unrelated or edited local copy.
3. In **My Flows**, open **Before & After**, choose two matching landscape photos and click **Run**. The default edit is a silent 1280 × 720 MP4 lasting about 4.6 seconds. Installation alone never runs a workflow.

**中文步骤**

1. 点「工作流 → 广场 → 刷新社区」从 GitHub 获取目录。平时浏览使用离线目录和上次同步的缓存，刷新失败仍可使用本机工作流。
2. 在「社区」里点「查看源码」，再选择「安装」或「升级」。插件按目录中的 SHA-256 校验文件，遇到同名的本地工作流或改过的副本会阻止覆盖。
3. 到「我的」打开「原图与成片对比」，按原图、成片的顺序选两张构图相近的横图，点「运行」。默认输出约 4.6 秒的 1280 × 720 无声 MP4。安装不会自动执行。

### Local requirements · 本机依赖

On Mac, Windows x64 and Linux, use FFmpeg with libx264 and FFprobe for video. Layer parallax also needs Python 3 and Pillow 9.1+ with at least two visible layers in the active project. Linux requires Node.js 22+. See the platform guides above for host setup. These requirements do not imply live verification on every OS.

Mac、Windows x64 和 Linux 的视频合成都请准备支持 libx264 的 FFmpeg 和 FFprobe。视差渲染还需 Python 3、Pillow 9.1+，以及当前工程中的至少两个可见图层。Linux 另需 Node.js 22+。安装步骤见页首平台指南，各平台实测范围以发布说明为准。

## Save and remix · 另存和复用

Open **Workflows → Save as workflow** and choose a source. 打开「工作流 → 保存为工作流」，选择下列来源之一。

| Source · 来源 | What the template keeps · 可复用内容 |
| --- | --- |
| Template from current project · 从当前工程提取模板 | Pick one recorded operation. Timeline keeps shot timing, motion and transitions. Parallax uses the latest motion on the recipient’s layers. SVG, stickers and layer extraction require an API. · 工程保存后选一种已有操作。时间线保留镜头时长、运镜和转场，视差复用最近一次运镜。生成 SVG、贴纸和拆层需另行配置 API。 |
| Last successful run · 最近一次成功运行 | The installed pack must match the recorded version and files. For older or changed packs, use the current form. · 取本工程最近一次成功记录。缺少版本信息或工作流文件已变时，改选当前表单并重新核对。 |
| Selected workflow & form settings · 选中的工作流与表单参数 | Reuse supported settings from the current form without running it. · 直接从表单提取可复用设置，无需先运行。 |

**Preview workflow** shows the steps, inputs, costs and omissions. Only numbers, switches and listed choices from your form carry over. The form’s prompts, free text, paths and media stay out. Fixed text in the workflow steps may still be included. Open **Review shared text** to check it along with the public name and author before choosing **Copy text** or **Download JSON**. You can also **Save to My Flows** to keep a separate copy.

点「预览工作流」核对步骤、所需输入、费用和未能还原的内容。表单值只保留数字、开关和预设选项，原提示词、自由文本、本机路径和素材不会随表单导出。名称、署名和步骤里写死的文案可能随文件分享，请展开「查看分享内容」逐项检查，再「复制分享文本」或「下载 JSON」。点「保存到我的工作流」可另存独立副本。

**Receiving a shared template** · In **Plaza → Import**, paste the text or choose a JSON file, then select **Preview workflow → Save & remix**. Add your own inputs and click **Run** when ready. The shared JSON can reference a supported built-in script by version and digest. The recipient needs the same local script and must review the copy before running. Use the separate full-pack installer for third-party scripts.

**收到模板后**　在「广场 → 导入」粘贴文本或选择 JSON 文件，点「预览工作流 → 保存并做同款」。换上自己的素材，确认后手动运行。内置脚本预设只分享引用，本机版本与文件摘要都要匹配。保存副本后仍需审阅源码、确认信任。第三方脚本请走「从 GitHub 或本地目录安装完整工作流包」。

## Submit to the community catalog · 向独立社区仓投稿

- **Share an idea** · [Submit to community](https://github.com/ZSeven-W/craft-flow-community/issues/new?template=flow-pack-submission.yml) opens a public GitHub form. Describe the task, materials, steps and result in English or Chinese. Opening the form does not upload a project or publish anything.
- **Submit a working pack** · Follow the [community contribution guide](https://github.com/ZSeven-W/craft-flow-community/blob/main/CONTRIBUTING.md). The current catalog accepts a single local declarative step, `timeline.render` or `compositor.parallax`, in `packs/community-<slug>/flow.json`. No scripts, API charges, downloads or embedded media. Only required image inputs and bounded numbers are accepted. Adapt your exported JSON to the sample ID, bilingual labels and parameter limits. Use the community checker to generate `registry.json`, test locally and open a PR for review.

- **有想法就能投**　「向社区投稿」只打开 GitHub 公开表单。用中文或英文写清谁会用、输入素材、处理步骤和结果，有作品可附公开链接与署名。打开表单不会上传工程或自动发帖。
- **有成品可提 PR**　按[社区仓投稿指南](https://github.com/ZSeven-W/craft-flow-community/blob/main/CONTRIBUTING.md)准备一个 `flow.json`。当前只收单步本机时间线或视差，输入限必选图片和有范围的数字。脚本、收费步骤、远程调用和内嵌素材均不收录。分享文件可作为起点，仍需按示例整理 ID、双语字段和参数，用社区脚本生成索引，并附上本机测试结果。维护者审核后才会进入目录。

## Contribute to the plugin · 主仓投稿

For a script, multiple steps or a workflow with an API dependency, use the main [Flow Pack issue](https://github.com/ZSeven-W/craft-flow/issues/new?template=flow-pack-submission.yml) or pull request template in the source checkout (`.github/PULL_REQUEST_TEMPLATE/flow_pack.md`). Include a public source link, author credit, costs, dependencies and an example output you may share. See [Flow Pack authoring](FLOW_PACK_AUTHORING.md).

含脚本、多步流程或 API 调用的完整工作流包可走上方主仓 Issue 或 PR。请提供公开源码、署名、费用、依赖和有权分享的结果示例。主仓贡献与独立社区目录分别审核。

### Main repository example · 主仓脚本示例

Create `my-local-pack/` with `flow.json` and `run.py`. This small example writes a solid PNG to test the output contract. 这个示例生成一张纯色 PNG，用于验证脚本输出格式。

```json
{
  "schemaVersion": 1,
  "id": "my-local-pack",
  "name": "My Local Pack",
  "zhName": "我的免 Key 工作流",
  "badge": "PACK",
  "category": "social",
  "author": "Your Name",
  "authorUrl": "https://github.com/yourhandle",
  "community": true,
  "noApiKey": true,
  "version": "1.0.0",
  "description": "生成一张 512 × 512 的纯色 PNG，检查脚本输出。",
  "enDescription": "Write a solid 512 × 512 PNG to check script output.",
  "runtime": "script",
  "projectScope": "new",
  "entry": "run.py",
  "inputs": [],
  "nextModule": "flows"
}
```

`run.py` · Python 3 + Pillow

```python
#!/usr/bin/env python3
import argparse, json, os
from PIL import Image

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--context", required=True)
    ctx = json.load(open(p.parse_args().context, encoding="utf-8"))
    out_dir = ctx["outputDir"]
    os.makedirs(out_dir, exist_ok=True)
    # Process ctx["inputs"] / ctx["project"], write artifacts into out_dir
    out_png = os.path.join(out_dir, "output.png")
    Image.new("RGB", (512, 512), (11, 12, 16)).save(out_png)
    json.dump(
        {
            "summary": "Local processing complete (zero API keys).",
            "previewImagePath": out_png,
            "outputs": [{"kind": "image", "label": "Output PNG", "path": out_png}],
            "nextModule": "flows",
        },
        open(ctx["resultPath"], "w", encoding="utf-8"),
        ensure_ascii=False,
        indent=2,
    )

if __name__ == "__main__":
    main()
```

### Test and submit · 测试与提交

1. Put the folder in `~/.craft-flow/workflows/<id>/` or `<workspace>/.craft-flow/workflows/<id>/`. In **Workflows → My Flows**, click **Refresh**. Inspect external scripts and confirm trust before running on test media.
2. For a main-repo PR, add the folder to `src/plaza/packs/<id>/` and its entry to [`src/plaza/registry.json`](../dist/plaza/registry.json). Include `author`, an optional HTTPS profile, `community: true` and a truthful cost declaration.
3. Validate the individual pack and run the repository checks from the main checkout.

**中文步骤**

1. 将完整文件夹放入用户或工作区的 `.craft-flow/workflows/<id>/`，点「工作流 → 我的 → 刷新」。用测试素材运行，检查实际输出。
2. 主仓 PR 将工作流放入 `src/plaza/packs/<id>/`，在 `src/plaza/registry.json` 登记作者、可选 HTTPS 主页、社区标记和费用信息。
3. 在主仓根目录执行以下检查，将示例目录替换为自己的 ID。

```bash
node scripts/validate-flow-pack.mjs src/plaza/packs/my-local-pack
npm run validate:packs
npm run build && npm test
```

**Review rules · 审核规则**

- Keep sources readable, text-only and free of personal paths and credentials. Exclude binaries, symlinks and `__pycache__`. Keep the pack within 8 MB. Mark `noApiKey: true` only for fully local processing without paid calls, telemetry or remote downloads.
- External scripts require explicit trust in Craft Flow. A change to any file invalidates the trusted whole-directory SHA-256. Check what the script reads and writes before granting trust. The hash checks for changes and cannot establish safety.
- 只提交可读的纯文本源码，包大小不超过 8 MB。去掉个人路径、凭据、二进制文件、符号链接和缓存。仅在全程本地处理、无收费调用、无遥测与远程下载时标记 `noApiKey: true`。
- 外部脚本须由用户在界面审查并确认信任。目录里任一文件改动后都要重新核对。SHA-256 用于检测文件变化，授权前仍要检查脚本读写的内容。

**Source examples · 主仓示例** · [WeChat Sticker Slicer](../dist/workflows/wechat-sticker-pack/flow.json) · [Flow Storyboard Reel](../dist/workflows/flow-storyboard-reel/flow.json) · [Naked-Eye 3D](../dist/workflows/naked-eye-3d/flow.json)
