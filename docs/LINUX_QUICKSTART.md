# Craft Flow · GNU/Linux (Ubuntu & Arch Linux) 0.5.8

Use [Antigravity App 2.34.0 or later](https://antigravity.google/docs/mcp-apps/) with Google Chrome, Chromium, or Microsoft Edge on GNU/Linux (Ubuntu / Debian and Arch Linux) via zero-dependency native local CDP — working identically on **Wayland** (KDE Plasma, GNOME, wlroots) and **X11**, with no browser extension, API key, or desktop accessibility setup required.

在 GNU/Linux（Ubuntu / Debian 与 Arch Linux）上使用 [Antigravity App 2.34.0 或更新版本](https://antigravity.google/docs/mcp-apps/) 与普通版 Google Chrome、Chromium 或 Microsoft Edge，通过零依赖原生本机 CDP 连接 Google Flow 与 Flow Music，同时兼容 Wayland 与 X11，无需浏览器扩展、API Key 或额外桌面无障碍配置。

## Prerequisites · 环境依赖

### Arch Linux (and derivatives: CachyOS, EndeavourOS, Manjaro)

```bash
# Required: Node.js >= 22 (built-in WebSocket) + a Chromium-based browser
sudo pacman -S nodejs chromium
# Or install Google Chrome / Microsoft Edge from AUR (e.g. yay or paru):
# yay -S google-chrome
# yay -S microsoft-edge-stable-bin

# Recommended: native folder picker (KDE or GNOME), localized Downloads, video & image tools
sudo pacman -S kdialog ffmpeg python-pillow xdg-user-dirs   # KDE Plasma
# sudo pacman -S zenity ffmpeg python-pillow xdg-user-dirs  # GNOME / wlroots / XFCE
```

### Ubuntu / Debian

```bash
# Required: Node.js >= 22 (built-in WebSocket) + Google Chrome (.deb), Chromium, or Microsoft Edge
sudo apt update
sudo apt install zenity ffmpeg python3-pil xdg-user-dirs
```

- Supported browser paths: `/usr/bin/google-chrome-stable`, `/usr/bin/google-chrome`, `/opt/google/chrome/google-chrome`, `/usr/bin/chromium`, `/usr/bin/chromium-browser`, `/snap/bin/chromium`, `/usr/bin/microsoft-edge-stable`, `/usr/bin/microsoft-edge`, `/opt/microsoft/msedge/msedge`, and Flatpak exports. Override with `CRAFT_FLOW_CHROME_PATH` or `CRAFT_FLOW_EDGE_PATH`.
- **Desktop folder picker**: Craft Flow prefers `kdialog` on KDE Plasma (`XDG_CURRENT_DESKTOP`) and `zenity` on GNOME / wlroots / XFCE, and resolves your default Downloads directory via `xdg-user-dir DOWNLOAD` (`~/.config/user-dirs.dirs` fallback, then `~/Downloads`).

## Connecting Google Flow & Flow Music (Native Local CDP)

Craft Flow uses Node's built-in `WebSocket` to connect over localhost-only Chrome DevTools Protocol (CDP), sharing **one persistent browser WebSocket** across both **Google Flow** and **Flow Music**:

1. **Zero-prompt managed profile (recommended)**: Click **Sign in to Google Flow** or **Open Flow Music** in Craft Flow. This launches Chrome/Chromium/Edge with a dedicated persistent profile (`~/.gemini/antigravity/plugin_data/craft-flow/cdp-profile`, or `~/snap/chromium/common/craft-flow-cdp-profile` for Ubuntu Snap Chromium / `~/.var/app/<app-id>/config/craft-flow-cdp-profile` for Flatpak) and `--remote-debugging-port=0` — no launch flags, extensions, or consent dialogs.
2. **Attach to your regular Chrome / Chromium / Edge**: Enable `chrome://inspect/#remote-debugging` (which writes `~/.config/<browser>/DevToolsActivePort`), then click **Allow** once in Chrome's prompt when Craft Flow connects — or point directly to a localhost port via `CRAFT_FLOW_CHROME_CDP=9222`.
3. **Flow Music URL hygiene**: Ensure your Flow Music tab URL is clean (`https://www.flowmusic.app/session/<uuid>`, without extra tracking query parameters such as `?gad_source=...&gclid=...`), or open a fresh session via **Open Flow Music**.

## Install · 安装方式

### Option 1 · Linux ZIP (Ubuntu & Arch Linux)

1. Verify `SHA256.txt` against `Craft-Flow-<version>-Linux.zip`.
2. Extract the ZIP so the `craft-flow` folder contains `plugin.json` directly inside.
3. Copy `craft-flow` to `~/.gemini/config/plugins/craft-flow` (or run `agy plugin install ./craft-flow`).
4. Optional diagnostics: `bash ~/.gemini/config/plugins/craft-flow/verify-linux.sh` (or `--cdp`).
5. Open **Antigravity App → Plugins → Craft Flow** and choose **Sign in to Google Flow** (or **Open Flow Music** in Audio Studio).

### Option 2 · From source checkout (`install.sh`)

```bash
npm ci
npm run build
bash ./install.sh
```

### Option 3 · Arch Linux `PKGBUILD` (local checkout)

A local-only `makepkg` recipe is provided under `packaging/arch/PKGBUILD` (builds directly from this repository checkout with no remote release download):

```bash
cd packaging/arch
makepkg -si
craft-flow-install
```

To build from a separate staging directory, pass `CRAFT_FLOW_LOCAL_SRC=/path/to/craft-flow makepkg -si`.

## Empirical Platform Notes

- **Why native local CDP instead of AT-SPI2**: Live verification on Arch Linux / KDE Plasma 6 Wayland with Chrome 159 showed that Chromium on Linux omits the AT-SPI2 `EditableText` interface on both Google Flow's ProseMirror `<div contenteditable>` and Flow Music's `<textarea>` (`editable_iface=False`), blocking prompt entry over AT-SPI2. In addition, KDE Plasma and wlroots desktops leave `org.a11y.Status.IsEnabled=false` by default. Switching to zero-dependency native local CDP provides 100% feature parity (ProseMirror & `<textarea>` input, trusted clicks, background checks, original-size & MP3 downloads) across Wayland and X11 with zero system Python/GI dependencies.
- **Why Firefox is not supported**: Verified live on Arch Linux KDE Plasma Wayland with Firefox and Firefox Developer Edition. Although Gecko exposes AT-SPI2 frames and `EditableText` without launch flags, Firefox is intentionally unsupported due to two platform limitations: (1) Gecko's AT-SPI2 bridge does not expose a `showContextMenu` action on Google Flow media tiles, blocking original-size tile downloads; and (2) Gecko's AT-SPI2 `press` action dispatches a DOM `click` without `pointerdown`, so Flow Music's Radix UI `Settings menu` receives focus without opening the dropdown (`MENU` failure on inspect). Firefox also removed CDP in Firefox 141+.

## Downloads, Recovery & Privacy · 下载目录、恢复与隐私

- Craft Flow defaults to your `xdg-user-dir DOWNLOAD` folder (`~/.config/user-dirs.dirs`, fallback `~/Downloads`). If your browser downloads elsewhere, click **Choose folder** inside the Google Flow panel to select that local folder (`kdialog` on KDE, `zenity` on GNOME/others). **Reset to default** clears the preference without modifying browser settings.
- Sign-in, verification, welcome prompts, and credit spending are always performed by you. Local account history stores only a masked email, digest, and project path for up to 10 recent accounts, and pending recovery records keep no passwords, cookies, prompts, or approvals.

Craft Flow 是独立插件，与 Google 无隶属关系。Craft Flow is an independent plugin unaffiliated with Google.
