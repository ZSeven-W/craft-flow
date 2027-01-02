# Craft Flow installation guide for assistants and developers

**Most users should install the prebuilt ZIP.** The panel needs [Antigravity App 2.34.0 or later](https://antigravity.google/docs/mcp-apps/). The desktop app can use its bundled Node runtime for these packages. The IDE and CLI alone do not display the interactive panel.

**普通用户请优先选择预编译 ZIP。** 使用 Antigravity App 2.34.0 或更新版本，在面板里连接普通版 Chrome。Windows 也可直接使用 Microsoft Edge。Linux 正式版支持通过原生本机 CDP 连接 Chrome、Chromium 或 Edge，详见下方指南。Mac 的实验性浏览器选项见下方安装说明。用 Google Flow 积分生图和生视频无需另装 Chrome 扩展、申请 OAuth 客户端或配置 API Key。Windows x64 仍处于真机测试阶段。

| Platform | Setup |
| --- | --- |
| [macOS 0.7.0](https://github.com/ZSeven-W/craft-flow/releases/tag/v0.7.0) | [Mac 安装与使用 · Mac quick start](FLOW_QUICKSTART.md). The user must grant Antigravity Accessibility access to control Chrome. Manual import remains available without it. |
| [Windows x64 preview 0.7.0](https://github.com/ZSeven-W/craft-flow/releases/tag/v0.7.0-windows-preview) | [Windows 安装与使用 · Windows quick start](WINDOWS_QUICKSTART.md) and [device checks](WINDOWS_VERIFY.md). Use the Windows ZIP under a standard user account. Its native helpers are unsigned. On Windows 11, the 0.5.1 plugin service submitted one image quoted at zero credits in a signed-in Chats project. It imported the image as a layer in about 52 seconds and reopened it after a service restart. First sign-in, paid generation and automatic return of newly generated videos and music still need device testing. |
| [Linux 0.7.0](https://github.com/ZSeven-W/craft-flow/releases/tag/v0.7.0) | [Linux 安装与使用 · Linux quick start](LINUX_QUICKSTART.md). Download [`Craft-Flow-0.7.0-Linux.zip`](https://github.com/ZSeven-W/craft-flow/releases/download/v0.7.0/Craft-Flow-0.7.0-Linux.zip). Use Node.js 22+ and Chrome, Chromium or Edge with local CDP. From 0.5.9 or 0.5.10, install 0.7.0 manually once. Standard ZIP installs from 0.5.11 onward can use **Settings → Check for updates**. |

Use the [release assets](https://github.com/ZSeven-W/craft-flow/releases) for the intended version and platform. Check the asset name and published checksum, when available. Skip the automatically generated source archives for a normal install. If the matching package is missing, report that and keep the current installation intact.

## Ask an assistant to install

> Please install the matching Craft Flow ZIP in Antigravity App. Check the platform, plugin version and Google Flow panel. Preserve my projects, connections and pending work. Leave Google sign-in and system permissions to me. Do not generate content or spend credits.

> 请用适合我电脑的 Craft Flow 安装包安装到 Antigravity App。核对平台、插件版本和 Google Flow 面板，保留我的工程、账号设置和待取回任务。登录和系统授权由我操作，不要生成作品或消耗积分。

## Install and verify the ZIP

For Mac stable (0.5.0–0.6.0) and Windows previews (0.4.6–0.4.8 or 0.5.1–0.6.0), use **Settings → Check for updates**. Older Mac previews and 0.3.6 need a manual ZIP install to switch to stable. Earlier Windows versions also require a manual install.

1. Confirm the target platform. For upgrades, wait for active downloads to finish and back up the previous plugin outside the discovery directory. Keep project data and pending recovery records intact. For a title that previously failed to import, use **Find completed work** in the original project within 7 days of submission.
2. Extract the package. Copy the complete `craft-flow` folder, with `plugin.json` directly inside, to the [global plugins directory](https://antigravity.google/docs/plugins/). Use `~/.gemini/config/plugins/` on Mac or Linux, or `%USERPROFILE%\.gemini\config\plugins\` on Windows. Do not merge old and new copies.
3. In **Customizations → Installed**, check that Craft Flow is enabled. Reopen any old Craft Flow tab. After a server update, restart only the **studio** service under **Craft Flow → MCP** when idle. If a new install is missing, check for duplicate nesting before considering an app restart.
4. Open **Craft Flow** and choose **Sign in to Google Flow** or **Google Flow** for a recognized project. Verify that image, video and import controls appear. Leave permissions, login, verification, project creation, site terms and generation confirmations to the user. Never request a password, verification code or API key in chat. Do not generate or submit a paid request during installation.
5. Report what actually ran. A successful package check does not establish that the user's account can sign in or that a generated image or video was imported.

With the optional Antigravity CLI, validate the extracted plugin from its parent directory.

```bash
agy plugin validate ./craft-flow --strict
```

As an alternative to copying the extracted folder manually, run `agy plugin install ./craft-flow` from that directory. Use one installation method.

## Google Flow on Mac

- Chrome is the default on Mac. The experimental Ego-lite integration uses `ego-browser` in the Craft Flow workspace for Flow and Flow Music. Edge on Mac uses `agent-browser` for images and videos only. Start with an [eligible Google Flow account](https://support.google.com/flow/answer/16353333?hl=en). For Chrome, explain that Accessibility lets Antigravity control other apps. Sign-in, any verification and welcome prompts happen in the browser.
- For an existing project, the user brings the desired Flow library to the front of their browser and selects **Connect current project**. Otherwise choose **Sign in to Flow with Google**. Check the account before **Confirm account and create project**. If the outcome is uncertain, check the website and reconnect to the existing project. Do not create another project as a retry.
- Keep the project tab selected and its window open and unminimized. Confirm the email and balance in Flow. Missing credits mean the balance is unknown. With the user's agreement, **Check credits** selects a model and one output and reads the price. Stop here for a connection test. The user must confirm a generation separately.
- To switch accounts, keep one selected project per browser window and choose **Switch account → Refresh list**. Resolve any pending import first. Switching invalidates the previous quote. The optional profile and API settings stay separate.
- Keep the panel open to track a submitted job. After a pause, **Resume and import** may be available for up to 30 minutes from submission. For up to 7 days, **Find completed work** checks the original project and account without resubmitting. Only one import can be pending. Review the title and media type before importing an original. If necessary, manually download the original and drag it into the panel. Clearing a local recovery record does not cancel the job on Flow.

The [Mac guide](FLOW_QUICKSTART.md) covers interrupted sign-in, downloads, stored records, account removal and uninstall.

## Source installation for developers

Run the following command in a trusted checkout outside the installed plugin folder. This Bash installer targets the current user's home directory. A Linux or WSL shell does not install the Windows desktop helpers. For Windows testing, use the separate Windows ZIP.

```bash
bash ./install.sh
```

- The source script needs Node.js 20 or later. It runs `npm install` and `npm run build` if a required build output is missing. To rebuild after source edits, run `npm ci` and `npm run build` before installing.
- It stages the plugin manifest, runtime, configuration, skills, guides and cover art. Larger screenshots in installed guides load from GitHub. It omits Windows helpers, Chrome extensions and `node_modules`. The installed MCP command references the selected Node executable. Rerun the script if that path changes.
- If the Antigravity CLI is available, the script runs strict validation before swapping folders. It removes its temporary backup after a successful swap. Keep a separate backup for rollback.
- Python 3 with Pillow 9.1+ and FFmpeg with FFprobe support specific editing, compositing and export operations. On Mac, original MP4 import can use the system decoder. A Chrome or Chromium check for SVG rendering does not verify a Google Flow connection.
- API generation is optional and bills separately. A key saved through Settings is stored in the local configuration file and used for requests to the configured endpoint. Do not log, publish or copy user configuration into an installation bundle.

Run `bash ./install.sh --status` from the checkout to check dependencies and the installed files. For a Mac distribution build, run `bash scripts/package-membership.sh` after rebuilding.

## Maintenance

From the checkout, `bash ./install.sh --uninstall` removes the installed plugin folder and preserves separate plugin data and personal workflows. Adding `--purge-data` also deletes the default local plugin data directory, including projects, account settings and pending records. Only use that option when the user explicitly wants those data removed and has addressed any backups and pending work.

## Optional integrations

### Experimental assistant route

In an existing conversation, users with access to the [built-in browser](https://antigravity.google/docs/browser/) can try the assistant from **⋯ → Plugins → Craft Flow**. The built-in browser has its own sign-in state. The user reviews access prompts and confirms any generation. This route can time out, and generation with automatic return remains unverified. For regular use, choose the Google Flow panel with Chrome.

### Optional Craft Flow Link

This local beta requires macOS, regular Google Chrome, a default plugin data directory and explicit agreement to install the helper and unpacked extension. The standard installer leaves both untouched.

1. From the source checkout, use `bash ./install.sh --with-flow-link` for a combined install or `node flow-link/install.mjs` for the helper alone. The script creates a user-level [Chrome Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) registration for one extension ID. Only a local Unix socket in the user's plugin data folder is used.
2. Use **Load unpacked** in Chrome's extension manager to select the printed directory. For updates, rerun the helper installer and reload only **Craft Flow Link**. The extension uses `activeTab`, `scripting` and `nativeMessaging`. It has no persistent site access, password, cookie or download-history permissions.
3. After the user signs in on the official website, click the extension on the selected project page. Confirm that its badge reads **ON**, then check the project title in Craft Flow. Disconnect before changing accounts. Never automate sign-in or alter security settings to troubleshoot it.
4. For **Import original** in Link 0.2.0 or later, keep Chrome's download location at `~/Downloads` or choose that folder for the video. The plugin watches new filenames only for one requested download, for up to 60 seconds. It requires one matching new MP4. New generations use this path only if the checkbox was selected before the quote. If the website or operating system blocks this, leave the settings alone and use the manual file picker.
5. To uninstall, remove **Craft Flow Link** in Chrome and run `node flow-link/install.mjs --remove` from the source checkout to unregister the helper. Do this before purging plugin data.

### Google sign-in for private installs

**Optional profile only.** Regular Chrome handles membership sign-in. This setting adds a separate Craft Flow profile and does not change the account charged for generation. For a managed installation, the publisher can supply a dedicated [Google Desktop OAuth client](https://developers.google.com/identity/protocols/oauth2/native-app) with an external audience. Keep the downloaded JSON outside the source tree. Supply the complete Desktop client file only for a managed profile.

```bash
CRAFT_FLOW_GOOGLE_CLIENT_FILE="/private/path/to/desktop.json" bash ./install.sh
```

The installer stores the client ID and secret once in `~/.gemini/antigravity/plugin_data/craft-flow/google-client.json` with mode `0600`. It will not replace a different client. Upgrades reuse this configuration. If the host overrides `PLUGIN_DATA`, provision the file in that directory. Never include this file or `google-session.json` in a public release. Without the client file, local tools and the separately configured AI providers continue to work.

## Build and verify a Mac release

On the Mac build host, install the locked dependencies with `npm ci`. The Mac package uses the generic Node command so that Antigravity App can resolve its bundled runtime. Use Python Playwright and Chrome for the local UI checks.

```bash
npm run build
CRAFT_FLOW_REQUIRE_BUNDLED_NODE=1 npm test
CRAFT_FLOW_REQUIRE_BUNDLED_NODE=1 npm run package:release -- .tmp/release sample.jpg sample.mp4
(cd .tmp/release && shasum -a 256 -c SHA256.txt)
```

The stable build requires both demo samples. On a Mac preview checkout, use `--preview .tmp/release` instead of the directory and samples to build a ZIP and SHA256.txt only.

The sample arguments refer to the approved 2720 × 1530 paper boat JPEG and the separate 640 × 360 eight-second MP4 with sound. Use only material cleared for distribution. The demo embeds the original samples and the complete Mac ZIP. To reuse those samples from a previous local demo page, extract the JPEG and MP4 data URLs without executing its scripts. If you change either sample, update the demo captions, dimensions and price examples accordingly. To regenerate the bilingual cover art from the offline panel, use `python3 scripts/render-readme.py sample.jpg`.

The stable Mac release contains the Mac ZIP, its offline demo and SHA256.txt. Packaging verifies the installer, embedded download and both README links locally. Use a separate directory for each release. For the Mac ZIP alone, run `npm run package:mac -- .tmp/mac`.

### Windows x64 preview builds

The published Windows preview stays on its own release tag until hardware checks and distribution are resolved. Use Zig 0.15.2 to cross-compile the two x64 helpers from `native/windows` with `npm run build:windows`, then run `npm run package:windows -- .tmp/windows`. This produces a local preview for the current source version. Run the [Windows device checks](WINDOWS_VERIFY.md) on Windows before considering a stable build.

## Build and verify a Linux release

Run `npm ci`, `npm run build` and `npm run package:linux -- .tmp/linux` in a trusted checkout. Use `npm run package:linux -- --verify .tmp/linux/Craft-Flow-0.7.0-Linux.zip` to recheck the archive. When publishing Mac and Linux assets together under the shared `v0.7.0` tag, run `npm run package:linux -- .tmp/release` into the same release directory after `npm run package:release` (or merge the Linux line into `SHA256.txt`) so the single published `SHA256.txt` verifies both platforms for manual checksum checks and in-panel updates. Follow the [Linux quick start](LINUX_QUICKSTART.md) on the target desktop. Keep the debugging port on loopback. For upgrades, replace the old plugin directory as a unit and keep the backup outside the plugins directory.
