#!/usr/bin/env python3
"""
Craft Flow Official Zero-API-Key Flow Pack (Level 2): WeChat / Social Sticker Slicer
Turns any multi-sticker character sheet (green-screen, solid-color, or RGBA PNG) generated
with Google Flow credits into crisp, spill-free platform-ready transparent PNG stickers,
optional cover + 50x50 tray icon, ZIP archive, multi-backdrop QA contact sheet, and an
offline interactive HTML QA board — 100% locally with Python + Pillow (zero API keys).
"""

import argparse
import base64
from collections import deque
import html
import io
import json
import math
import os
import shutil
import subprocess
import zipfile

try:
    from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageOps
    from PIL.Image import Resampling
except ImportError:
    raise SystemExit("此工作流需要 Pillow >= 9.1。请为 Craft Flow 使用的 Python 3 安装或升级 Pillow，再重试。")


MAX_IMAGE_PIXELS = 25_000_000

PRESETS = {
    "wechat": {
        "label": "WeChat 240×240",
        "size": 240,
        "max_kb": 500,
        "cover_size": 240,
        "tray_size": 50,
    },
    "telegram": {
        "label": "Telegram 512×512",
        "size": 512,
        "max_kb": 512,
        "cover_size": 0,
        "tray_size": 0,
    },
    "discord": {
        "label": "Discord 320×320",
        "size": 320,
        "max_kb": 512,
        "cover_size": 0,
        "tray_size": 0,
    },
}

GRID_SPECS = {
    "4x2": (4, 2),
    "3x2": (3, 2),
    "4x4": (4, 4),
    "3x3": (3, 3),
    "2x2": (2, 2),
}


def load_font(size: int, text: str = ""):
    # Each pack is also usable on its own, without the installed plugin's resources.
    win_fonts = os.path.join(os.environ.get("SystemRoot") or os.environ.get("WINDIR") or "C:/Windows", "Fonts")
    weights = ("Bold", "Regular")
    candidates = [
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        os.path.join(win_fonts, "msyhbd.ttc"),
        os.path.join(win_fonts, "msyh.ttc"),
        os.path.join(win_fonts, "simsun.ttc"),
    ]
    for directory in ("/usr/share/fonts/opentype/noto", "/usr/share/fonts/noto-cjk",
                      "/usr/share/fonts/truetype/noto", "/usr/share/fonts/noto",
                      os.path.expanduser("~/.local/share/fonts"), win_fonts):
        candidates.extend(os.path.join(directory, f"NotoSansCJK-{weight}.ttc") for weight in weights)
    candidates.extend([
        "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        os.path.join(win_fonts, "segoeui.ttf"),
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/TTF/DejaVuSans.ttf",
    ])
    needs_cjk = any("\u3000" <= ch <= "\u9fff" or "\uac00" <= ch <= "\ud7af" for ch in text)
    # Fontconfig can locate distro-specific fonts outside the standard directories.
    if needs_cjk and shutil.which("fc-match"):
        try:
            match = subprocess.run(["fc-match", "-f", "%{file}", ":lang=zh-cn"], timeout=3,
                                   capture_output=True, encoding="utf-8", errors="replace")
            if match.returncode == 0:
                candidates.append(match.stdout.strip())
        except (OSError, subprocess.TimeoutExpired):
            pass
    for fp in candidates:
        if os.path.isfile(fp):
            try:
                font = ImageFont.truetype(fp, size)
                if needs_cjk and bytes(font.getmask("中")) == bytes(font.getmask("\uffff")):
                    continue
                return font
            except OSError:
                continue
    if needs_cjk:
        raise RuntimeError("未找到可用的中文字体。请安装微软雅黑或 Noto Sans CJK（Ubuntu: fonts-noto-cjk，Arch: noto-fonts-cjk），或改用英文。")
    return ImageFont.load_default()


def expand_path(raw: str) -> str:
    if not raw or not isinstance(raw, str):
        return ""
    value = raw.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
        value = value[1:-1].strip()
    return os.path.abspath(os.path.expanduser(value)) if value else ""


def resolve_source_image(ctx: dict) -> str:
    inputs = ctx.get("inputs") or {}
    raw = inputs.get("sheetPath")
    if raw is not None and not isinstance(raw, str):
        raise RuntimeError("请填写本地贴纸拼图路径。")
    explicit = expand_path(raw)
    if raw and raw.strip():
        if not os.path.isfile(explicit):
            raise RuntimeError(f"指定的贴纸拼图原图不存在：{raw.strip()}。请检查路径，或留空使用当前工程的图片。")
        return explicit
    proj = ctx.get("project") or {}
    # A prior QA sheet or reel contact sheet is not a new sticker source.
    previews = {expand_path(run.get("previewImagePath")) for run in proj.get("workflowRuns") or []
                if run.get("workflowId") in ("wechat-sticker-pack", "flow-storyboard-reel")}
    candidates = [
        proj.get("stickerSheetPath"),
        proj.get("sourceImagePath"),
        proj.get("latestPreviewPath"),
    ]
    layers = [l for l in (proj.get("layers") or []) if l.get("visible", True) and l.get("path")]
    if layers:
        candidates.append(layers[-1].get("path"))
        candidates.append(layers[0].get("path"))
    for c in candidates:
        p = expand_path(c or "")
        if p and p not in previews and os.path.isfile(p):
            return p
    raise RuntimeError(
        "未找到可用的贴纸拼图原图。请上传/填写 sheetPath，或先将 Google Flow 生成的贴纸拼图导入当前工程。"
    )


def sample_corner_colors(rgb: Image.Image) -> list:
    w, h = rgb.size
    patch = max(4, min(14, min(w, h) // 40))
    coords = [
        (0, 0, patch, patch),
        (w - patch, 0, w, patch),
        (0, h - patch, patch, h),
        (w - patch, h - patch, w, h),
    ]
    samples = []
    for box in coords:
        crop = rgb.crop(box).resize((1, 1), Resampling.BILINEAR)
        samples.append(crop.getpixel((0, 0)))
    return samples


def median_rgb(colors: list) -> tuple:
    rs = sorted(c[0] for c in colors)
    gs = sorted(c[1] for c in colors)
    bs = sorted(c[2] for c in colors)
    mid = len(colors) // 2
    return (rs[mid], gs[mid], bs[mid])


def max_color_spread(colors: list) -> int:
    spread = 0
    for i in range(len(colors)):
        for j in range(i + 1, len(colors)):
            d = max(abs(colors[i][k] - colors[j][k]) for k in range(3))
            if d > spread:
                spread = d
    return spread


def detect_bg_mode(rgba: Image.Image, requested: str) -> str:
    if requested in ("alpha", "green-screen", "solid-corner"):
        return requested
    w, h = rgba.size
    alpha = rgba.getchannel("A")
    # Fast downscaled check for native alpha transparency
    small_a = alpha.resize((min(256, w), min(256, h)), Resampling.BILINEAR)
    a_bytes = small_a.tobytes()
    total = len(a_bytes)
    trans_ratio = sum(1 for v in a_bytes if v < 24) / max(1, total)
    sw, sh = small_a.size
    border = (
        list(a_bytes[:sw])
        + list(a_bytes[(sh - 1) * sw :])
        + [a_bytes[y * sw] for y in range(sh)]
        + [a_bytes[y * sw + (sw - 1)] for y in range(sh)]
    )
    border_trans = sum(1 for v in border if v < 32) / max(1, len(border))
    if trans_ratio > 0.12 and border_trans > 0.55:
        return "alpha"

    corners = sample_corner_colors(rgba.convert("RGB"))
    med = median_rgb(corners)
    spread = max_color_spread(corners)
    if spread <= 75 and med[1] >= 105 and (med[1] - max(med[0], med[2])) >= 42:
        return "green-screen"
    return "solid-corner"


def exterior_flood_mask(candidate_bg_l: Image.Image, threshold: int = 128, max_side: int = 560) -> Image.Image:
    """Fast border-seeded BFS on a compact proxy mask so interior character regions are protected."""
    w, h = candidate_bg_l.size
    scale = min(1.0, max_side / float(max(w, h)))
    pw = max(16, int(round(w * scale)))
    ph = max(16, int(round(h * scale)))
    small = candidate_bg_l.resize((pw, ph), Resampling.BILINEAR)
    raw = small.tobytes()
    visited = bytearray(pw * ph)
    q = deque()

    def seed(x: int, y: int):
        idx = y * pw + x
        if not visited[idx] and raw[idx] >= threshold:
            visited[idx] = 1
            q.append((x, y))

    for x in range(pw):
        seed(x, 0)
        seed(x, ph - 1)
    for y in range(ph):
        seed(0, y)
        seed(pw - 1, y)

    while q:
        x, y = q.popleft()
        if x > 0:
            idx = y * pw + (x - 1)
            if not visited[idx] and raw[idx] >= threshold:
                visited[idx] = 1
                q.append((x - 1, y))
        if x + 1 < pw:
            idx = y * pw + (x + 1)
            if not visited[idx] and raw[idx] >= threshold:
                visited[idx] = 1
                q.append((x + 1, y))
        if y > 0:
            idx = (y - 1) * pw + x
            if not visited[idx] and raw[idx] >= threshold:
                visited[idx] = 1
                q.append((x, y - 1))
        if y + 1 < ph:
            idx = (y + 1) * pw + x
            if not visited[idx] and raw[idx] >= threshold:
                visited[idx] = 1
                q.append((x, y + 1))

    mask_bytes = bytes(255 if v else 0 for v in visited)
    mask = Image.frombytes("L", (pw, ph), mask_bytes)
    # Dilate slightly so the full-resolution anti-aliased boundary lies completely inside exterior_mask
    mask = mask.filter(ImageFilter.MaxFilter(5))
    return mask.resize((w, h), Resampling.BILINEAR)


def remove_background_green(rgba: Image.Image) -> Image.Image:
    """Chroma-key green screen with border-seeded exterior protection & zero-halo green despill."""
    r, g, b, orig_a = rgba.split()
    rb_max = ImageChops.lighter(r, b)
    g_excess = ImageChops.subtract(g, rb_max)
    # Smooth brightness gate prevents dark neutral outlines with minor green noise from keying out
    g_gate = g.point(lambda v: 0 if v < 52 else (255 if v >= 88 else int((v - 52) * 255 / 36)))
    green_prob = ImageChops.darker(
        g_excess.point(lambda v: 0 if v <= 18 else (255 if v >= 58 else int((v - 18) * 255 / 40))),
        g_gate,
    )
    exterior = exterior_flood_mask(green_prob, threshold=96)
    soft_alpha = ImageChops.invert(green_prob)
    # Keep original alpha strictly inside non-exterior regions (protects green shirts/leaves!)
    keyed_alpha = Image.composite(ImageChops.darker(orig_a, soft_alpha), orig_a, exterior)
    # Mild alpha cleanup for faint green-screen compression dust
    keyed_alpha = keyed_alpha.point(lambda v: 0 if v < 14 else (255 if v > 246 else v))

    # Green spill suppression on boundary fringe pixels (clamps G <= max(R, B))
    strict_inner = keyed_alpha.filter(ImageFilter.MinFilter(7))
    fringe_zone = ImageChops.invert(strict_inner)
    despill_mask = ImageChops.darker(fringe_zone, exterior.filter(ImageFilter.MaxFilter(5)))
    g_despilled = Image.composite(ImageChops.darker(g, rb_max), g, despill_mask)
    return Image.merge("RGBA", (r, g_despilled, b, keyed_alpha))


def remove_background_solid(rgba: Image.Image) -> Image.Image:
    """Exterior flood-fill solid backdrop removal that preserves interior highlights & eyes."""
    rgb = rgba.convert("RGB")
    corners = sample_corner_colors(rgb)
    bg_color = median_rgb(corners)
    solid = Image.new("RGB", rgba.size, bg_color)
    diff = ImageChops.difference(rgb, solid)
    dr, dg, db = diff.split()
    dist = ImageChops.lighter(ImageChops.lighter(dr, dg), db)
    bg_prob = dist.point(lambda v: 255 if v <= 16 else (0 if v >= 48 else int((48 - v) * 255 / 32)))
    exterior = exterior_flood_mask(bg_prob, threshold=96)

    orig_a = rgba.getchannel("A")
    soft_alpha = ImageChops.invert(bg_prob)
    keyed_alpha = Image.composite(ImageChops.darker(orig_a, soft_alpha), orig_a, exterior)
    keyed_alpha = keyed_alpha.point(lambda v: 0 if v < 16 else (255 if v > 244 else v))
    out = rgba.copy()
    out.putalpha(keyed_alpha)
    return out


def trim_alpha_bbox(rgba: Image.Image, threshold: int = 16):
    mask = rgba.getchannel("A").point(lambda v: 255 if v >= threshold else 0)
    return mask.getbbox()


def find_grid_cuts(alpha: Image.Image, cols: int, rows: int) -> tuple:
    """Locate lowest-energy gutter lines near expected grid divisions so off-center sheets never clip."""
    w, h = alpha.size
    fg = alpha.point(lambda v: 255 if v >= 24 else 0)
    # Fast column and row projections via 1px resize
    col_energy = list(fg.resize((w, 1), Resampling.BOX).tobytes())
    row_energy = list(fg.resize((1, h), Resampling.BOX).tobytes())

    def pick_cuts(energy: list, length: int, count: int) -> list:
        cuts = [0]
        cell = length / float(count)
        window = max(6, int(cell * 0.16))
        for i in range(1, count):
            center = int(round(i * cell))
            lo = max(cuts[-1] + max(12, int(cell * 0.45)), center - window)
            hi = min(length - max(12, int(cell * 0.45)), center + window)
            if lo >= hi:
                cuts.append(center)
                continue
            best_pos = center
            best_score = float("inf")
            for pos in range(lo, hi + 1):
                # Prefer zero-energy gutter closest to ideal center
                e = energy[pos]
                score = e * 100.0 + abs(pos - center) * 0.25
                if score < best_score:
                    best_score = score
                    best_pos = pos
            cuts.append(best_pos)
        cuts.append(length)
        return cuts

    return pick_cuts(col_energy, w, cols), pick_cuts(row_energy, h, rows)


def slice_by_grid(rgba: Image.Image, cols: int, rows: int) -> list:
    x_cuts, y_cuts = find_grid_cuts(rgba.getchannel("A"), cols, rows)
    boxes = []
    w, h = rgba.size
    min_area = max(144, int((w * h) / (cols * rows) * 0.015))
    for r in range(rows):
        for c in range(cols):
            cell_box = (x_cuts[c], y_cuts[r], x_cuts[c + 1], y_cuts[r + 1])
            cell = rgba.crop(cell_box)
            tight = trim_alpha_bbox(cell, threshold=18)
            if not tight:
                continue
            tw = tight[2] - tight[0]
            th = tight[3] - tight[1]
            if tw * th < min_area:
                continue
            boxes.append(
                (
                    cell_box[0] + tight[0],
                    cell_box[1] + tight[1],
                    cell_box[0] + tight[2],
                    cell_box[1] + tight[3],
                )
            )
    return boxes


def slice_by_connected_components(rgba: Image.Image, max_side: int = 440) -> list:
    """8-connected island detection with gentle morphological bridging for floating hearts/captions."""
    w, h = rgba.size
    scale = min(1.0, max_side / float(max(w, h)))
    pw = max(32, int(round(w * scale)))
    ph = max(32, int(round(h * scale)))
    small_a = rgba.getchannel("A").resize((pw, ph), Resampling.BOX)
    bin_mask = small_a.point(lambda v: 255 if v >= 20 else 0)
    # Gently bridge small 2-3px detached sparkles/text strokes without merging distinct stickers
    bridged = bin_mask.filter(ImageFilter.MaxFilter(5))
    raw = bridged.tobytes()
    visited = bytearray(pw * ph)
    min_pixels = max(24, int(pw * ph * 0.0032))
    raw_boxes = []

    for y in range(ph):
        row_off = y * pw
        for x in range(pw):
            idx = row_off + x
            if raw[idx] == 0 or visited[idx]:
                continue
            visited[idx] = 1
            q = deque([(x, y)])
            minx = maxx = x
            miny = maxy = y
            count = 0
            while q:
                cx, cy = q.popleft()
                count += 1
                if cx < minx:
                    minx = cx
                if cx > maxx:
                    maxx = cx
                if cy < miny:
                    miny = cy
                if cy > maxy:
                    maxy = cy
                for ny in range(max(0, cy - 1), min(ph, cy + 2)):
                    noff = ny * pw
                    for nx in range(max(0, cx - 1), min(pw, cx + 2)):
                        nidx = noff + nx
                        if raw[nidx] and not visited[nidx]:
                            visited[nidx] = 1
                            q.append((nx, ny))
            if count >= min_pixels:
                raw_boxes.append((minx, miny, maxx + 1, maxy + 1))

    if not raw_boxes:
        return []

    # Sort into natural reading rows (top-to-bottom, left-to-right)
    avg_h = sum(b[3] - b[1] for b in raw_boxes) / float(len(raw_boxes))
    row_tol = max(10.0, avg_h * 0.52)
    raw_boxes.sort(key=lambda b: ((b[1] + b[3]) * 0.5, b[0]))
    rows = []
    for box in raw_boxes:
        cy = (box[1] + box[3]) * 0.5
        placed = False
        for row in rows:
            rcy = sum((b[1] + b[3]) * 0.5 for b in row) / len(row)
            if abs(cy - rcy) <= row_tol:
                row.append(box)
                placed = True
                break
        if not placed:
            rows.append([box])

    ordered = []
    for row in sorted(rows, key=lambda r: min(b[1] for b in r)):
        row.sort(key=lambda b: b[0])
        ordered.extend(row)

    inv_x = w / float(pw)
    inv_y = h / float(ph)
    pad = max(3, int(round(3.0 / max(0.05, scale))))
    final_boxes = []
    for bx0, by0, bx1, by1 in ordered:
        x0 = max(0, int(math.floor(bx0 * inv_x)) - pad)
        y0 = max(0, int(math.floor(by0 * inv_y)) - pad)
        x1 = min(w, int(math.ceil(bx1 * inv_x)) + pad)
        y1 = min(h, int(math.ceil(by1 * inv_y)) + pad)
        tight = trim_alpha_bbox(rgba.crop((x0, y0, x1, y1)), threshold=16)
        if not tight:
            continue
        final_boxes.append((x0 + tight[0], y0 + tight[1], x0 + tight[2], y0 + tight[3]))
    return final_boxes


def auto_slice_boxes(rgba: Image.Image, layout: str) -> tuple:
    if layout in GRID_SPECS:
        cols, rows = GRID_SPECS[layout]
        return slice_by_grid(rgba, cols, rows), f"{cols}x{rows} grid"
    if layout == "connected":
        return slice_by_connected_components(rgba), "connected"

    # Auto mode: prefer clean connected islands first
    w, h = rgba.size
    islands = slice_by_connected_components(rgba)
    if 2 <= len(islands) <= 24:
        max_w = max((b[2] - b[0]) / float(w) for b in islands)
        max_h = max((b[3] - b[1]) / float(h) for b in islands)
        if max_w < 0.72 and max_h < 0.72:
            return islands, f"auto-islands ({len(islands)})"

    # Fallback: score common grid layouts by lowest gutter energy
    alpha = rgba.getchannel("A")
    fg = alpha.point(lambda v: 255 if v >= 24 else 0)
    col_e = list(fg.resize((w, 1), Resampling.BOX).tobytes())
    row_e = list(fg.resize((1, h), Resampling.BOX).tobytes())
    best_name = "4x2"
    best_score = float("inf")
    for name, (cols, rows) in GRID_SPECS.items():
        xc, yc = find_grid_cuts(alpha, cols, rows)
        gutter_cost = (
            sum(col_e[x] for x in xc[1:-1]) / max(1, cols - 1)
            + sum(row_e[y] for y in yc[1:-1]) / max(1, rows - 1)
        )
        # Mild preference for aspect-compatible grids
        aspect_err = abs((w / float(h)) - (cols / float(rows))) * 22.0
        score = gutter_cost + aspect_err
        if score < best_score:
            best_score = score
            best_name = name
    cols, rows = GRID_SPECS[best_name]
    boxes = slice_by_grid(rgba, cols, rows)
    if boxes:
        return boxes, f"auto-grid ({best_name})"
    tight = trim_alpha_bbox(rgba, threshold=16)
    return ([tight] if tight else []), "single"


def resize_rgba_premultiplied(img: Image.Image, size: tuple) -> Image.Image:
    """Premultiplied RGBa LANCZOS resize prevents dark fringe halos along transparent borders."""
    return img.convert("RGBa").resize(size, Resampling.LANCZOS).convert("RGBA")


def add_diecut_outline(canvas: Image.Image, outline_px: int) -> Image.Image:
    if outline_px <= 0:
        return canvas
    alpha = canvas.getchannel("A")
    # Smooth radial dilation using Gaussian blur + crisp anti-aliased threshold (round corners!)
    blur_r = max(1.0, float(outline_px) * 0.92)
    dilated = alpha
    # Iteratively expand for larger radii so outer edge remains opaque & round
    steps = max(1, int(math.ceil(outline_px / 2.2)))
    for _ in range(steps):
        dilated = dilated.filter(ImageFilter.MaxFilter(3))
    soft = dilated.filter(ImageFilter.GaussianBlur(radius=blur_r * 0.45))
    stroke_alpha = soft.point(lambda v: 0 if v < 56 else (255 if v > 136 else int((v - 56) * 255 / 80)))
    outline = Image.new("RGBA", canvas.size, (255, 255, 255, 0))
    outline.putalpha(stroke_alpha)
    return Image.alpha_composite(outline, canvas)


def format_sticker(crop: Image.Image, target_size: int, padding_pct: int, outline_px: int) -> Image.Image:
    pad_px = max(2, int(round(target_size * (padding_pct / 100.0))))
    inner_max = max(16, target_size - 2 * (pad_px + outline_px))
    cw, ch = crop.size
    scale = min(inner_max / float(max(1, cw)), inner_max / float(max(1, ch)))
    nw = max(1, int(round(cw * scale)))
    nh = max(1, int(round(ch * scale)))
    resized = resize_rgba_premultiplied(crop, (nw, nh))

    canvas = Image.new("RGBA", (target_size, target_size), (0, 0, 0, 0))
    ox = (target_size - nw) // 2
    oy = (target_size - nh) // 2
    canvas.alpha_composite(resized, (ox, oy))
    if outline_px > 0:
        canvas = add_diecut_outline(canvas, outline_px)
    return canvas


def save_compliant_png(img: Image.Image, out_path: str, max_kb: int) -> tuple:
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True, compress_level=9)
    data = buf.getvalue()
    quantized = False
    if len(data) > max_kb * 1024:
        q = img.quantize(colors=256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG)
        buf2 = io.BytesIO()
        q.save(buf2, format="PNG", optimize=True, compress_level=9)
        if len(buf2.getvalue()) < len(data):
            data = buf2.getvalue()
            quantized = True
    with open(out_path, "wb") as f:
        f.write(data)
    return len(data), quantized


def check_edge_touch(img: Image.Image) -> bool:
    w, h = img.size
    a = img.getchannel("A")
    px = a.load()
    for x in range(w):
        if px[x, 0] > 40 or px[x, h - 1] > 40:
            return True
    for y in range(h):
        if px[0, y] > 40 or px[w - 1, y] > 40:
            return True
    return False


def draw_checker_tile(w: int, h: int, cell: int = 12) -> Image.Image:
    im = Image.new("RGBA", (w, h), (226, 223, 217, 255))
    d = ImageDraw.Draw(im)
    for y in range(0, h, cell):
        for x in range(0, w, cell):
            if ((x // cell) + (y // cell)) % 2 == 1:
                d.rectangle((x, y, min(w, x + cell), min(h, y + cell)), fill=(204, 200, 193, 255))
    return im


def render_preview_sheet(
    sticker_records: list,
    out_path: str,
    title: str,
    preset_label: str,
    bg_mode_used: str,
    slice_mode_used: str,
):
    """Obsidian Atelier multi-backdrop QA contact sheet (ZERO green UI accents!)."""
    n = len(sticker_records)
    cols = 4 if n >= 7 else (3 if n >= 5 else max(1, min(4, n)))
    rows = max(1, int(math.ceil(n / float(cols))))

    card_w = 264
    card_h = 304
    gap = 18
    margin = 34
    header_h = 104
    footer_h = 46

    total_w = max(860, margin * 2 + cols * card_w + (cols - 1) * gap)
    total_h = header_h + rows * card_h + (rows - 1) * gap + margin + footer_h

    sheet = Image.new("RGBA", (total_w, total_h), (11, 12, 16, 255))
    draw = ImageDraw.Draw(sheet)

    # Top warm vermilion accent rule
    draw.rectangle((0, 0, total_w, 4), fill=(232, 84, 50, 255))

    f_title = load_font(26, text=title)
    f_sub = load_font(14)
    f_meta = load_font(13)
    f_small = load_font(11)

    display_title = title.strip() if title.strip() else "WeChat / Social Sticker QA Sheet"
    draw.text((margin, 24), display_title, font=f_title, fill=(245, 242, 235, 255))
    sub_text = f"{preset_label}  ·  {n} Stickers  ·  Key: {bg_mode_used}  ·  Slice: {slice_mode_used}  ·  Zero API Key Local"
    draw.text((margin, 62), sub_text, font=f_sub, fill=(168, 164, 156, 255))

    all_ok = all(rec["compliant"] for rec in sticker_records)
    pill_text = "ALL SPECS PASS" if all_ok else "CHECK FLAGS"
    pill_bg = (227, 160, 72, 255) if all_ok else (232, 84, 50, 255)
    pill_fg = (11, 12, 16, 255) if all_ok else (255, 250, 245, 255)
    pb = draw.textbbox((0, 0), pill_text, font=f_meta)
    ptw, pth = pb[2] - pb[0], pb[3] - pb[1]
    pw = max(144, ptw + 32)
    ph = 32
    px0, py0 = total_w - margin - pw, 28
    draw.rounded_rectangle((px0, py0, px0 + pw, py0 + ph), radius=7, fill=pill_bg)
    draw.text((px0 + (pw - ptw) // 2 - pb[0], py0 + (ph - pth) // 2 - pb[1]), pill_text, font=f_meta, fill=pill_fg)

    # Subtle divider
    draw.line((margin, header_h - 12, total_w - margin, header_h - 12), fill=(36, 39, 48, 255), width=1)

    backdrops = [
        ("DARK", (20, 22, 29, 255)),
        ("IVORY", (245, 242, 235, 255)),
        ("CHECKER", None),
        ("GRAY", (226, 224, 219, 255)),
    ]

    grid_w = cols * card_w + (cols - 1) * gap
    start_x = (total_w - grid_w) // 2

    for idx, rec in enumerate(sticker_records):
        r = idx // cols
        c = idx % cols
        cx = start_x + c * (card_w + gap)
        cy = header_h + r * (card_h + gap)

        # Card shell
        draw.rounded_rectangle(
            (cx, cy, cx + card_w, cy + card_h),
            radius=12,
            fill=(22, 24, 31, 255),
            outline=(48, 52, 64, 255),
            width=1,
        )

        # Sticker preview well (alternating Dark / Ivory / Checker / Neutral Gray so edges are audited!)
        well_x = cx + 12
        well_y = cy + 12
        well_s = card_w - 24
        bd_label, bd_color = backdrops[idx % len(backdrops)]
        if bd_color is None:
            well = draw_checker_tile(well_s, well_s, cell=12)
        else:
            well = Image.new("RGBA", (well_s, well_s), bd_color)

        st_im = Image.open(rec["path"]).convert("RGBA")
        thumb = resize_rgba_premultiplied(st_im, (well_s - 20, well_s - 20))
        well.alpha_composite(thumb, (10, 10))

        # Rounded mask for well
        rmask = Image.new("L", (well_s, well_s), 0)
        ImageDraw.Draw(rmask).rounded_rectangle((0, 0, well_s - 1, well_s - 1), radius=8, fill=255)
        sheet.paste(well, (well_x, well_y), rmask)

        # Caption footer inside card
        cap_y = well_y + well_s + 11
        badge_col = (227, 160, 72, 255) if rec["compliant"] else (232, 84, 50, 255)
        draw.text((cx + 14, cap_y), f"#{idx + 1:02d}  ·  {bd_label}", font=f_meta, fill=(245, 242, 235, 255))
        meta_r = f"{rec['width']}×{rec['height']} · {rec['sizeKb']:.1f} KB"
        draw.text((cx + 14, cap_y + 20), meta_r, font=f_small, fill=(156, 152, 146, 255))
        status_txt = "PASS" if rec["compliant"] else "WARN"
        draw.text((cx + card_w - 52, cap_y + 2), status_txt, font=f_small, fill=badge_col)

    draw.text(
        (margin, total_h - 32),
        "Craft Flow · Zero-API-Key Local Sticker Pack Pipeline · Obsidian Atelier QA",
        font=f_small,
        fill=(116, 114, 110, 255),
    )
    sheet.convert("RGB").save(out_path, format="PNG", optimize=True)


def write_qa_board_html(
    sticker_records: list,
    out_path: str,
    title: str,
    preset_label: str,
    bg_mode_used: str,
    slice_mode_used: str,
    cover_path: str = "",
    tray_path: str = "",
):
    """Self-contained offline HTML inspection board (4 backdrops, zero green UI accents)."""
    def b64_img(fp: str) -> str:
        with open(fp, "rb") as f:
            return "data:image/png;base64," + base64.b64encode(f.read()).decode("ascii")

    cards_html = []
    for idx, rec in enumerate(sticker_records):
        data_uri = b64_img(rec["path"])
        flags = ", ".join(rec["flags"]) if rec["flags"] else "OK"
        pill_cls = "pill-ok" if rec["compliant"] else "pill-warn"
        fname = os.path.basename(rec["path"])
        cards_html.append(
            f"""
            <div class="card">
              <div class="stage">
                <img src="{data_uri}" alt="Sticker {idx + 1:02d}" />
              </div>
              <div class="meta">
                <div>
                  <strong>#{idx + 1:02d} {html.escape(fname)}</strong>
                  <div class="sub">{rec['width']}×{rec['height']} · {rec['sizeKb']:.1f} KB · {html.escape(flags)}</div>
                </div>
                <span class="pill {pill_cls}">{'PASS' if rec['compliant'] else 'FLAG'}</span>
              </div>
              <a class="dl" href="{data_uri}" download="{html.escape(fname)}">Download PNG</a>
            </div>
            """
        )

    extras_html = ""
    if cover_path and os.path.isfile(cover_path):
        c_uri = b64_img(cover_path)
        t_uri = b64_img(tray_path) if tray_path and os.path.isfile(tray_path) else ""
        extras_html = f"""
        <div class="extras">
          <div class="extra-item">
            <div class="stage sm"><img src="{c_uri}" alt="Cover" /></div>
            <div><strong>cover_240x240.png</strong><div class="sub">WeChat Main Cover</div>
            <a class="dl inline" href="{c_uri}" download="cover_240x240.png">Download</a></div>
          </div>
          {f'''<div class="extra-item">
            <div class="stage xs"><img src="{t_uri}" alt="Tray" /></div>
            <div><strong>tray_icon_50x50.png</strong><div class="sub">WeChat 50×50 Tray Icon</div>
            <a class="dl inline" href="{t_uri}" download="tray_icon_50x50.png">Download</a></div>
          </div>''' if t_uri else ''}
        </div>
        """

    safe_title = html.escape(title.strip() or "Craft Flow Sticker QA Board")
    doc = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>{safe_title}</title>
<style>
  :root {{
    --bg: #0b0c10; --panel: #151821; --line: #2a2e3a; --ink: #f5f2eb;
    --muted: #9e9a92; --accent: #e85432; --amber: #e3a048;
  }}
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif; background: var(--bg); color: var(--ink); padding: 28px; }}
  .wrap {{ max-width: 1120px; margin: 0 auto; }}
  .top {{ display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; padding-bottom: 18px; border-bottom: 1px solid var(--line); margin-bottom: 20px; }}
  h1 {{ margin: 0 0 6px; font-size: 22px; letter-spacing: -0.02em; }}
  .sub {{ font-size: 12px; color: var(--muted); }}
  .swatches {{ display: flex; gap: 8px; flex-wrap: wrap; }}
  .swatches button {{ background: var(--panel); color: var(--ink); border: 1px solid var(--line); border-radius: 8px; padding: 7px 12px; cursor: pointer; font-size: 12px; }}
  .swatches button.active {{ border-color: var(--accent); background: rgba(232,84,50,0.16); color: #fff; }}
  .grid {{ display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 14px; }}
  .card {{ background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 10px; }}
  .stage {{ aspect-ratio: 1; border-radius: 8px; display: flex; align-items: center; justify-content: center; padding: 12px; transition: background 140ms ease; }}
  .stage img {{ max-width: 100%; max-height: 100%; object-fit: contain; }}
  body[data-bd="dark"] .stage {{ background: #14161d; }}
  body[data-bd="ivory"] .stage {{ background: #f5f2eb; }}
  body[data-bd="gray"] .stage {{ background: #e2e0db; }}
  body[data-bd="checker"] .stage {{ background-color: #e4e1db; background-image: linear-gradient(45deg,#c9c5bd 25%,transparent 25%),linear-gradient(-45deg,#c9c5bd 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#c9c5bd 75%),linear-gradient(-45deg,transparent 75%,#c9c5bd 75%); background-size: 20px 20px; background-position: 0 0,0 10px,10px -10px,-10px 0; }}
  .meta {{ display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; font-size: 12.5px; }}
  .pill {{ font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 5px; font-family: ui-monospace, monospace; }}
  .pill-ok {{ background: rgba(227,160,72,0.18); color: var(--amber); border: 1px solid rgba(227,160,72,0.45); }}
  .pill-warn {{ background: rgba(232,84,50,0.2); color: #ff8e72; border: 1px solid rgba(232,84,50,0.45); }}
  .dl {{ display: block; text-align: center; text-decoration: none; font-size: 12px; padding: 6px 10px; border-radius: 7px; background: rgba(245,242,235,0.06); color: var(--ink); border: 1px solid var(--line); }}
  .dl:hover {{ border-color: var(--accent); }}
  .dl.inline {{ display: inline-block; margin-top: 6px; }}
  .extras {{ display: flex; gap: 14px; flex-wrap: wrap; margin-bottom: 18px; }}
  .extra-item {{ display: flex; align-items: center; gap: 12px; background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 10px 14px; }}
  .stage.sm {{ width: 80px; height: 80px; padding: 6px; }}
  .stage.xs {{ width: 64px; height: 64px; padding: 6px; }}
</style>
</head>
<body data-bd="checker">
<div class="wrap">
  <div class="top">
    <div>
      <h1>{safe_title}</h1>
      <div class="sub">{html.escape(preset_label)} · {len(sticker_records)} Stickers · Key: {html.escape(bg_mode_used)} · Slice: {html.escape(slice_mode_used)} · Offline QA</div>
    </div>
    <div class="swatches" id="swatches">
      <button data-set="checker" class="active">Checkerboard</button>
      <button data-set="dark">Obsidian Dark</button>
      <button data-set="ivory">Warm Ivory</button>
      <button data-set="gray">Neutral Gray</button>
    </div>
  </div>
  {extras_html}
  <div class="grid">{''.join(cards_html)}</div>
</div>
<script>
document.querySelectorAll('#swatches button').forEach(btn => {{
  btn.addEventListener('click', () => {{
    document.body.dataset.bd = btn.dataset.set;
    document.querySelectorAll('#swatches button').forEach(b => b.classList.toggle('active', b === btn));
  }});
}});
</script>
</body>
</html>
"""
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(doc)


def input_number(inputs: dict, name: str, fallback: float) -> float:
    value = inputs.get(name)
    return fallback if value is None or not str(value).strip() else float(value)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--context", required=True)
    args = parser.parse_args()

    with open(args.context, "r", encoding="utf-8") as f:
        ctx = json.load(f)

    inputs = ctx.get("inputs") or {}
    out_dir = ctx["outputDir"]
    os.makedirs(out_dir, exist_ok=True)
    stickers_dir = os.path.join(out_dir, "stickers")
    os.makedirs(stickers_dir, exist_ok=True)

    preset_key = str(inputs.get("platformPreset") or "wechat").strip().lower()
    preset = PRESETS.get(preset_key, PRESETS["wechat"])
    requested_bg = str(inputs.get("bgMode") or "auto").strip().lower()
    requested_layout = str(inputs.get("layout") or "auto").strip().lower()
    outline_px = max(0, min(10, int(round(input_number(inputs, "outlinePx", 4)))))
    padding_pct = max(4, min(18, int(round(input_number(inputs, "paddingPct", 8)))))
    pack_title = str(inputs.get("packTitle") or "").strip()

    src_path = resolve_source_image(ctx)
    with Image.open(src_path) as raw_im:
        w, h = raw_im.size
        if w * h > MAX_IMAGE_PIXELS:
            raise RuntimeError(f"图片像素过大（{w}×{h}），超过 25MP 安全上限。")
        if min(w, h) < 12:
            raise RuntimeError("贴纸拼图尺寸过小，无法切分。请换用更清晰的原图。")
        img = ImageOps.exif_transpose(raw_im).convert("RGBA")

    bg_mode = detect_bg_mode(img, requested_bg)
    if bg_mode == "green-screen":
        keyed = remove_background_green(img)
    elif bg_mode == "solid-corner":
        keyed = remove_background_solid(img)
    else:
        keyed = img

    boxes, slice_desc = auto_slice_boxes(keyed, requested_layout)
    if not boxes:
        raise RuntimeError("未能从原图中切分出有效贴纸区域，请检查背景模式或切换切分网格。")

    target_size = preset["size"]
    max_kb = preset["max_kb"]
    sticker_records = []
    outputs = []

    for idx, box in enumerate(boxes[:24], start=1):
        crop = keyed.crop(box)
        formatted = format_sticker(crop, target_size, padding_pct, outline_px)
        fname = f"{idx:02d}.png"
        fpath = os.path.join(stickers_dir, fname)
        size_bytes, quantized = save_compliant_png(formatted, fpath, max_kb)
        size_kb = size_bytes / 1024.0
        flags = []
        if size_kb > max_kb:
            flags.append(f"over_{max_kb}kb")
        if check_edge_touch(formatted):
            flags.append("edge_touch")
        if quantized:
            flags.append("palette_optimized")
        compliant = size_kb <= max_kb and "edge_touch" not in flags
        rec = {
            "index": idx,
            "file": f"stickers/{fname}",
            "path": fpath,
            "width": target_size,
            "height": target_size,
            "sizeBytes": size_bytes,
            "sizeKb": round(size_kb, 2),
            "compliant": compliant,
            "flags": flags,
        }
        sticker_records.append(rec)

    cover_path = ""
    tray_path = ""
    if preset["cover_size"] > 0 and sticker_records:
        first_crop = keyed.crop(boxes[0])
        cover_im = format_sticker(first_crop, preset["cover_size"], padding_pct, outline_px)
        cover_path = os.path.join(out_dir, "cover_240x240.png")
        save_compliant_png(cover_im, cover_path, max_kb)
        outputs.append({"kind": "image", "label": "微信主封面 240×240", "path": cover_path})

    if preset["tray_size"] > 0 and sticker_records:
        first_crop = keyed.crop(boxes[0])
        tray_outline = max(0, min(2, outline_px // 2))
        tray_im = format_sticker(first_crop, preset["tray_size"], 6, tray_outline)
        tray_path = os.path.join(out_dir, "tray_icon_50x50.png")
        save_compliant_png(tray_im, tray_path, 100)
        outputs.append({"kind": "image", "label": "微信聊天页图标 50×50", "path": tray_path})

    preview_path = os.path.join(out_dir, "preview_sheet.png")
    render_preview_sheet(sticker_records, preview_path, pack_title, preset["label"], bg_mode, slice_desc)

    qa_html_path = os.path.join(out_dir, "qa-board.html")
    write_qa_board_html(
        sticker_records,
        qa_html_path,
        pack_title,
        preset["label"],
        bg_mode,
        slice_desc,
        cover_path=cover_path,
        tray_path=tray_path,
    )

    manifest_path = os.path.join(out_dir, "manifest.json")
    manifest = {
        "packTitle": pack_title or "Sticker Pack",
        "platformPreset": preset_key,
        "presetLabel": preset["label"],
        "bgMode": bg_mode,
        "sliceMode": slice_desc,
        "outlinePx": outline_px,
        "paddingPct": padding_pct,
        "stickerCount": len(sticker_records),
        "allCompliant": all(r["compliant"] for r in sticker_records),
        "stickers": [{k: v for k, v in r.items() if k != "path"} for r in sticker_records],
    }
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    zip_path = os.path.join(out_dir, "sticker-pack.zip")
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for rec in sticker_records:
            zf.write(rec["path"], arcname=rec["file"])
        if cover_path and os.path.isfile(cover_path):
            zf.write(cover_path, arcname="cover_240x240.png")
        if tray_path and os.path.isfile(tray_path):
            zf.write(tray_path, arcname="tray_icon_50x50.png")
        zf.write(manifest_path, arcname="manifest.json")

    final_outputs = [
        {"kind": "image", "label": "多底色透明边缘质检图", "path": preview_path},
        {"kind": "file", "label": "表情包提交压缩包 ZIP", "path": zip_path},
        {"kind": "file", "label": "离线多底色交互质检页 HTML", "path": qa_html_path},
        {"kind": "file", "label": "合规清单 manifest.json", "path": manifest_path},
        *outputs,
    ]
    for rec in sticker_records:
        final_outputs.append(
            {"kind": "image", "label": f"贴纸 #{rec['index']:02d} ({rec['sizeKb']:.0f}KB)", "path": rec["path"]}
        )

    pass_count = sum(1 for r in sticker_records if r["compliant"])
    summary = (
        f"已完成 {len(sticker_records)} 枚 {preset['label']} 透明贴纸切分打包（合规 {pass_count}/{len(sticker_records)}，"
        f"抠图：{bg_mode}，切分：{slice_desc}），已生成多底色质检图、离线 HTML 质检页与上传 ZIP（零 API Key）。"
    )
    result = {
        "summary": summary,
        "previewImagePath": preview_path,
        "outputs": final_outputs,
        "nextModule": "flows",
    }
    with open(ctx["resultPath"], "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, ValueError, Image.DecompressionBombError) as exc:
        raise SystemExit(str(exc))
