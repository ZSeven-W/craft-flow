# Flow Pack Authoring Guide (`FLOW_PACK_AUTHORING.md`)

A **Flow Pack** is a single self-contained folder that plugs directly into **Craft Flow**'s Open Workflow Ecosystem. Drop a folder containing `flow.json` into:

- **Personal Global Extensions**: `~/.craft-flow/workflows/<slug>/`
- **Workspace Extensions**: `<workspace>/.craft-flow/workflows/<slug>/`

Click **Refresh** in Craft Flow's `工作流 (Flows)` panel (or call `list_workflows`) and your Flow Pack immediately receives:
- An auto-generated Obsidian Atelier input form;
- Optional pinning directly onto Craft Flow's left rail;
- Full AI-Native MCP execution (`run_flow_pack`);
- Automatic output attachment to the active project & Scene Builder timeline.

---

## Two Progressive Runtime Levels

| Level | `runtime` | Required Files | Security Model | Best For |
| :--- | :--- | :--- | :--- | :--- |
| **Level 1 (Recommended)** | `"declarative"` | `flow.json` only | No arbitrary script execution; only chains the 11 verified built-in primitives, with external L1 file inputs scoped to user-supplied `image` inputs & run artifacts (plus active/explicit project layers when `projectScope="active"` or `projectId` is given) | Multi-step NB3 pipelines: covers, e-commerce swaps, photo revive, diorama MP4s, sticker reels |
| **Level 2 (Scripted)** | `"script"` | `flow.json` + `run.py` (or `run.mjs`) | Protected by **UI-Only Whole-Directory SHA-256 Trust Gate** (binds `flow.json`, `preSteps`, entry script & all helper files; rejects symlinks; blocks binary files in untrusted packs; requires full-source load for text files &gt; 48 KB before trust; executes a read-only digest-reverified snapshot copy with minimal non-secret env; agents cannot self-trust) | Custom Pillow/OpenCV/FFmpeg/Node algorithms (e.g. `naked-eye-3d` pop-out frames, lenticular interlacing, WeChat spec grids) |

---

## `flow.json` Schema Reference

```json
{
  "schemaVersion": 1,
  "id": "my-custom-flow",
  "name": "My Custom Flow",
  "zhName": "我的自定义工作流",
  "badge": "FLOW",
  "category": "effects",
  "author": "Your Name",
  "version": "1.0.0",
  "description": "One-sentence explanation shown on the card and hover tooltip.",
  "runtime": "declarative",
  "projectScope": "new",
  "inputs": [
    {
      "id": "imagePath",
      "label": "Source Image",
      "type": "image",
      "required": true,
      "placeholder": "Upload or enter local image path"
    },
    {
      "id": "style",
      "label": "Style Preset",
      "type": "select",
      "default": "warm",
      "options": [
        { "value": "warm", "label": "Warm Editorial" },
        { "value": "dark", "label": "Obsidian Studio" }
      ]
    },
    {
      "id": "intensity",
      "label": "Effect Intensity",
      "type": "number",
      "min": 0.5,
      "max": 2.0,
      "step": 0.1,
      "default": 1.0
    },
    {
      "id": "addMusic",
      "label": "Add a scored 8-second clip (separate API charges)",
      "type": "boolean",
      "default": false
    },
    {
      "id": "musicModel",
      "label": "Music model (Gemini API pricing)",
      "type": "select",
      "required": true,
      "default": "lyria-3.5",
      "options": [
        { "value": "lyria-3.5", "label": "Lyria 3.5 · $0.08 per request" },
        { "value": "lyria-4", "label": "Lyria 4 · $0.10 per request" }
      ]
    }
  ],
  "steps": [
    {
      "id": "extract",
      "action": "nb3.extract",
      "args": { "imagePath": "{{inputs.imagePath}}", "layerCount": 3 }
    },
    {
      "id": "polish",
      "action": "nb3.polish",
      "args": { "prompt": "Harmonize lighting in '{{inputs.style}}' studio mood" }
    },
    {
      "id": "score",
      "action": "audio.music",
      "when": "{{inputs.addMusic}}",
      "args": { "model": "{{inputs.musicModel}}", "prompt": "Soft piano over a steady pulse", "bpm": 90 }
    },
    {
      "id": "mix",
      "action": "timeline.render",
      "when": "{{inputs.addMusic}}",
      "args": {
        "clips": [{ "path": "{{steps.polish.path}}", "durationSec": 8 }],
        "bgmPath": "{{steps.score.path}}",
        "bgmStartSec": 2,
        "bgmFadeSec": 0.5
      }
    }
  ],
  "nextModule": "extract"
}
```

### Supported Input Field Types (`inputs[].type`)
- `text` — single-line input
- `textarea` — multi-line prompt input
- `select` — dropdown (`options: [{ value, label }]`)
- `number` — tactile slider (`min`, `max`, `step`, `default`)
- `boolean` — styled checkbox toggle
- `image` — local path field + built-in file upload button

---

## Built-In Level 1 Primitives (`steps[].action` &amp; `preSteps[].action`)

Template interpolation supports `{{inputs.<id>}}` and `{{steps.<stepId>.<field>}}`. Add `"when": "{{inputs.flag}}"` to conditionally skip a step when falsy or empty.

| Action | Description | Key `args` |
| :--- | :--- | :--- |
| `nb3.extract` | Decompose image (or text) into 2–6 RGBA layers | `imagePath`, `prompt`, `layerCount`, `imageSize`, `aspectRatio`, `title` |
| `nb3.svg` | Generate/convert editable layered SVG | `prompt`, `imagePath`, `aspectRatio`, `imageSize`, `title` |
| `nb3.stickers` | Generate native RGBA sticker sheet + auto-slice PNGs | `prompt`, `imagePath`, `count`, `style`, `imageSize` |
| `nb3.formfill` | Sculpt text into physical materials/objects | `text`, `material`, `backgroundMode`, `aspectRatio`, `imageSize` |
| `nb3.edit` | Single-layer `prompt_edit`, `upscale`, `cutout`, `outpaint` | `layerIndex`/`layerName`, `operation`, `prompt`, `targetSize`, `aspectRatio` |
| `nb3.polish` | Headless composite + NB3 lighting harmonization | `prompt`, `imageSize` |
| `compositor.parallax` | Render 30/60fps 2.5D parallax MP4 from current layers | `motion`, `durationSec`, `fps`, `intensity` |
| `audio.music` | Generate a Lyria score and set it as the project's background music | `model`, `prompt`, `mood`, `bpm`, `instrumental` (default `true`) |
| `audio.tts` | Generate Gemini 3.8 Flash TTS WAV voiceover | `text`, `voiceName`, `stylePrompt` |
| `video.generate` | Generate a clip via `kinetic` (default), custom `veo` or [Omni](#omni-video-steps) | `provider`, `prompt`, `startImagePath`, `endImagePath`, `aspectRatio`, `durationSeconds`, `motion`, `operation`, `resolution`, `sourceVideoPath`, `previousInteractionId`, `ingredients` |
| `timeline.render` | Stitch video/still clips + crossfade + mix BGM/voiceover | `clips`, `useProjectStickers`, `bgmPath`, `bgmVolume`, `bgmStartSec`, `bgmFadeSec`, `voicePath`, `voiceVolume`, `transitionSec` |

### Omni video steps

For `video.generate`, set `provider` to `"omni"` explicitly to use the separately billed Omni 1.2 Flash API. It does not use Google Flow credits. The default operation is `generate`. For `extend` or `edit`, pass either the previous step’s `interactionId` as `previousInteractionId` or a local `sourceVideoPath`. Both operations require the explicit Omni provider.

Use `durationSeconds` (or `durationSec`), `resolution` and `aspectRatio` to specify the output. Each item in `ingredients` needs a `path` to a reference image. External declarative packs must supply reference images explicitly in `ingredients`. Setting `useIngredients` to `true` cannot grant access to the global library. Use only files explicitly provided through image inputs or files inside the authorized project or run directories.

Later steps can read `videoPath`, `durationSec`, `provider`, `operation` and, when returned, `interactionId` and `resolution`.

### Music billing and timing

The **Lyria API** panel selects Lyria 4 initially. For compatibility, omitting `model` in `audio.music` or `generate_audio` keeps `lyria-3.5`. In version 1.1.0 of `sticker-to-reel`, `old-photo-revive` and `formfill-title-intro`, set `inputs.addMusic` to `true` and `inputs.musicModel` to `lyria-4` to use the newer model. Installed copies of Plaza packs keep their local manifests.

Music generation uses separate API billing and leaves Flow Music credits untouched. The [Gemini API](https://aistudio.google.com/docs/music-generation) charges $0.08 for Lyria 3.5 and $0.10 for each Lyria 4 generation or edit. Other providers may have different rates. Before running a pack with Lyria 4, check that the active provider uses a paid Gemini API key. Earlier steps can incur charges before the score step runs.

Flow Packs support text prompts for music. Use `generate_audio` with `kind="music"` and `model="lyria-4"` for an instrumental MP3/WAV reference (`referenceDataUrl`, 3–307 seconds, up to 6 MiB) **or** an edit (`editTrackId` of a track with `canEdit=true` in the same project, plus a change request in `prompt`). An edit creates a new take and leaves the current mix intact. Only `generate_audio` supports `useGeminiKey=true`, and only with the user's explicit approval to use their configured key at Google's official endpoint for that one Lyria 4 request. Workflow steps cannot switch providers.

Lyria 4 generates about 45 seconds to 5 minutes of music. The example above uses seconds 2 through 10 of the recording for an 8-second clip. Set both timing fields in nonnegative seconds on a step with music. Rendering uses FFmpeg and FFprobe.

- `bgmStartSec` selects a point **within the recording** before its end. Changing tracks resets it to zero unless you supply a new value.
- `bgmFadeSec` sets the length of each fade, capped at half the scene duration. Zero disables fades.

---

## Level 2 Script Contract (`run.py` / `run.mjs`)

For `runtime: "script"`, Craft Flow executes `python3 <entry> --context <context.json>` (or `node <entry> --context <context.json>` for `.mjs`).

- You may declare optional `"preSteps": [...]` using any Level 1 primitive above — e.g. `nb3.extract` — so your script receives ready-made RGBA layer paths in `ctx["project"]["layers"]` without touching Gemini APIs or proxy config!
- Read `ctx["inputs"]`, `ctx["project"]`, `ctx["ingredients"]`, and `ctx["outputDir"]`.
- Write your result JSON to `ctx["resultPath"]`:

```json
{
  "summary": "Rendered 1020x1358 Naked-Eye 3D poster + 4s 30fps MP4.",
  "previewImagePath": "/abs/path/to/poster.png",
  "videoPath": "/abs/path/to/motion.mp4",
  "outputs": [
    { "kind": "image", "label": "Poster PNG", "path": "/abs/path/to/poster.png" },
    { "kind": "video", "label": "Motion MP4", "path": "/abs/path/to/motion.mp4" }
  ],
  "nextModule": "timeline"
}
```

- Video deliverables emitted by L2 scripts (`.mp4`, `.m4v`, `.mov`, `.webm`) undergo container structural inspection **and** FFmpeg 1-frame real video decode verification before being attached to a project — ensure `ffmpeg` is installed whenever an L2 script outputs video. Exporting via `export_project(kind: "video_mp4")` validates MP4 container/codec compatibility and auto-transcodes valid WebM or QuickTime clips to H.264/AAC MP4 (rejecting audio-only or truncated files).

See the complete reference implementation in [`dist/workflows/naked-eye-3d/`](../dist/workflows/naked-eye-3d/).

---

## Sharing and submitting to the Workflow Plaza

**Share without writing code.** In **Workflows → Save as workflow**, select your project, a completed run or a configured workflow. Preview the steps, fees and JSON. Choose **Copy text** or **Download JSON**. Recipients open **Plaza → Import**, preview the content and save a new copy. They supply their own inputs before running. Check names, fixed text and credits before sharing. Never include private media, paths or credentials.

**分享自己的做法。** 在「工作流 → 保存为工作流」选择工程、上次成功运行或当前表单，预览步骤、费用和 JSON。复制文本或下载文件，朋友在「广场 → 导入」预览后即可另存为独立副本。对方需自行替换素材并点击运行。发布前请检查名称、固定文案和署名，移除私有素材、路径和凭据。

**Community catalog** · [Browse the examples](https://github.com/ZSeven-W/craft-flow-community) or [submit an idea](https://github.com/ZSeven-W/craft-flow-community/issues/new?template=flow-pack-submission.yml). For an eligible single-step local timeline or parallax template, follow the [contribution guide](https://github.com/ZSeven-W/craft-flow-community/blob/main/CONTRIBUTING.md). The catalog validates a single declarative flow.json per pack, then a maintainer reviews it. Click **Refresh community** to pick up approved changes.

**社区投稿** · [提交需求或模板](https://github.com/ZSeven-W/craft-flow-community/issues/new?template=flow-pack-submission.yml)。首批只收单步、本地运行的时间线和视差工作流。通过自动校验与人工审核后，用户点「刷新社区」就能看到。多步骤、含脚本或需要付费 API 的工作流请走[主仓提案](https://github.com/ZSeven-W/craft-flow/issues/new?template=flow-pack-submission.yml)。

**Other sources** · Run `node scripts/validate-flow-pack.mjs <your-pack-dir>` in the source checkout before sharing a custom workflow folder. For multi-file L2 packs, list relative helper files in `files`. You can share a public HTTPS GitHub folder URL for manual import. The user must review and approve external scripts before they run.
