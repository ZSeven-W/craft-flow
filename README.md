<p align="center">
  <img src="assets/logo.svg" alt="Craft Flow" width="92" />
</p>

<h1 align="center">Craft Flow</h1>

<p align="center">
  <strong>AI-native creative studio for Google Antigravity</strong><br />
  Ask AI to arrange shots or revise a headline in chat. Fine-tune timing and typography in the sidebar.<br />
  <sub>Generate images and videos with your own Google Flow credits. No API key or Chrome extension required for Flow.</sub>
</p>

<p align="center">
  <b>English</b> &middot; <a href="docs/README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-0.7.0-Mac.zip"><strong>Download Mac 0.7.0 stable ZIP</strong></a> &middot;
  <a href="https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-0.7.0-Linux.zip"><strong>Download Linux 0.7.0 stable ZIP</strong></a> &middot;
  <a href="https://github.com/ZSeven-W/craft-flow/releases/tag/v0.7.0-windows-preview"><strong>Windows x64 0.7.0 unsigned preview</strong></a><br />
  <sub>New in 0.7.0 · <a href="docs/FLAGSHIP_WORKFLOWS.md">100 game icons, 24 stickers or an 8-second product video</a></sub><br />
  <a href="https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-Mac.html">Offline Mac Demo</a> &middot;
  <a href="docs/CREATIVE_TOOLS.md">Creative Tools &amp; Gallery</a> &middot;
  <a href="docs/FLOW_QUICKSTART.md">Mac Setup</a> &middot;
  <a href="docs/WINDOWS_QUICKSTART.md">Windows Setup</a> &middot;
  <a href="docs/LINUX_QUICKSTART.md">Linux Setup</a> &middot;
  <a href="#ecosystem">ZSeven-W Ecosystem</a>
</p>

<br />

<p align="center">
  <img src="docs/hero-preview.png" alt="A blue paper sailboat and the Google Flow price check in Craft Flow. The account and price are examples." width="100%" />
</p>
<p align="center"><sub>The paper boat was created in Google Flow. The account and credit quote shown here are examples.</sub></p>

## Why Craft Flow

**You and your AI assistant edit the same project.** Once you have a paper boat image and a video, try asking Antigravity for a rough cut.

> In Craft Flow, show the paper boat image for two seconds, then play the video with its original sound. Open the timeline for me and hold off on exporting.

In **Scene Builder**, rearrange the shots and adjust the crossfade yourself, or ask the assistant to “skip the first second of the video.” Editing existing clips this way uses no Flow credits.

To create new images or videos with **Google Flow credits**, sign in to Flow in a supported browser. Check the price and confirm generation in the **Google Flow** panel. Imported images become layers and videos become timeline clips.

| Feature | What you can do |
| --- | --- |
| 💬 **Edit a design in chat** | Open an SVG poster with editable text and ask, “Change the headline to Paper Boat at Sea. Keep its size and position.” Double-click the headline on the canvas to keep editing. |
| 🧾 **Check price first, recover safely** | Click **Check credits** to inspect the exact model, aspect ratio and credit quote before spending anything. Resume queued checks within 30 minutes or look for completed work for up to 7 days without resubmitting. |
| 👤 **Multi-Gmail switching with isolated drafts** | Switch between Gmail accounts right inside the panel (remembers up to 10 recent accounts via masked address and hash). Each account keeps its own prompt draft. |
| 🧊 **4-Layer RGBA 3D Explode &amp; Live SVG** | Arrange layers, inspect 3D exploded depth, double-click live `<text>` typography in layered SVGs, and trim timelines locally — or connect Gemini API / Vertex AI for automated extraction, 8K alpha upscale and AI edits. |
| 🎵 **Lyria 4 &amp; Flow Music + Scene Builder** | Try keyless music on Mac and Linux, or in the Windows preview. Mac and Arch Linux (Wayland/KDE, Chrome CDP) tests imported a new song into the timeline. On Windows 11, we tested importing an existing song. The separately billed Gemini API also supports Lyria 4 generation and segment edits. |
| 🧩 **Open Workflow Plaza &amp; SHA-256 Audit** | Browse 13 bundled packs offline. Choose **Refresh community** for 6 online examples. [Save and share workflows](docs/COMMUNITY_PLAZA.md) or preview a friend’s template before running it. Review external scripts before granting trust. |

## Three new workflows in 0.7.0

Open **Workflows → Plaza** and choose **Open** on a built-in card. To try one with a single photo, choose **AI Product Ad Director → Local**, select a product photo and run it. Open the timeline to play the result.

<p align="center">
  <a href="docs/FLAGSHIP_WORKFLOWS.md"><img src="docs/screenshots/flagship-gear.png" alt="Game Gear Foundry’s offline inventory with gear from the 100-icon set" width="90%" /></a><br />
  <sub>Game Gear Foundry · Filter items, swap gear and save individual PNGs in the offline inventory.</sub>
</p>

| Workflow | Bring your own materials in Local mode | What you get |
| --- | --- | --- |
| Game Gear Foundry | 10 sheets of gear, 5 columns × 2 rows each | 100 transparent icons, a sprite atlas and an interactive inventory |
| WeChat Sticker Factory | 4 transparent PNG sheets, 3 columns × 2 rows each | 24 stickers, a cover, an icon and light and dark previews |
| AI Product Ad Director | 1 product photo | An 8-second vertical MP4 with three shots and a soundtrack |

**Local** is the default and uses no API key or Flow credits. To generate new images, choose **AI · Paid API** and review the request count. These API calls and optional Lyria 4 music are billed separately from Flow credits. After an interruption, choose **Find interrupted runs** to reuse verified images before confirming any remaining requests.

[Inputs, dependencies and recovery](docs/FLAGSHIP_WORKFLOWS.md) · [Preview community examples and draft a submission](docs/COMMUNITY_PLAZA.md#previews-and-drafts)

All three workflows passed local processing tests on macOS, Windows and Linux. We tested live paid generation on Mac only.

## Visual Gallery

<table>
  <tr>
    <th width="50%">Check Credits Before Spending</th>
    <th width="50%">Multi-Gmail Account Switching</th>
  </tr>
  <tr>
    <td align="center">
      <img src="docs/screenshots/en-flow-price.png" alt="Craft Flow Google Flow credit quote check panel (example account and quote)" width="82%" />
      <p><sub>Verify active account, model, aspect ratio and exact credit quote before confirming generation. Example account and price.</sub></p>
    </td>
    <td align="center">
      <img src="docs/screenshots/en-flow-accounts.png" alt="Craft Flow multi-Gmail account switcher with isolated drafts (example accounts)" width="96%" />
      <p><sub>Switch Gmail accounts across Chrome windows with isolated drafts and masked local history. Example accounts and balances.</sub></p>
    </td>
  </tr>
  <tr>
    <th>4-Layer RGBA Canvas &amp; 3D Explode</th>
    <th>Live Editable Layered SVG Studio</th>
  </tr>
  <tr>
    <td>
      <img src="docs/screenshots/en-extract-3d.png" alt="Craft Flow 4-layer RGBA canvas with interactive 3D Explode orbit and 8K upscale inspector" width="100%" />
      <p><sub>Decompose flat images into pixel-aligned RGBA layers with 3D Explode orbit, per-layer 8K alpha upscale, Outpaint and Polish.</sub></p>
    </td>
    <td>
      <img src="docs/screenshots/en-svg-editor.png" alt="Craft Flow live editable layered SVG editor with embedded photography" width="100%" />
      <p><sub>Double-click vector <code>&lt;text&gt;</code> on canvas to edit typography live, adjust CSS filters, or AI-edit embedded image layers.</sub></p>
    </td>
  </tr>
  <tr>
    <th>Naked-Eye 3D Pop-Out Motion (Flow Pack)</th>
    <th>Open Workflow Plaza &amp; SHA-256 Audit</th>
  </tr>
  <tr>
    <td align="center">
      <img src="docs/screenshots/naked-eye-3d-demo.webp" alt="Live output from Craft Flow naked-eye-3d Flow Pack with 30fps parallax sway" width="68%" />
      <p><sub>Built-in <code>naked-eye-3d</code> Flow Pack: RGBA foreground breaks outside all four frame borders with cast shadows and 30fps parallax MP4.</sub></p>
    </td>
    <td>
      <img src="docs/screenshots/en-plaza.png" alt="Craft Flow Open Workflow Plaza showing 8 curated Flow Packs" width="100%" />
      <p><sub>An earlier version shows 8 packs. Inspect the <code>flow.json</code> + script source via the <a href="docs/screenshots/en-source-audit.png">SHA-256 Audit Modal</a>.</sub></p>
    </td>
  </tr>
</table>

## Choose your installer

**[Download Craft Flow 0.7.0 for Mac](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-0.7.0-Mac.zip)** · [Mac setup](docs/FLOW_QUICKSTART.md) · [Windows x64 preview guide](docs/WINDOWS_QUICKSTART.md) · [Linux Setup](docs/LINUX_QUICKSTART.md) · [Mac release and checksums](https://github.com/ZSeven-W/craft-flow/releases/tag/v0.7.0)

Use [Antigravity App 2.34.0 or later](https://antigravity.google/docs/mcp-apps/), a supported browser and an [eligible Google Flow account](https://support.google.com/flow/answer/16353333?hl=en). Google requires a verified age of at least 18 and a supported region. Some features require a subscription. The IDE and CLI alone do not display the interactive panel.

**Browser support** · Windows supports Chrome or Microsoft Edge for both Flow and Flow Music. Bring a regular window to the front. Edge needs no Chrome install. On Mac, Chrome is the default. [Experimental Ego-lite support](docs/FLOW_QUICKSTART.md) covers Flow and Flow Music in the Craft Flow workspace with `ego-browser`. Edge on Mac uses `agent-browser` for images and videos only. Linux connects to Chrome, Chromium or Edge via local browser debugging.

| Platform | Installer | Before you start |
| --- | --- | --- |
| Mac | [Download 0.7.0 ZIP](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-0.7.0-Mac.zip) · [Setup and removal](docs/FLOW_QUICKSTART.md) | Connecting Chrome requires Accessibility access for Antigravity. The app can use its bundled Node.js. Chrome and Flow controls are recognized in English and Simplified Chinese, with initial support for Traditional Chinese. |
| Windows x64 | [Download 0.7.0 preview ZIP](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0-windows-preview/Craft-Flow-0.7.0-Windows-x64-preview.zip) · [Setup](docs/WINDOWS_QUICKSTART.md) · [Checklist](docs/WINDOWS_VERIFY.md) | Both helpers are unsigned. On Windows 11, the 0.5.1 plugin service submitted one image quoted at zero credits in a signed-in Chats project. It imported the image as a layer in about 52 seconds and reopened it after a service restart. First sign-in, paid generation and automatic return of newly generated videos and music still need device testing. If blocked, stop and keep security protections enabled. |
| Linux | [Download 0.7.0 ZIP](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-0.7.0-Linux.zip) · [Setup](docs/LINUX_QUICKSTART.md) | Stable release for Ubuntu and Arch Linux. Requires Node.js 22+ and Chrome, Chromium or Edge via native local CDP. On 0.5.9 or 0.5.10, install 0.7.0 manually once. Standard ZIP installs from 0.5.11 onward can use **Settings → Check for updates**. Flow Web and Flow Music sign-in, generation and hands-free auto-import are live-verified on Arch Linux (Wayland/KDE, Chrome CDP) and CI-verified on Ubuntu. |

**Settings in 0.7.0** · Use the gear in the header to check for updates or copy diagnostics. The adjacent **API** or **Vertex AI** button opens the optional generation settings directly.

**Walkthrough** · [Sign in, match the download folder, recover queued work and import music](docs/PREVIEW_WALKTHROUGH.md). Screenshots use the Windows preview and sample data.

**Recover a download** · If the folder is unavailable, use **Choose folder** to select your browser’s actual download location, then **Find completed work**. If no match arrives within 60 seconds, check the project and the folder. Drop an existing original into the panel without generating again.

**Upgrading to Mac 0.7.0** · From 0.5.0–0.6.0 stable, use **Settings → Check for updates**. Install the stable ZIP manually once from 0.3.6 or a 0.4.x preview. Earlier previews only check the preview channel. Save your project and finish active jobs. Move the old `craft-flow` folder outside the plugins directory as a backup, then copy in the new folder. Keep the data directory intact. Restart only the Craft Flow **studio** service and reopen the panel. Use **Settings → Check for updates** for future stable releases.

**Windows updates** · From previews 0.4.6–0.4.8 or 0.5.1–0.6.0, use **Settings → Check for updates** to install the 0.7.0 preview. Install the Windows ZIP manually from earlier versions.

**Multiple browser windows on Mac and Windows** · If **Connect current project** cannot find your project, select **Choose an open project** and check the email and project name. Only the selected Flow tab in each unminimized window is checked. If one account has two projects with the same name, bring the intended window to the front and choose **Connect current project**.

**Connecting to Flow** · In Chats, expand the sidebar and select **All media**. Craft Flow recognizes the new Simplified Chinese prompt ending in “直接撰写提示词”. If you are in a conversation, switch to **All media** before connecting. If the titles disagree or there are multiple project headings, the connection stops.

**Classic layout on Mac and Windows** · You can connect and check your account with Flow Agent on. Turn it off in Flow before requesting a quote. If both generation settings and Agent settings appear, Craft Flow stops before submitting. Wait for the controls to settle and request a new quote.

1. Extract the ZIP for your platform. Locate the entire `craft-flow` folder containing `plugin.json`. Wait for active downloads to finish. Back up the old folder outside the plugins directory and keep your data. If a title with punctuation blocked import, keep the recovery record and choose **Find completed work** in the original project within 7 days of submission.
2. On Mac, press **⇧⌘G** in Finder and paste `~/.gemini/config/plugins/`. On Linux, open the same directory in your file manager. On Windows, paste `%USERPROFILE%\.gemini\config\plugins\` into File Explorer. Create any missing folders.
3. Copy the whole `craft-flow` folder there. Avoid nesting two copies. In Antigravity, open **Plugins → Craft Flow**. Choose **Sign in to Google Flow**. The button reads **Google Flow** once Craft Flow recognizes a saved or connected project. After an upgrade, wait for jobs to finish, restart Craft Flow’s **studio** service and reopen the panel.

[Download the offline Mac demo](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-Mac.html) and open it in your browser to see a sample image and a separate eight-second video with sound. The demo includes a Chinese setup walkthrough.

### Create a pop-out clip from two images

**[Download the two mecha images](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-Mecha-Sample.zip)**. Unzip the sample and open **Workflows → Naked-Eye 3D → Local pair**. Use `01-sky.jpg` as the background and `02-mecha.png` as the transparent foreground. Keep edge protection and HD on and run the pack for a poster and a four-second MP4. Local rendering uses Python 3, Pillow 9.1+ and FFmpeg with libx264. Only single-image extraction calls the separately billed Nano Banana 3 API.

## Check a price without spending credits

1. **Connect a project.** Bring an existing Flow project’s library to the front of your browser and choose **Connect current project** in Craft Flow. For a new account, choose **Sign in to Flow with Google**. Complete verification and welcome prompts yourself. Check the avatar before choosing **Confirm account and create project**.
2. **Check credits.** Verify the email and project in the panel. Choose **Image**, enter “A blue origami sailboat in shallow water, seashells lit by the morning sun” and click **Check credits**. This selects the model and one output. You can stop here.
3. **Decide whether to generate.** Check the settings and [credit cost](https://support.google.com/flow/answer/16526234?hl=en). Choose **Confirm generation** once within two minutes. Keep the panel open and the Flow project tab selected in a window that is not minimized. You can use **Check available models** before quoting and **Choose folder** for a custom browser download location. Check the price again after changing models. Website changes, verification prompts or download settings may interrupt it.

[See the price check](docs/screenshots/en-flow-price.png) · [See account switching](docs/screenshots/en-flow-accounts.png) · Screenshots use example accounts and prices.

**Switch Gmail accounts.** Keep one project selected per browser window. Choose **Switch account → Refresh list** or **Add account** to sign in yourself. Check the price again after switching. If no balance appears, check your avatar on Flow.

**Recover queued work.** Wait for background confirmation before closing the panel. Keep the plugin service running and the original browser tab selected. Resume checks in the same local project within 30 minutes of submission. For up to 7 days, use **Find completed work** with the original account and project. Recovery never submits a new generation. If names overlap or a download fails, download the original yourself and drag it into the panel. Resolve the single pending import before switching accounts or generating again. Clearing the local record leaves the job running on Flow.

## What uses Flow credits?

| Workflow | Cost and requirements |
| --- | --- |
| Image or video in the Google Flow panel | The selected Google Flow account supplies the credits. Review the quote before confirming. |
| Automated layer extraction, SVG generation, Omni API and Lyria 3.5 | Configure a Gemini API key or Vertex AI under **Settings**. These providers bill separately. The chat tool `generate_video` does not use Flow credits. |
| Arrange layers, edit SVG text or trim existing clips | Local operations. Rendering and export may require FFmpeg or Python. |

**Lyria 4 · Experimental Flow Music support** · In **Audio → Audio Studio → Flow Music**, connect a signed-in [Flow Music](https://www.flowmusic.app/session) chat in a supported browser. Review the draft and confirm one send. Music uses separate credits. The cost per request is unknown and the balance may update later. If one reply contains two to four identifiable tracks, choose one by title and duration. This imports one MP3 without sending another request. A single match can go straight to an empty music track. A Mac test with Chrome reached the timeline. The new Ego-lite integration still needs a live end-to-end test. On Windows 11, we tested importing an existing track. Automatic import of a newly generated track on Windows still needs testing. You can also import an MP3 or WAV manually. [See the music guide](docs/CREATIVE_TOOLS.md#lyria-4).

See [12 creative modules, 13 bundled workflows and 6 community examples](docs/CREATIVE_TOOLS.md) and [Build a workflow](docs/FLOW_PACK_AUTHORING.md) for dependencies, gallery outputs and billing. When using Kinetic for local motion, supply a starting image or usable layers. Without them, a prompt may trigger an image API request.

**Flow Packs** · [Video steps](docs/FLOW_PACK_AUTHORING.md#omni-video-steps) can use the separately billed Omni 1.2 Flash API to extend or edit a clip. Craft Flow also protects the reference library against simultaneous writes.

## Permissions and privacy

- Craft Flow operates visible Flow controls in the browser. On Mac, Accessibility lets Antigravity control other apps. The Windows preview uses UI Automation. Linux uses the Chrome DevTools Protocol (CDP) on localhost. You can also download originals yourself and drag them into the panel.
- Complete sign-in and verification on Google’s page. Craft Flow checks the displayed email and balance without reading passwords or cookies. Submission sends your prompt to Flow. Folder-based imports check new filenames for up to 60 seconds. Ego-lite receives downloads directly in the Craft Flow workspace.
- The local list keeps a masked address, email hash and last project path for up to 10 recent accounts. Forget saved projects from the panel. Optional API keys saved in Settings go into a local configuration file. Keep it private and run only external scripts you trust.

## Code signing policy

Free code signing provided by [SignPath.io](https://signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

- **Signed binaries:** Only `flow-ui.exe` and `flow-media.exe`, built from source in this repository via GitHub Actions (`.github/workflows/windows-helpers.yml`). Third-party binaries and upstream runtimes are not signed.
- **Team roles:** Committers, reviewers, and SignPath signing approvers are the repository maintainer (`@finiking`).
- **Privacy:** See [Permissions and privacy](#permissions-and-privacy) above.

## Ecosystem

Craft Flow is part of the **[ZSeven-W](https://github.com/ZSeven-W)** open-source AI-native design, creative studio and agent infrastructure ecosystem:

### Design, Creative Studios &amp; Skills
- **[OpenPencil](https://github.com/ZSeven-W/openpencil)** — Open-source AI-native vector design tool with concurrent Agent Teams (`Design-as-Code` `.op` canvas), plus **[DSH OpenPencil](https://github.com/ZSeven-W/dsh-openpencil)** and **[Codex OpenPencil](https://github.com/ZSeven-W/codex-openpencil)** sidebar plugins
- **[DSH Game Studio](https://github.com/ZSeven-W/dsh-game-studio)** — Describe a 2D or 3D game in one sentence, play it in the sidebar, swap in AI art, and publish to Web, GitHub Pages, or WeChat Mini Games (`< 4 MB`)
- **[Craft Skills](https://github.com/ZSeven-W/craft-skills)** — Research-backed, eval-driven skills for AI agents (diary comics, native transparent image generation, single-path dioramas, Qwen Image Gen)
- **[OpenLark](https://github.com/ZSeven-W/openlark)** — Open-source AI-native collaborative workspace (Docs, Sheets, Base, Slides, Whiteboard &amp; Rust MCP)

### Agent Plugins, Devices, QA &amp; Memory
- **[DSH Crew](https://github.com/ZSeven-W/dsh-crew)** — Dispatch work to DSH agents from Claude Code, Codex, Antigravity, and Grok
- **[DSH iOS](https://github.com/ZSeven-W/dsh-ios)** &amp; **[DSH Android](https://github.com/ZSeven-W/dsh-android)** — Live iOS Simulator / USB iPhone and Android emulator / device streams inside the conversation
- **[DSH QA](https://github.com/ZSeven-W/dsh-qa)**, **[DSH Browser](https://github.com/ZSeven-W/dsh-browser)** &amp; **[DSH Computer](https://github.com/ZSeven-W/dsh-computer)** — Evidence-backed exploratory QA, browser automation, and macOS desktop drivers
- **[DSH Noema](https://github.com/ZSeven-W/dsh-noema)** / **[Noema](https://github.com/ZSeven-W/noema)** — Durable, inspectable local-first long-term memory for coding agents
- **[DSH Harbor](https://github.com/ZSeven-W/dsh-harbor)** — Read-only capability ledger and cross-profile drift inspector for installed plugins
- **[Rish App](https://github.com/ZSeven-W/rish-app)** — Local-first pocket AI agents on iOS and Android with real workspaces and tool approvals
- **[Jian](https://github.com/ZSeven-W/jian)** · **[Zode](https://github.com/ZSeven-W/zode)** · **[agent-rs](https://github.com/ZSeven-W/agent-rs)** — Rust-native cross-platform `.op` UI framework, terminal coding CLI, and async LLM agent runtime

## License &amp; Support

[Installation and development](docs/INSTALL_AGENT.md) · [Report a bug or request a feature](https://github.com/ZSeven-W/craft-flow/issues/new/choose) · [Existing issues](https://github.com/ZSeven-W/craft-flow/issues) · [MIT license](LICENSE)

Include your OS, browser, Antigravity and Craft Flow versions, the step that failed and whether credits were spent. Redact emails, project links and credentials. Craft Flow is an independent plugin unaffiliated with Google.
