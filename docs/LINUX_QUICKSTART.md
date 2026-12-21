# Craft Flow · GNU/Linux (Ubuntu & Arch Linux) 0.5.8

Use [Antigravity App 2.34.0 or later](https://antigravity.google/docs/mcp-apps/) with regular Google Chrome, Chromium, or Microsoft Edge on GNU/Linux (Ubuntu / Debian and Arch Linux).

在 GNU/Linux（Ubuntu / Debian 与 Arch Linux）上使用 [Antigravity App 2.34.0 或更新版本](https://antigravity.google/docs/mcp-apps/) 与普通版 Google Chrome、Chromium 或 Microsoft Edge，通过原生 CDP 或桌面 AT-SPI2 接口连接 Google Flow 与 Flow Music，无需浏览器扩展或 API Key。

## Prerequisites · 环境依赖

### Arch Linux (and derivatives: CachyOS, EndeavourOS, Manjaro)

```bash
# Required for AT-SPI2 browser bridge
sudo pacman -S python python-gobject at-spi2-core

# Browser (choose one or more)
sudo pacman -S chromium
# Or install Google Chrome / Microsoft Edge from AUR (e.g. yay or paru):
# yay -S google-chrome
# yay -S microsoft-edge-stable-bin

# Recommended: folder picker (KDE or GNOME), localized Downloads, video & image tools
sudo pacman -S kdialog ffmpeg python-pillow xdg-user-dirs   # KDE Plasma
# sudo pacman -S zenity ffmpeg python-pillow xdg-user-dirs  # GNOME / wlroots / XFCE
```

> **Arch Linux Notes**
> - **Browser paths**: Craft Flow automatically detects `/usr/bin/google-chrome-stable` (AUR `google-chrome`), `/usr/bin/chromium` (`extra/chromium`), `/usr/bin/microsoft-edge-stable` (AUR `microsoft-edge-stable-bin`), and Flatpak exports, and verifies running browser processes via `/proc/<pid>/exe` (including after rolling-release `pacman -Syu` binary replacements).
> - **Python virtualenvs (`uv` / `pyenv` / `conda`)**: Craft Flow runs `dist/linux/flow-ui.py` with system `/usr/bin/python3` first so Arch's `python-gobject` (`gi.repository.Atspi`) works even when a virtualenv Python appears earlier in `PATH`. Override with `CRAFT_FLOW_LINUX_PYTHON` if needed.
> - **KDE Plasma Wayland**: When `XDG_CURRENT_DESKTOP` includes `KDE`, Craft Flow prefers `kdialog` over `zenity` for the downloads folder picker.
> - **Native CDP / DOM driver (recommended — 100% feature-complete for Google Flow & Flow Music on Wayland & X11)**: Craft Flow ships a zero-dependency native Chrome DevTools Protocol (CDP) driver for Chrome, Chromium, and Microsoft Edge (`CRAFT_FLOW_LINUX_DRIVER=auto|cdp|atspi`, default `auto`) covering **both Google Flow and Flow Music** over one shared persistent WebSocket.
>   - Clicking **Sign in to Google Flow** or **Open Flow Music** opens a dedicated persistent profile (`~/.gemini/antigravity/plugin_data/craft-flow/cdp-profile`) with `--remote-debugging-port=0` so ProseMirror & Flow Music `<textarea>` prompt entry, trusted clicks, background checks, and original-size / MP3 downloads work cleanly on both Wayland and X11 with zero flags, extensions, or consent popups.
>   - To attach to your regular Chrome/Chromium/Edge session instead, enable `chrome://inspect/#remote-debugging` (which creates `~/.config/google-chrome/DevToolsActivePort`, then click **Allow** once in Chrome) or set `CRAFT_FLOW_CHROME_CDP=9222`.
>   - For **Flow Music**, make sure the session URL has no extra tracking parameters (use clean `https://www.flowmusic.app/session/<uuid>`, not `?gad_source=...&gclid=...`).
>   - When no CDP endpoint is active, Craft Flow falls back to the AT-SPI2 bridge for already-open Chrome/Chromium/Edge tabs.
> - **Empirical note on Firefox (not supported)**: Verified live on Arch Linux KDE Plasma Wayland with Firefox and Firefox Developer Edition. Although Gecko exposes AT-SPI2 frames and `EditableText` without launch flags, Firefox is intentionally unsupported due to two platform limitations: (1) Gecko's AT-SPI2 bridge does not expose a `showContextMenu` action on Google Flow media tiles, blocking original-size tile downloads; and (2) Gecko's AT-SPI2 `press` action dispatches a DOM `click` without `pointerdown`, so Flow Music's Radix UI `Settings menu` trigger receives focus without opening the menu (`MENU` failure on inspect). Firefox also removed CDP in Firefox 141+. Use Chrome, Chromium, or Microsoft Edge via native CDP for full Google Flow and Flow Music support.

### Ubuntu / Debian

```bash
# Required for AT-SPI2 browser bridge (preinstalled on standard Ubuntu Desktop)
sudo apt update
sudo apt install python3-gi gir1.2-atspi-2.0 at-spi2-core

# Optional folder picker, localized Downloads, and media tools
sudo apt install zenity ffmpeg python3-pil xdg-user-dirs
```

- Supported browser paths: `/usr/bin/google-chrome`, `/usr/bin/google-chrome-stable`, `/usr/bin/chromium`, `/usr/bin/chromium-browser`, `/snap/bin/chromium`, `/usr/bin/microsoft-edge`, `/usr/bin/microsoft-edge-stable`, and Flatpak exports. Override with `CRAFT_FLOW_CHROME_PATH` or `CRAFT_FLOW_EDGE_PATH`.

## Install · 安装方式

### Option 1 · Linux ZIP (Ubuntu & Arch Linux)

1. Verify `SHA256.txt` against `Craft-Flow-<version>-Linux.zip`.
2. Extract the ZIP so the `craft-flow` folder contains `plugin.json` directly inside.
3. Copy `craft-flow` to `~/.gemini/config/plugins/craft-flow` (or run `agy plugin install ./craft-flow`).
4. Optional diagnostics: `bash ~/.gemini/config/plugins/craft-flow/verify-linux.sh`.
5. Open **Antigravity App → Plugins → Craft Flow** and choose **Sign in to Google Flow** (or **Open Flow Music** in Audio Studio).

### Option 2 · From source checkout (`install.sh`)

```bash
npm ci
npm run build
bash ./install.sh
```

### Option 3 · Arch Linux `PKGBUILD`

A local `makepkg` recipe is provided under `packaging/arch/PKGBUILD`. To build directly from your local checkout:

```bash
cd packaging/arch
CRAFT_FLOW_LOCAL_SRC="$PWD/../.." makepkg -si
craft-flow-install
```

## Notes on Accessibility (AT-SPI2) & Wayland

- Craft Flow launches Chrome, Chromium, or Edge with `--new-window --force-renderer-accessibility` and `ACCESSIBILITY_ENABLED=1` so AT-SPI2 exposes the visible Google Flow / Flow Music controls without an extension or remote debugging port.
- **KDE Plasma / Wayland / wlroots (Arch Linux)**: By default `org.a11y.Status.IsEnabled` is `false`, so a browser launched normally will not register on AT-SPI2 (and opening a second Chrome window reuses the existing non-accessibility process, ignoring `--force-renderer-accessibility`). To expose Chrome/Chromium to AT-SPI2:
  1. Enable session AT-SPI2: `busctl --user set-property org.a11y.Bus /org/a11y/bus org.a11y.Status IsEnabled b true` (or enable Screen Reader in KDE System Settings → Accessibility).
  2. Persist `--force-renderer-accessibility` in `~/.config/chrome-flags.conf` (Arch `google-chrome`) or `~/.config/chromium-flags.conf`, and fully quit + reopen the browser so the main process starts with AT-SPI2 enabled.
- Run `bash ./verify-linux.sh --flow` (AT-SPI2 Flow project check), `bash ./verify-linux.sh --cdp` (native CDP port/tab check), or `bash ./verify-linux.sh --music` (AT-SPI2 Flow Music check) to verify visibility without pressing any controls or printing private text.
- If AT-SPI2 is unavailable (for example, in a minimal window manager without `at-spi-bus-launcher`), you can still download images, MP4 videos, and MP3/WAV audio manually from `flow.google.com` or `flowmusic.app` and drop them into Craft Flow.

## Downloads, Recovery & Privacy · 下载目录、恢复与隐私

- Craft Flow defaults to your `xdg-user-dir DOWNLOAD` folder (`~/.config/user-dirs.dirs`, fallback `~/Downloads`). If your browser downloads elsewhere, click **Choose folder** inside the Google Flow panel to select that local folder (`kdialog` on KDE, `zenity` on GNOME/others). **Reset to default** clears the preference without modifying browser settings.
- Sign-in, verification, welcome prompts, and credit spending are always performed by you. Local account history stores only a masked email, digest, and project path for up to 10 recent accounts, and pending recovery records keep no passwords, cookies, prompts, or approvals.

Craft Flow 是独立插件，与 Google 无隶属关系。Craft Flow is an independent plugin unaffiliated with Google.
