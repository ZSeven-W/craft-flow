# Craft Flow creative tools

[Home](../README.md) · [简体中文](./CREATIVE_TOOLS.zh-CN.md) · [Build a Flow Pack](./FLOW_PACK_AUTHORING.md)

## Choose how to create

| What you want | Where to start | How usage is counted |
| --- | --- | --- |
| Make an image or video with your Google Flow credits | In **Craft Flow**, select **Sign in to Google Flow** or **Google Flow**. Verify the account and project, then choose **Check credits**. | The panel shows a quote before you confirm. Google Flow sets the cost. No API key or Chrome extension is needed for this route. |
| Make music with [Flow Music](#lyria-4) credits on Mac, Windows and Linux | **Audio → Audio Studio → Flow Music**. Connect the selected browser chat or import a downloaded track. | Music credits are separate. The site may update the balance after a delay. |
| Generate layers, SVGs, music, narration or a video via an API | **Settings** → Gemini API key or Vertex AI. Check the provider, project and billing before running a tool. | Your provider may charge for each request. A single workflow can make several requests. Switching Gmail accounts in the Flow panel leaves these settings unchanged. |
| Arrange layers, change SVG text or cut existing media | Open existing files in the editor or timeline. | These edits run locally. Rendering and export may need the software listed below. |

**Video has two entry points.** The panel starts on Google Flow. The chat tool `generate_video` defaults to Omni API and cannot spend Flow credits. Its `auto` option can contact a provider. To animate an existing image locally, select **Kinetic Local**, supply a valid start frame and use **Generate**. With no start frame, Kinetic can animate at least two visible project layers. If neither source is available and you supply a prompt, it calls the image API to create the first frame. **Extend** and **Edit** use Omni API.

<a id="lyria-4"></a>

## Score a clip with Lyria 4 · 0.7.0

**Flow Music is experimental.** On Mac, use Chrome or select Ego-lite in the Google Flow panel and open one chat in its **Craft Flow** workspace. Windows supports Chrome and Edge. For Chrome, Chromium or Edge on Linux, follow the [Linux guide](LINUX_QUICKSTART.md). Select **Audio** in the sidebar and choose a source in **Audio Studio**.

### Flow Music without an API key

One Mac test with Chrome generated and imported music into an isolated timeline. The full Ego-lite workflow still needs live testing. On Windows 11, we tested importing an existing track from its original chat. **Music credits are separate from image and video credits.** A balance can update late. The site may omit the price and number of songs before you send.

1. In **Flow Music**, choose **Open Flow Music**. Use the original chat in the selected browser. Sign in only if prompted and decide whether to grant access to [eligible Google One benefits](https://support.google.com/flow/answer/17083870?hl=en). Select **Lyria 4** in Producer settings. Keep the chat tab selected and the window unminimized.
2. For Chrome on Mac, check Accessibility access for Antigravity. For Ego-lite, return control of the workspace after signing in. Choose **Connect current music chat**. Check the profile, model and music credit balance. Enter a prompt such as “Felt piano and acoustic guitar, gently swaying in 6/8, no vocals.”
3. Choose **Prepare draft** to fill the website composer. Review it and choose **Send once · cost unknown** only if you accept the unknown charge. Wait for background confirmation before closing the panel. Keep the chat selected and the plugin running for up to 30 minutes.
4. Craft Flow tries to import a single match automatically. If one reply contains two to four identifiable tracks, open Audio Studio and choose one by title and duration. Choosing a track does not submit a new request. Ego-lite receives the download directly. For other browsers, Craft Flow watches the selected download folder for up to 60 seconds. It fills an empty music slot automatically. If the timeline already has music, it saves the new track in **Project tracks** and keeps the current mix.

**Missing track?** Check the chat first. For folder-based downloads, also check the selected folder. In the original project, reconnect to the same account and chat and choose **Check track**. This stops automatic checks and never sends another request. **Stop tracking locally** removes the pending record without cancelling creation on the site. If you already have the file, use **Import audio** for an MP3 or WAV up to 64 MiB. Imports stay on this device.

**Import an existing song** · To import an existing track from another device when there is no pending local job, select the original browser chat and choose **Find existing track**. Check the profile, title and duration. Within two minutes, choose **Import this MP3** for a single result or select one track from the list. On Windows 11 we recovered an existing track and verified that it remained on the timeline after reopening the project. Unattended return after a new music request still needs testing.

### Lyria API with separate billing

**Lyria API** uses a paid Gemini API key you select. Choose **Lyria 4** and describe the music, for example “Quiet piano with strings joining in the last eight bars.” Choose **Instrumental** for music without vocals. To guide the sound, add an **Instrumental reference** with no voices or speech. Use MP3 or WAV up to 6 MiB, ideally 3–30 seconds. Craft Flow sends the reference to your configured API only when you generate. The [Gemini API](https://aistudio.google.com/docs/music-generation) charges $0.10 per Lyria 4 generation or edit, separately from membership credits.

**Revise one section.** On a Lyria 4 track with **Edit · API**, try “Change only the drums from 20 to 30 seconds to light percussion. Keep the melody.” Generate a new version to keep the original. Imported files lack the edit history for this feature.

### Using a track in Scenes

**Start on a specific beat.** Preview the track under **Project tracks** and choose **Add to timeline**. If it already says **On timeline**, go straight to **Scenes**. Play the source track and choose **Set in-point** at the desired beat, or enter **Music in-point (s)**. Set **Each fade (s)** to 1 for a one-second fade at each end, or 0 to disable fades. Rendering trims or loops the music to fit the picture.

Music generation in chat uses the separately billed API. Use `generate_audio` with `kind="music"` and `model="lyria-4"`. Omitting the model keeps Lyria 3.5. In the three packs that offer music, enable the soundtrack and select Lyria 4 explicitly to use it.

## Three ways to try it

- **Check a price without generating.** In the Google Flow panel, select **Image**, enter “A white paper boat on a lake at dawn” and choose **Check credits**. Stop at the quote. If the balance is missing, check the account on Flow.
- **Animate existing layers locally.** With at least two visible layers, try this chat request. “Use `naked-eye-3d` on the current layers. Leave `imagePath` empty, use `warm-comic` with `popScale` set to 1.24 and export a poster and MP4. If the layers are missing, stop.”
- **Make an editable cover with an API.** After checking billing, try “Run the `xhs-vertical-cover` pack with the title ‘Field Notes’. Open the 3:4 SVG in the side pane.” Double-click a text layer to change the headline locally.

## Gallery

These captures and outputs come from the 0.2 release. The API examples used separately configured services. Current controls and model availability may differ.

<table>
<tr><th width="50%">Image Extract · API + local view</th><th width="50%">Video Studio · Omni API</th></tr>
<tr>
<td><img src="./screenshots/en-extract-3d.png" width="100%" alt="Four transparent layers spaced apart in the 3D viewer" /></td>
<td><img src="./screenshots/en-video-omni.png" width="100%" alt="Video preview with Omni generation and editing controls" /></td>
</tr>
<tr><th>Editable SVG · API + local edits</th><th>Workflow Plaza · browse packs</th></tr>
<tr>
<td><img src="./screenshots/en-svg-editor.png" width="100%" alt="Live text and an embedded photograph in the SVG editor" /></td>
<td><img src="./screenshots/en-plaza.png" width="100%" alt="Workflow cards organized by category" /></td>
</tr>
<tr><th>Naked-Eye 3D · local render</th><th>Sticker Maker · API + local slicing</th></tr>
<tr>
<td align="center"><img src="./screenshots/naked-eye-3d-demo.webp" width="76%" alt="Animated pop-out poster with a foreground subject crossing the frame" /><br /><a href="./screenshots/naked-eye-3d-poster.png">Full-size poster</a></td>
<td align="center"><img src="./screenshots/stickers-rgba-real.png" width="84%" alt="Transparent die-cut orange cat sticker sheet" /></td>
</tr>
<tr><th>Blueprint · room planning</th><th>Script review · local permissions</th></tr>
<tr>
<td><img src="./screenshots/blueprint-2d.png" width="100%" alt="Room plan with movable furniture" /></td>
<td><img src="./screenshots/en-source-audit.png" width="100%" alt="Review workflow files before trusting an external script" /></td>
</tr>
</table>

## Twelve modules and their chat tools

Chat and the side pane share a local project. Use `get_studio_state` to inspect it and `open_studio` to bring your edits back into view. Keep the Google Flow account, price and submission decisions in the panel.

| Module | What you can do | MCP tools |
| --- | --- | --- |
| Image Extract | Split an image into 2–6 RGBA layers via API. Move, crop and inspect layers in 3D locally. Inpainting, outpainting, upscaling and Polish use the API. | `extract_layers`, `update_layers`, `add_layer`, `edit_layer`, `polish_project` |
| SVG Editor | Generate editable SVGs via API. Inspect groups and edit text, transforms and filters locally. AI edits to embedded images use the API. | `generate_layered_svg`, `inspect_svg`, `edit_svg` |
| Ingredients | Organize character, product and style references. Supported API requests can include up to 14 active images, with smaller limits for some models. | `manage_ingredients` |
| 2.5D Parallax | Turn layers into a 30 or 60 fps MP4 locally. Choose orbit, push-in, horizontal pan, breathing motion or reveal. | `render_parallax` |
| Collage | Position local images. Automatic foreground cutout and lighting Polish use the API. | `create_collage` |
| Sticker Maker | Generate an RGBA sheet via API and split it locally into PNGs. | `create_stickers` |
| Image Brush | Draw on a blank canvas or a photo, then send the sketch to the image API. | `run_image_brush` |
| Form Fill | Render letters in glass, clay or another material via API. | `create_form_fill` |
| Blueprint | Analyze and redraw a room via API. Reposition furniture on the local floor plan. | `blueprint_studio` |
| Video Studio | Use Google Flow in the panel. Chat offers Omni, configured Veo or Kinetic with the conditions above. | `generate_video` |
| Audio Studio | Try Flow Music in the audio panel or request Lyria music or Gemini narration via API. | `generate_audio` (API only) |
| Scene Builder | Trim clips, mix voice and music, burn existing subtitles and export locally. Automatic speech transcription uses the API. | `build_scene_timeline`, `caption_video`, `export_project` |

The **Flows** tab adds `list_workflows`, `run_flow_pack`, `create_flow_pack` and `manage_flow_packs`. The separate `flow_browser_task` tool handles explicit requests from the experimental built-in browser mode. The ordinary Chrome connection works without a chat task.

## 13 bundled workflows and 6 community examples

In **Flows → Plaza**, review a pack’s source and options before running it. You can pin an installed pack to the sidebar or import a folder or GitHub source. Check which steps will contact a service even if a pack is already installed.

| Pack | Output | API use |
| --- | --- | --- |
| `gear-foundry` | 100 transparent game icons, atlas and offline inventory | Local with 10 sheets, or 10 paid image requests from a theme |
| `sticker-factory` | 24 transparent stickers, cover and icon | Local with 4 sheets, or 4 paid image requests from a character reference |
| `commerce-director` | 8-second vertical video with a soundtrack | Local with 1 photo, or 3 paid image requests and optional Lyria 4 music |
| `wechat-sticker-pack` | Slice a sticker sheet into a ZIP and local preview page | Local processing with Python 3 and Pillow. Supply your own sheet. |
| `flow-storyboard-reel` | Cut clips and stills into a reel with optional captions and music | Local processing with Python 3, Pillow, FFmpeg and FFprobe. |
| `naked-eye-3d` | Pop-out poster and optional 30 fps MP4 | Local pair and Layers render locally. Extract uses a separately billed API. |
| `ecommerce-studio` | Product cutout, studio backdrop and lighting | Extraction, editing and Polish |
| `xhs-vertical-cover` | Editable 3:4 cover | SVG generation |
| `mini-city-diorama` | Miniature city with an orbiting camera | Layer generation, followed by local rendering |
| `old-photo-revive` | Photo with a gentle camera move | Layer extraction and optional music |
| `formfill-title-intro` | 16:9 title with camera motion | Lettering and optional music |
| `x-article-cover` | Editable 5:2, 16:9 or square cover | SVG generation and optional Polish |
| `sticker-to-reel` | Sticker sheet cut into a short video | Sticker generation and optional music, enabled by default |

Choose **Workflows → Plaza → Refresh community** for six examples, including **Before & After** and **Three-shot Lookbook**. Install one from GitHub, then use FFmpeg and FFprobe to render your own photos locally. Choose **Save as workflow** to reuse project or form settings. See [sharing, import and submission](COMMUNITY_PLAZA.md).

[Gear, stickers and product videos](FLAGSHIP_WORKFLOWS.md) default to local processing. You can reuse verified images after an interrupted AI run. [Community previews and submission drafts](COMMUNITY_PLAZA.md#previews-and-drafts) let you inspect sample results or prepare a contribution locally. Previewing a still never runs a workflow.

### Make a pop-out clip from two images

[Mecha sample images](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-Mecha-Sample.zip)

In built-in pack 1.1.0, choose **Workflows → Naked-Eye 3D → Local pair**. Select a background and a transparent foreground PNG, ideally aligned at the same dimensions. Check the preview and run the pack to create a new project with a poster and optional silent video. Choose **Layers** to reuse a project with the lowest visible layer as the background. Only **Extract · API** requests Nano Banana 3.

Edge protection reads the alpha channel. It keeps wide cuts beyond the canvas during motion and tapers short strokes. It cannot recover missing parts. Turn it off for the original composition. Video requires FFmpeg and defaults to 30 fps with a 1440 px long edge, or 960 px with HD off.

For `run_flow_pack`, set both `inputs.backgroundPath` and `inputs.foregroundPath` and omit `projectId` and `imagePath`. Set `protectEdges` or `highQuality` to `false` to disable edge protection or HD. To reuse a project, supply only its `projectId` and render settings.

### Build a pack

Save this example as `~/.craft-flow/workflows/warm-poster/flow.json` and refresh **Flows**. Running it makes an image API request. For a pack specific to a workspace, use `<workspace>/.craft-flow/workflows/warm-poster/`.

```json
{
  "schemaVersion": 1,
  "id": "warm-poster",
  "name": "Warm Poster",
  "zhName": "暖调海报",
  "runtime": "declarative",
  "inputs": [
    { "id": "headline", "label": "Headline", "type": "text", "required": true, "default": "CRAFT FLOW" }
  ],
  "steps": [
    { "id": "cover", "action": "nb3.svg", "args": { "prompt": "Cream paper poster with editable headline '{{inputs.headline}}'", "aspectRatio": "16:9" } }
  ],
  "nextModule": "svg"
}
```

Level 1 packs chain built-in actions. Level 2 packs run Python or Node.js scripts with your user permissions. Review the entire source and approve only trusted publishers. Craft Flow checks the approved files against a SHA-256 digest. This check verifies file integrity and does not isolate the script from your computer. Read the [Flow Pack authoring guide](./FLOW_PACK_AUTHORING.md) for input types, actions and script contracts.

## Local requirements

| Software | When you need it |
| --- | --- |
| [Supported browser for your platform](../README.md#choose-your-installer) | The Google Flow connection. Keep the project tab selected and the window unminimized. Server-side SVG-to-PNG rendering can also use Chromium. |
| Python 3 with Pillow 9.1+ | Layer compositing, cropping, slicing stickers, floor plan images, subtitle cards, parallax and the pop-out poster |
| FFmpeg and FFprobe | Video checks, motion rendering, timeline export, subtitle burn-in and transcoding. For Flow MP4 import, Craft Flow can also use macOS media support or the Windows preview’s Media Foundation helper. We confirmed original clip import on Windows 11. |

If the plugin cannot find a tool, check the environment used by the plugin service. Supported path overrides include `CRAFT_FLOW_PYTHON`, `CRAFT_FLOW_FFMPEG`, `CRAFT_FLOW_FFPROBE` and `CRAFT_FLOW_CHROME_PATH` for the SVG renderer. After changing the environment, restart just the Craft Flow **studio** service.

## Files and troubleshooting

**Where is my work?** The service uses the data directory supplied by Antigravity. Its fallback is `~/.gemini/antigravity/plugin_data/craft-flow/`. The `--data-dir` argument takes precedence over `CRAFT_FLOW_DATA_DIR`. Keep the originals of linked files. Back up projects and references before clearing data. Switching Google accounts does not separate local projects.

**Why is an API already configured?** Look in Settings for a saved key, inherited `GEMINI_API_KEY` or `GOOGLE_API_KEY`, or Vertex AI credentials. Craft Flow can also read `~/.baoyu-skills/.env`, `~/.gemini/.env` and `~/.env`. Keys entered in Settings are stored in the local `config.json` file. Keep that file private and check the destination before using a custom gateway.

**Why did import fail?** The Google Flow panel accepts PNG, JPEG and WebP up to 6 MiB and MP4 up to 128 MiB. For larger images, use a local path in a tool that accepts one. SVG projects have a 128 MiB disk limit, a 6 MiB per-image limit and a 7,500,000-byte transfer budget for the SVG text after separating large rasters. Simplify very large paths if the SVG still exceeds this budget.

**Missing FFmpeg on Mac?** Mac 0.7.0 also checks `~/.local/bin` for ffmpeg and ffprobe. Keep both executables in the same folder and restart the Craft Flow service. Use **Settings → Copy diagnostics** to check detection.

**Why did saving or export fail?** For `UNSUPPORTED_STORAGE`, choose local storage with hard link support. For MP4 export, check that FFmpeg can decode the source. Valid WebM or QuickTime sources can be transcoded. Renaming a damaged clip will not repair it.
