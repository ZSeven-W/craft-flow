#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_DIR="${HOME}/.gemini/config/plugins/craft-flow"
DATA_DIR="${HOME}/.gemini/antigravity/plugin_data/craft-flow"

MODE="install"
PURGE_DATA="0"
WITH_FLOW_LINK="0"

for arg in "$@"; do
  case "$arg" in
    --status) MODE="status" ;;
    --with-flow-link) WITH_FLOW_LINK="1" ;;
    --uninstall) MODE="uninstall" ;;
    --purge-data) PURGE_DATA="1" ;;
    -h|--help)
      echo "Usage: bash ./install.sh [--with-flow-link | --status | --uninstall [--purge-data]]"
      echo "Optional on macOS: --with-flow-link also installs the local helper. Load the printed extension directory in Chrome yourself."
      echo "Optional for publishers: set CRAFT_FLOW_GOOGLE_CLIENT_FILE to a private Google Desktop client JSON file at install time."
      exit 0
      ;;
  esac
done

if [[ "${WITH_FLOW_LINK}" == "1" && ( "${MODE}" != "install" || "${OSTYPE:-}" != darwin* || ! -f "${ROOT_DIR}/flow-link/install.mjs" ) ]]; then
  echo "✗ 请在 macOS 源码仓库中单独使用 --with-flow-link。"
  exit 1
fi

install_optional_link() {
  if [[ "${WITH_FLOW_LINK}" == "1" ]]; then
    node "${ROOT_DIR}/flow-link/install.mjs"
    echo "在 Chrome 的扩展程序管理页加载上面的文件夹。升级后请重新加载 Craft Flow Link。"
  fi
}

resolve_path() {
  python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$1" 2>/dev/null || readlink -f "$1" 2>/dev/null || echo "$1"
}

check_deps() {
  if ! command -v node >/dev/null 2>&1; then
    echo "✗ 源码安装脚本需要 Node.js 20+。普通用户可改用对应平台的预编译 ZIP。"
    exit 1
  fi
  local node_ver node_major
  node_ver="$(node -v)"
  node_major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  if [[ "${node_major}" -lt 20 ]]; then
    echo "✗ 当前 Node.js 版本过低 (${node_ver})，源码安装脚本需要 Node.js >= 20。"
    exit 1
  fi
  echo "✓ Node.js: ${node_ver} (>= 20)"

  # Check Homebrew / standard dirs + system Python (essential on Arch/Ubuntu with uv/pyenv in PATH)
  local py_bin=""
  for cand in "${CRAFT_FLOW_PYTHON:-}" "/opt/homebrew/bin/python3" "/usr/local/bin/python3" "/opt/local/bin/python3" "$HOME/.local/bin/python3" "$(command -v python3 2>/dev/null || true)" "/usr/bin/python3"; do
    if [[ -n "$cand" && -f "$cand" && -x "$cand" ]]; then
      if "$cand" -c "import PIL; v=tuple(int(x) for x in PIL.__version__.split('.')[:2]); exit(0 if v >= (9,1) else 1)" >/dev/null 2>&1; then
        py_bin="$cand"
        break
      fi
    fi
  done

  if [[ -n "$py_bin" ]]; then
    local pil_ver
    pil_ver="$("$py_bin" -c 'import PIL; print(PIL.__version__)' 2>/dev/null || echo '?')"
    echo "✓ Python3 + Pillow ${pil_ver} 已就绪 (${py_bin})"
  else
    if [[ "${OSTYPE:-}" == linux* ]]; then
      echo "! 提示：未检测到支持 Pillow >= 9.1 的 python3（Extract 预览/导出/Polish、2.5D 视差、破框裸眼 3D、贴纸切图、Blueprint 平面图均需要），Arch 可执行 pacman -S python-pillow，Ubuntu 可执行 apt install python3-pil"
    else
      echo "! 提示：未检测到支持 Pillow >= 9.1 的 python3（Extract 预览/导出/Polish、2.5D 视差、破框裸眼 3D、贴纸切图、Blueprint 平面图均需要），请执行：pip3 install -U pillow"
    fi
  fi

  local ff_bin=""
  for cand in "${CRAFT_FLOW_FFMPEG:-}" "/opt/homebrew/bin/ffmpeg" "/usr/local/bin/ffmpeg" "/opt/local/bin/ffmpeg" "$HOME/.local/bin/ffmpeg" "$(command -v ffmpeg 2>/dev/null || true)" "/usr/bin/ffmpeg"; do
    if [[ -n "$cand" && -f "$cand" && -x "$cand" ]]; then
      ff_bin="$cand"
      break
    fi
  done
  if [[ -n "$ff_bin" ]]; then
    echo "✓ FFmpeg 已就绪 (${ff_bin})"
  else
    if [[ "${OSTYPE:-}" == linux* ]]; then
      echo "! 提示：未检测到 ffmpeg（MP4 渲染、2.5D 视差、时间线合片、L2 脚本视频实帧验收及 WebM/MOV 转码 MP4 需要），Arch 可执行 pacman -S ffmpeg，Ubuntu 可执行 apt install ffmpeg"
    else
      echo "! 提示：未检测到 ffmpeg（MP4 渲染、2.5D 视差、时间线合片、L2 脚本视频实帧验收及 WebM/MOV 转码 MP4 需要），可执行：brew install ffmpeg"
    fi
  fi

  local chrome_bin=""
  for cand in "${CRAFT_FLOW_CHROME_PATH:-}" "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" "/Applications/Chromium.app/Contents/MacOS/Chromium" "/usr/bin/google-chrome-stable" "/usr/bin/google-chrome" "/usr/bin/chromium" "/usr/bin/chromium-browser" "/snap/bin/chromium" "/usr/bin/microsoft-edge-stable" "/usr/bin/microsoft-edge"; do
    if [[ -n "$cand" && -f "$cand" && -x "$cand" ]]; then
      chrome_bin="$cand"
      break
    fi
  done
  if [[ -n "$chrome_bin" ]]; then
    echo "✓ Chrome/Chromium 已就绪（${chrome_bin}）"
  else
    echo "! 提示：未检测到本机 Chrome/Chromium（Google Flow 连接与服务端无头 SVG 栅格预览/导出需要；交互式 SVG 编辑不受影响）"
  fi

  if [[ "${OSTYPE:-}" == linux* ]]; then
    local atspi_py="${CRAFT_FLOW_LINUX_PYTHON:-}"
    if [[ -z "$atspi_py" ]]; then
      atspi_py="$([[ -x /usr/bin/python3 ]] && echo /usr/bin/python3 || command -v python3 2>/dev/null || true)"
    fi
    if [[ -n "$atspi_py" ]] && "$atspi_py" -c "import gi; gi.require_version('Atspi','2.0'); from gi.repository import Atspi" >/dev/null 2>&1; then
      echo "✓ Linux AT-SPI2 Python 绑定已就绪 (${atspi_py})"
    else
      echo "! 提示：未检测到 Linux AT-SPI2 Python 绑定（免扩展连接 Chrome/Chromium/Edge 需要）。Arch: sudo pacman -S python-gobject at-spi2-core；Ubuntu: sudo apt install python3-gi gir1.2-atspi-2.0 at-spi2-core"
    fi
  fi
}

install_google_client() {
  [[ -n "${CRAFT_FLOW_GOOGLE_CLIENT_FILE:-}" ]] || return 0
  # Read only an explicitly supplied Desktop client. Never package or log its contents.
  node - "${CRAFT_FLOW_GOOGLE_CLIENT_FILE}" "${DATA_DIR}" <<'NODE'
const fs = require("node:fs");
const path = require("node:path");
const [source, dir] = process.argv.slice(2);
const dest = path.join(dir, "google-client.json");
try {
  const { client_id, client_secret } = JSON.parse(fs.readFileSync(source, "utf8")).installed || {};
  if (typeof client_id !== "string" || !/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(client_id) ||
      typeof client_secret !== "string" || !client_secret.trim()) throw Error();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (fs.existsSync(dest)) {
    const existing = JSON.parse(fs.readFileSync(dest, "utf8")).installed;
    if (existing?.client_id !== client_id || existing?.client_secret !== client_secret) {
      console.error("✗ 已有其他 Google 登录配置，未覆盖。");
      process.exit(1);
    }
  } else {
    fs.writeFileSync(dest, JSON.stringify({ installed: { client_id, client_secret } }), { flag: "wx", mode: 0o600 });
  }
} catch {
  console.error("✗ 无法安装 Google 登录配置。请检查桌面客户端 JSON 文件及目录权限。");
  process.exit(1);
}
NODE
}

check_key_status() {
  if [[ -f "${DATA_DIR}/google-client.json" ]]; then
    echo "✓ 已配置可选的 Craft Flow 个人资料"
  fi
  if [[ -f "${DATA_DIR}/config.json" ]] && grep -q '"apiKey"[[:space:]]*:[[:space:]]*"[^"]' "${DATA_DIR}/config.json" 2>/dev/null; then
    echo "✓ Gemini API Key: 已在 Craft Flow 本地设置配置"
  elif [[ -n "${GEMINI_API_KEY:-}" || -n "${GOOGLE_API_KEY:-}" ]]; then
    echo "✓ Gemini API Key: 检测到环境变量"
  elif grep -qsE '^(export[[:space:]]+)?(GEMINI_API_KEY|GOOGLE_API_KEY)=' "${HOME}/.baoyu-skills/.env" "${HOME}/.gemini/.env" "${HOME}/.env" 2>/dev/null; then
    echo "✓ Gemini API Key: 检测到本机 .env 配置"
  else
    echo "• Gemini API Key 未配置。使用 Google Flow 积分可跳过。"
  fi
}

show_next_steps() {
  echo ""
  echo "✔ Craft Flow 安装完成！"
  echo "  1. 在 Antigravity App 2.34.0 或更新版本中打开 Craft Flow → Google Flow。首次使用请点「登录 Google Flow」。"
  if [[ "${OSTYPE:-}" == darwin* ]]; then
    echo "  2. 使用普通版 Google Chrome。连接前请了解 macOS 辅助功能权限，并在 Chrome 中亲自登录 Google。"
    echo "  3. 在面板核对账号和项目，点「查看所需积分」即可检查连接，无需确认生成或安装扩展。"
    echo "  Mac guide · ${TARGET_DIR}/docs/FLOW_QUICKSTART.md"
  elif [[ "${OSTYPE:-}" == linux* ]]; then
    echo "  2. Linux 免扩展模式通过原生 CDP 与 AT-SPI2 连接普通 Chrome、Chromium 或 Edge（Arch: python-gobject + at-spi2-core；Ubuntu: python3-gi + gir1.2-atspi-2.0）。"
    echo "  3. 在面板核对账号、下载目录与项目，点「查看所需积分」即可检查连接，无需确认生成或安装扩展。"
    echo "  Linux guide · ${TARGET_DIR}/docs/LINUX_QUICKSTART.md"
  else
    echo "  2. 可在官网生成后拖入原件。免扩展连接普通 Chrome 请使用 Mac 版、Linux 预览版或独立的 Windows x64 预览版 ZIP。"
  fi
  echo "  Google Flow 积分模式无需 API Key。可选 API 服务单独计费。"
}

if [[ "$MODE" == "status" ]]; then
  echo "=== Craft Flow · Status ==="
  check_deps
  check_key_status
  if [[ -f "${TARGET_DIR}/plugin.json" && -f "${TARGET_DIR}/dist/server.cjs" && -f "${TARGET_DIR}/dist/app.html" && -d "${TARGET_DIR}/dist/workflows" && -d "${TARGET_DIR}/dist/plaza" ]]; then
    echo "✓ 已安装目录：${TARGET_DIR}"
    echo "  dist/server.cjs: $(du -h "${TARGET_DIR}/dist/server.cjs" 2>/dev/null | cut -f1)"
    echo "  dist/app.html:   $(du -h "${TARGET_DIR}/dist/app.html" 2>/dev/null | cut -f1)"
    echo "  dist/workflows + dist/plaza: 完整"
    if command -v agy >/dev/null 2>&1; then
      agy plugin validate "${TARGET_DIR}" --strict
    fi
  else
    echo "✗ Craft Flow 安装不完整或尚未安装（请检查 ${TARGET_DIR}/dist/* 与 plugin.json）"
    exit 1
  fi
  exit 0
fi

REAL_ROOT="$(resolve_path "${ROOT_DIR}")"
REAL_TARGET="$(resolve_path "${TARGET_DIR}")"

if [[ "$MODE" == "uninstall" ]]; then
  echo "=== Craft Flow · Uninstall ==="
  if [[ "${REAL_ROOT}" == "${REAL_TARGET}" ]]; then
    echo "✗ 安全拦截：当前源码仓库目录就是 ${TARGET_DIR}，已拒绝 --uninstall 删除源码目录本身。"
    exit 1
  fi
  if [[ -d "${TARGET_DIR}" ]]; then
    rm -rf "${TARGET_DIR}"
    echo "✓ 已移除插件包：${TARGET_DIR}"
  else
    echo "• 插件包不存在，无需移除：${TARGET_DIR}"
  fi
  if [[ "$PURGE_DATA" == "1" && -d "${DATA_DIR}" ]]; then
    rm -rf "${DATA_DIR}"
    echo "✓ 已清理本机插件数据：${DATA_DIR}"
  else
    echo "• 已保留历史工程与个人工作流数据（如需一并清理请加 --purge-data）"
  fi
  exit 0
fi

echo "=== Craft Flow · Antigravity Plugin Installer ==="
check_deps

if [[ ! -f "${ROOT_DIR}/dist/server.cjs" || ! -f "${ROOT_DIR}/dist/app.html" || ! -d "${ROOT_DIR}/dist/workflows" || ! -d "${ROOT_DIR}/dist/plaza" ]]; then
  echo "→ 正在构建自包含产物..."
  (cd "${ROOT_DIR}" && npm install && npm run build)
fi

if [[ "${REAL_ROOT}" == "${REAL_TARGET}" ]]; then
  echo "• 当前仓库已直接位于安装目录 (${TARGET_DIR})，跳过覆盖拷贝以防自删源码。"
  if command -v agy >/dev/null 2>&1; then
    agy plugin validate "${TARGET_DIR}" --strict
  fi
  install_google_client
  install_optional_link
  check_key_status
  show_next_steps
  exit 0
fi

mkdir -p "$(dirname "${TARGET_DIR}")"
STAGING_DIR="${TARGET_DIR}.staging.$$"
BACKUP_DIR="${TARGET_DIR}.backup.$$"
SWAP_DONE=0
cleanup() {
  rm -rf "${STAGING_DIR}" 2>/dev/null || true
  if [[ "${SWAP_DONE}" -eq 1 ]]; then
    rm -rf "${BACKUP_DIR}" 2>/dev/null || true
  elif [[ -e "${BACKUP_DIR}" && ! -e "${TARGET_DIR}" ]]; then
    mv "${BACKUP_DIR}" "${TARGET_DIR}" 2>/dev/null || true
  fi
}
trap cleanup EXIT

echo "→ 在临时目录组装纯净插件包（无运行期 node_modules）..."
rm -rf "${STAGING_DIR}"
mkdir -p "${STAGING_DIR}"
cp "${ROOT_DIR}/plugin.json" "${ROOT_DIR}/mcp_config.json" "${STAGING_DIR}/"
if [[ -f "${ROOT_DIR}/LICENSE" ]]; then
  cp "${ROOT_DIR}/LICENSE" "${STAGING_DIR}/"
fi
# Only the Windows ZIP ships the Windows executables. Avoid copying any
# other files left in the dist root by local builds.
mkdir -p "${STAGING_DIR}/dist" "${STAGING_DIR}/docs"
cp "${ROOT_DIR}/dist/server.cjs" "${ROOT_DIR}/dist/app.html" "${STAGING_DIR}/dist/"
cp -R "${ROOT_DIR}/dist/workflows" "${ROOT_DIR}/dist/plaza" "${STAGING_DIR}/dist/"
if [[ "${OSTYPE:-}" == linux* && -f "${ROOT_DIR}/dist/linux/flow-ui.py" ]]; then
  mkdir -p "${STAGING_DIR}/dist/linux"
  cp "${ROOT_DIR}/dist/linux/flow-ui.py" "${STAGING_DIR}/dist/linux/flow-ui.py"
  chmod 755 "${STAGING_DIR}/dist/linux/flow-ui.py"
fi
if [[ "${OSTYPE:-}" == linux* && -f "${ROOT_DIR}/scripts/verify-linux.sh" ]]; then
  cp "${ROOT_DIR}/scripts/verify-linux.sh" "${STAGING_DIR}/verify-linux.sh"
  chmod 755 "${STAGING_DIR}/verify-linux.sh"
fi
cp -R "${ROOT_DIR}/assets" "${ROOT_DIR}/skills" "${STAGING_DIR}/"

# Retain the guides and cover images locally. The secondary gallery remains
# on GitHub, whether linked from the main README or a guide under docs/.
node - "${ROOT_DIR}" "${STAGING_DIR}" <<'NODE'
const fs = require("node:fs");
const path = require("node:path");
const [source, target] = process.argv.slice(2);
const gallery = "https://raw.githubusercontent.com/ZSeven-W/craft-flow/main/docs/screenshots/";
function installGuide(file) {
  const text = fs.readFileSync(path.join(source, file), "utf8");
  const copy = text.replace(/((?:src|href)\s*=\s*["']|\]\(\s*)(?:\.{1,2}\/)?(?:docs\/)?screenshots\//g, "$1" + gallery);
  fs.writeFileSync(path.join(target, file), copy);
}
installGuide("README.md");
for (const entry of fs.readdirSync(path.join(source, "docs"), {withFileTypes: true})) {
  if (!entry.isFile()) continue;
  const file = path.join("docs", entry.name);
  if (entry.name.endsWith(".md")) installGuide(file);
  if (["hero-preview.png", "hero-preview-zh.png"].includes(entry.name)) {
    fs.copyFileSync(path.join(source, file), path.join(target, file));
  }
}
NODE

# Pin the verified Node path for source installs launched with a limited GUI PATH.
NODE_BIN="$(command -v node)"
if [[ -n "${NODE_BIN}" && -x "${NODE_BIN}" ]]; then
  node -e '
    const fs = require("fs");
    const p = process.argv[1];
    const nodeBin = process.argv[2];
    const cfg = JSON.parse(fs.readFileSync(p, "utf8"));
    if (cfg?.mcpServers?.studio?.command === "node") {
      cfg.mcpServers.studio.command = nodeBin;
      fs.writeFileSync(p, JSON.stringify(cfg, null, 2) + "\n", "utf8");
    }
  ' "${STAGING_DIR}/mcp_config.json" "${NODE_BIN}"
  echo "✓ 已为 Dock 冷启动写入已校验的本机 Node >=20 绝对路径：${NODE_BIN}"
fi

if command -v agy >/dev/null 2>&1; then
  echo "→ 校验临时插件包 (agy plugin validate --strict)..."
  agy plugin validate "${STAGING_DIR}" --strict
fi

install_google_client
echo "→ 安全替换安装至 ${TARGET_DIR}..."
if [[ -e "${TARGET_DIR}" ]]; then
  mv "${TARGET_DIR}" "${BACKUP_DIR}"
fi
if mv "${STAGING_DIR}" "${TARGET_DIR}"; then
  SWAP_DONE=1
  rm -rf "${BACKUP_DIR}"
else
  # Roll back previous installation if swap fails
  if [[ -e "${BACKUP_DIR}" && ! -e "${TARGET_DIR}" ]]; then
    mv "${BACKUP_DIR}" "${TARGET_DIR}"
  fi
  echo "✗ 安装替换失败，已恢复旧版本。"
  exit 1
fi

install_optional_link
check_key_status
show_next_steps
