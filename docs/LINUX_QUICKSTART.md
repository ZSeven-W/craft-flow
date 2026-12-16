# Craft Flow · Ubuntu / GNU/Linux

Use [Antigravity App 2.34.0 or later](https://antigravity.google/docs/mcp-apps/) with regular Google Chrome or Chromium on Ubuntu / GNU/Linux.

## Prerequisites on Ubuntu

- **Google Chrome** (`/usr/bin/google-chrome`) or **Chromium** (`/usr/bin/chromium` / `/usr/bin/chromium-browser`)
- **AT-SPI2 Python bindings** (preinstalled on standard Ubuntu Desktop):
  - `python3-gi`, `gir1.2-atspi-2.0`, `at-spi2-core`
  - Optional folder picker: `zenity` (GNOME) or `kdialog` (KDE)
- **Media tools** (for video import/export and Flow Packs): `ffmpeg`, `ffprobe`, and `python3-pil` (Pillow >= 9.1)

## Install from the Linux ZIP

1. Extract the ZIP so the `craft-flow` folder contains `plugin.json` directly inside.
2. Copy `craft-flow` to `~/.gemini/config/plugins/craft-flow`.
3. Open **Antigravity App -> Plugins -> Craft Flow**.
4. Choose **Sign in to Google Flow** (or **Open Flow Music** for Flow Music). Craft Flow launches Chrome with `--force-renderer-accessibility` so AT-SPI2 can inspect the visible Flow page without a browser extension or API key.

## Notes on Accessibility (AT-SPI2)

- If you connect to an already-running Chrome window, make sure desktop accessibility (`toolkit-accessibility`) is enabled or launch Chrome via Craft Flow's **Sign in to Google Flow** button (which passes `--force-renderer-accessibility`).
- If AT-SPI2 cannot read your Chrome session (for example in minimal window managers without `at-spi-bus-launcher`), you can still download images, videos, and audio from `flow.google.com` or `flowmusic.app` and use manual import in Craft Flow.
