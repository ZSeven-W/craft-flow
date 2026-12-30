# Craft Flow Community Workflow Plaza Guide · 开放社区工作流广场投稿指南

[Home](../README.md) · [简体中文主站](./README.zh-CN.md) · [Technical Authoring Spec](./FLOW_PACK_AUTHORING.md)

**Craft Flow Workflow Plaza** is open for community creators.
The highest-leverage workflow pattern in Craft Flow is **Zero-API-Key Local Post-Processing**:

1. **Upstream**: Users generate high-craft raw images, video clips, or music with their own **Google Flow / Flow Music membership credits** (zero API key required).
2. **Downstream**: Your **Flow Pack** runs deterministic local Python / Pillow / FFmpeg / Node processing (`noApiKey: true`) inside Craft Flow to turn those raw generations into immediately shippable deliverables (stickers, reels, contact sheets, sprite sheets, printable zines, 3D pop-outs, etc.).

Featured community packs ship directly in the plugin's **Workflow Plaza** with **clickable GitHub / X author attribution** (`author` + `authorUrl`) and a **`Community` / `社区贡献`** badge.

---

## 3-Minute Quick Start (Zero-API-Key Pack) · 3 分钟制作免 Key 工作流

### 1. Create a folder (`my-pack/`) with `flow.json` + `run.py`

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
  "description": "一句话说明工作流解决什么痛点（支持中文）。",
  "enDescription": "One concise sentence describing what this local pack creates.",
  "flowPrompt": "配套的 Google Flow 会员积分生图/生视频推荐提示词（可选，侧栏自动提供一键复制）。",
  "enFlowPrompt": "Optional starter prompt for Google Flow credits (1-click copy in the sidebar).",
  "runtime": "script",
  "projectScope": "active",
  "entry": "run.py",
  "inputs": [
    {
      "id": "imagePath",
      "label": "输入图片（留空自动取当前工程图）",
      "enLabel": "Source image (blank reuses active project)",
      "type": "image",
      "required": false
    }
  ],
  "nextModule": "flows"
}
```

Minimal `run.py` contract (Python 3 + Pillow / FFmpeg, zero extra pip installs):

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

### 2. Test locally in Craft Flow

- Copy your folder into `~/.craft-flow/workflows/<id>/`, click **Refresh** in **Workflows → My Flows**, audit source once in the SHA-256 Trust Gate, and run it!
- Reference real zero-API-key packs already bundled in this repo:
  - [`dist/workflows/wechat-sticker-pack/`](../dist/workflows/wechat-sticker-pack/flow.json) — Chroma-green & corner flood-fill sticker slicer, die-cut outline, WeChat 240×240 + 50×50 tray ZIP & offline HTML QA board.
  - [`dist/workflows/flow-storyboard-reel/`](../dist/workflows/flow-storyboard-reel/flow.json) — Multi-clip video + Ken Burns still stitcher, Obsidian Atelier title slates, Pillow lower-third captions (no `drawtext`), BGM ducking & `-14 LUFS` mastering.
  - [`dist/workflows/naked-eye-3d/`](../dist/workflows/naked-eye-3d/flow.json) — Pop-out 3D poster & 30fps parallax MP4 (supports local pair mode).

### 3. Validate with one command

```bash
node scripts/validate-flow-pack.mjs /path/to/your-pack
# Or validate the full repository catalog before opening a PR:
npm run validate:packs
```

The validator enforces:
- Valid `flow.json` schema (`schemaVersion: 1`, lowercase slug matching folder name, bilingual title/description, valid `inputs[]`).
- **Strict Zero-API-Key guarantee**: packs with `"noApiKey": true` cannot include paid API steps (`nb3.*`, `audio.*`, `video.*`).
- **Clean source hygiene**: UTF-8 text files only (no binaries, symlinks, `__pycache__`, secrets, or personal paths), total size ≤ 8 MB, valid Python/JS syntax (`py_compile` / `node --check`).
- **HTTPS-only attribution**: `authorUrl`, `demoUrl`, and `sourceUrl` must use `https://`.

---

## Two Ways to Submit · 两种投稿方式

### Option A — Instant GitHub Issue Submission (Fastest, no fork needed)
1. Push your pack folder (`flow.json` + `run.py` / `run.mjs`) to any public GitHub repository.
2. Open a **[Flow Pack Submission Issue](https://github.com/ZSeven-W/craft-flow/issues/new?template=flow-pack-submission.yml)** with your GitHub folder URL, author handle (`GitHub` or `X`), and 1–2 output screenshots.
3. Even before review, anyone can install your pack immediately by pasting your GitHub folder URL into Craft Flow's **Workflow Plaza** import bar!

### Option B — Direct Pull Request into Workflow Plaza
1. Fork `ZSeven-W/craft-flow` and place your pack under `src/plaza/packs/<your-pack-id>/`.
2. Add your catalog entry (with `author`, `authorUrl`, `community: true`, and `noApiKey: true` if keyless) to `src/plaza/registry.json`.
3. Run `npm run validate:packs && npm run build && npm test`, then open a PR using the Flow Pack PR template.

---

## Security & Review Rules · 安全与审核准则

- **Whole-Directory SHA-256 Trust Gate**: Every external Level-2 script pack is hashed across all files and requires explicit human inspection in the Craft Flow UI before first execution. Any file change revokes trust automatically.
- **Minimal Environment**: Level-2 scripts execute with a sanitized environment (`CRAFT_FLOW_FFMPEG`, `CRAFT_FLOW_FFPROBE`, `CRAFT_FLOW_PYTHON` only — zero API keys, SSH keys, or browser credentials).
- **No Unwanted Network Calls**: Zero-API-Key packs (`noApiKey: true`) must operate 100% locally on user-provided media without phone-home telemetry or remote downloads.
- **Keep Scripts Auditable**: Keep each script concise (< 48 KB) and readable without obfuscation so users can inspect every line in the Source Audit modal.
