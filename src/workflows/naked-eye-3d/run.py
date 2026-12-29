#!/usr/bin/env python3
"""
Craft Flow Official Flow Pack (Level 2): Naked-Eye 3D Pop-Out Poster & Motion MP4
Renders an editorial gallery / comic frame where the background stays clipped inside
the 3D frame while the RGBA foreground subject breaks cleanly OUTSIDE the border
with realistic depth drop shadow, optional SFX badge, and optional 30fps parallax MP4!
"""

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import tempfile
from PIL import Image, ImageDraw, ImageFilter, ImageFont


STYLES = {
    "warm-comic": {
        "bg": (239, 234, 224, 255),
        "dot": (214, 206, 193, 255),
        "frame_border": (20, 22, 26, 255),
        "inner_accent": (224, 70, 52, 255),
        "frame_shadow": (20, 18, 16, 115),
        "fg_shadow": (14, 12, 10, 145),
        "caption_bg": (20, 22, 26, 255),
        "caption_fg": (244, 239, 230, 255),
        "badge_bg": (224, 70, 52, 255),
        "badge_fg": (255, 251, 245, 255),
        "badge_stroke": (20, 22, 26, 255),
    },
    "obsidian-gallery": {
        "bg": (14, 15, 20, 255),
        "dot": (34, 38, 48, 255),
        "frame_border": (244, 239, 230, 230),
        "inner_accent": (227, 160, 72, 255),
        "frame_shadow": (0, 0, 0, 175),
        "fg_shadow": (0, 0, 0, 195),
        "caption_bg": (24, 27, 35, 245),
        "caption_fg": (244, 239, 230, 255),
        "badge_bg": (227, 160, 72, 255),
        "badge_fg": (14, 15, 20, 255),
        "badge_stroke": (244, 239, 230, 255),
    },
    "vermilion-editorial": {
        "bg": (20, 21, 27, 255),
        "dot": (44, 34, 36, 255),
        "frame_border": (224, 70, 52, 255),
        "inner_accent": (244, 239, 230, 220),
        "frame_shadow": (0, 0, 0, 180),
        "fg_shadow": (0, 0, 0, 195),
        "caption_bg": (224, 70, 52, 255),
        "caption_fg": (255, 250, 244, 255),
        "badge_bg": (244, 239, 230, 255),
        "badge_fg": (20, 21, 27, 255),
        "badge_stroke": (224, 70, 52, 255),
    },
}


# Latin fonts can open successfully but still render CJK text as missing glyphs.
_CJK = re.compile(r"[\u2e80-\u312f\u31a0-\u31ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff\uff01-\uffef\U00020000-\U000323af]")
_CJK_FONTS = [
    # Debian/Ubuntu, Arch, Fedora, and common alternatives.
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/google-noto-cjk/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
    "C:/Windows/Fonts/msyhbd.ttc",
    "C:/Windows/Fonts/meiryob.ttc",
    "C:/Windows/Fonts/malgunbd.ttf",
]


def load_font(size: int, text: str = ""):
    candidates = [
        # macOS
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        *(_CJK_FONTS if _CJK.search(text) else []),
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
        # Linux
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/TTF/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
        "/usr/share/fonts/noto/NotoSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/usr/share/fonts/liberation/LiberationSans-Bold.ttf",
        # Windows
        "C:/Windows/Fonts/segoeuib.ttf",
        "C:/Windows/Fonts/arialbd.ttf",
    ]
    for fp in candidates:
        if os.path.exists(fp):
            try:
                return ImageFont.truetype(fp, size)
            except Exception:
                pass
    return ImageFont.load_default()


def build_backdrop(w: int, h: int, style: dict) -> Image.Image:
    im = Image.new("RGBA", (w, h), style["bg"])
    draw = ImageDraw.Draw(im)
    step = max(24, int(min(w, h) / 30))
    dot_r = max(1, int(step / 14))
    for y in range(step // 2, h, step):
        for x in range(step // 2, w, step):
            draw.ellipse((x - dot_r, y - dot_r, x + dot_r, y + dot_r), fill=style["dot"])
    return im


def make_drop_shadow(rgba_img: Image.Image, color: tuple, blur_radius: float) -> Image.Image:
    alpha = rgba_img.getchannel("A")
    shadow = Image.new("RGBA", rgba_img.size, (color[0], color[1], color[2], 0))
    scaled_alpha = alpha.point(lambda a: int(a * (color[3] / 255.0)))
    shadow.putalpha(scaled_alpha)
    if blur_radius > 0:
        shadow = shadow.filter(ImageFilter.GaussianBlur(radius=blur_radius))
    return shadow


# Each side is scanned in its own coordinates, with the outermost pixel
# at x=0. All classification and tip finishing happens once, before motion.
_FLIP = Image.Transpose
_SIDES = {
    "left": None,
    "right": _FLIP.FLIP_LEFT_RIGHT,
    "top": _FLIP.TRANSPOSE,
    "bottom": _FLIP.TRANSVERSE,
}


def edge_runs(column):
    """Ignore faint antialiasing and isolated pixels, but retain fine ink."""
    start = None
    for i, value in enumerate(column + b"\0"):
        if value >= 80:
            if start is None:
                start = i
        elif start is not None:
            if i - start >= 2:
                yield start, i
            start = None


def stroke_extension(edge, runs, pad):
    """Finish short interrupted strokes using their local tangent and colour.

    A single sampled column is tapered to a point. This is only for narrow
    contacts, never for a large cut through the body of the subject.
    """
    cap = Image.new("RGBA", (pad, edge.height))
    depth = edge.width - 1
    samples = list(edge_runs(edge.getchannel("A").crop((depth, 0, depth + 1, edge.height)).tobytes()))
    for start, end in runs:
        width = end - start
        mid = (start + end) / 2
        near = [(a, b) for a, b in samples if a < end and b > start]
        a, b = min(near, key=lambda v: abs(sum(v) / 2 - mid), default=(start, end))
        slope = max(-3, min(3, (mid - (a + b) / 2) / max(1, depth)))
        length = max(2, min(pad, round(width * .55), round(width * depth / max(1, b - a - width))))
        strip = edge.crop((0, start, 1, end))
        for x in range(length):
            t = (x + .5) / length
            h = max(1, round(width * (1 - t) ** .75))
            y = round(mid + slope * (x + .5) - h / 2)
            cap.alpha_composite(strip.resize((1, h), Image.Resampling.LANCZOS), (pad - x - 1, y))
    return cap


def prepare_layer(fg):
    """Return (expanded RGBA, pinned sides, original rect) or None for classic placement."""
    alpha = fg.getchannel("A")
    if alpha.getextrema()[0] >= 80:
        return None  # Solid rectangular layers have no cutout contour to follow.
    pinned, extensions = set(), {}
    for side, op in _SIDES.items():
        # Read borders only. Avoid rotating the full-resolution image for each edge.
        horizontal = side in ("top", "bottom")
        length, span = (fg.height, fg.width) if horizontal else fg.size
        depth = min(length, max(2, round(length * .007) + 1))
        offset = length - depth if side in ("right", "bottom") else 0
        rect = (offset, 0, offset + depth, span)
        edge = fg.crop((0, offset, span, offset + depth) if horizontal else rect)
        if op is not None:
            edge = edge.transpose(op)
        runs = list(edge_runs(edge.getchannel("A").crop((0, 0, 1, span)).tobytes()))
        if not runs:
            continue
        widths = [b - a for a, b in runs]
        if max(widths) >= .05 * span or sum(widths) >= .10 * span:
            pinned.add(side)
        else:
            pad = max(2, min(round(.03 * length), round(max(widths) * .55)))
            cap = stroke_extension(edge, runs, pad)
            extensions[side] = (pad, cap.transpose(op) if op is not None else cap)
    if not extensions:
        return (fg, pinned, (0, 0, *fg.size)) if pinned else None
    left, right, top, bottom = (extensions.get(side, (0,))[0] for side in _SIDES)
    w, h = fg.size
    canvas = Image.new("RGBA", (w + left + right, h + top + bottom))
    canvas.paste(fg, (left, top))
    for side, (_, cap) in extensions.items():
        origin = {"left": (0, top), "right": (left + w, top),
                  "top": (left, 0), "bottom": (left, top + h)}[side]
        canvas.paste(cap, origin)
    return canvas, pinned, (left, top, w, h)


def protected_placement(plan, canvas_w, canvas_h, scale, lift, px, py):
    """Solve in output coordinates, independently of the moving picture frame."""
    image, pins, (left, top, w, h) = plan
    # A wide contact needs overscan; a pair on the same axis needs both edges covered.
    span = max(.74, min(.98, .965 + .25 * (scale - 1.2))) if pins else min(.91, .71 * scale)

    def axis(size, before, after, motion, offset, pad, original, expanded):
        fraction = span
        if before in pins and after in pins:
            fraction = max(1.07, .71 * scale + .07)
        elif before not in pins and after not in pins:
            fraction = min(span, .97 * original / expanded)
        extent = max(1, round(size * fraction))
        # Keep each cut beyond the viewport throughout the orbit, including
        # when manually shifting the subject or increasing parallax depth.
        gap = max(2, round(size * .009))
        drift = round(size * .021 * motion)
        # A pinned edge limits upward movement. Preserve manual lift within the safe range.
        inset = .034 if before == "left" else .020
        nudge = 0 if before == "left" else round(size * max(-.012, min(.012, offset + .035)))
        if before in pins and after in pins:
            start = (size - extent) // 2 + drift
        elif before in pins:
            start = -round(size * inset) + drift + nudge
        elif after in pins:
            start = size - extent + round(size * inset) + drift + nudge
        else:
            start = round((size - extent) / 2 + size * offset) + drift
        ratio = extent / original
        # For a pinned side the constraint points outwards, for a finished
        # side it points inwards. Two bounds can point the same way.
        if before in pins:
            start = min(start, -gap)
        else:
            start = max(start, gap + round(pad * ratio))
        if after in pins:
            start = max(start, size - extent + gap)
        else:
            start = min(start, size - gap - extent - round((expanded - original - pad) * ratio))
        return start - round(pad * ratio), round(expanded * ratio)

    x, width = axis(canvas_w, "left", "right", px, 0, left, w, image.width)
    y, height = axis(canvas_h, "top", "bottom", py, -.007 * lift, top, h, image.height)
    return x, y, width, height


def render_popout_frame(
    canvas_w: int,
    canvas_h: int,
    backdrop: Image.Image,
    bg_layer: Image.Image,
    fg_layers: list,
    style: dict,
    pop_scale: float,
    pop_lift_pct: float,
    shadow_depth: float,
    badge_text: str,
    caption_text: str,
    parallax_x: float = 0.0,
    parallax_y: float = 0.0,
    plans=None,
) -> Image.Image:
    out = backdrop.copy()

    # Frame occupies clean inset region so foreground has dramatic pop-out room on all sides
    margin_x = int(canvas_w * 0.145)
    margin_top = int(canvas_h * 0.135)
    margin_bottom = int(canvas_h * 0.165)
    fx0 = margin_x + int(parallax_x * 6)
    fy0 = margin_top + int(parallax_y * 5)
    fw = canvas_w - margin_x * 2
    fh = canvas_h - margin_top - margin_bottom
    border_w = max(8, int(min(canvas_w, canvas_h) * 0.011))

    # 1. Outer frame drop shadow
    fsh = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 0))
    fsh_draw = ImageDraw.Draw(fsh)
    fsh_draw.rectangle(
        (fx0 + 14, fy0 + 22, fx0 + fw + 14, fy0 + fh + 22),
        fill=style["frame_shadow"],
    )
    fsh = fsh.filter(ImageFilter.GaussianBlur(radius=22))
    out.alpha_composite(fsh)

    # 2. Clipped interior background with subtle counter-parallax shift
    bg_zoom = 1.12
    bg_w = max(fw + 8, int(fw * bg_zoom))
    bg_h = max(fh + 8, int(fh * bg_zoom))
    bg_resized = bg_layer.resize((bg_w, bg_h), Image.Resampling.LANCZOS)
    crop_cx = bg_w / 2 - parallax_x * fw * 0.035
    crop_cy = bg_h / 2 - parallax_y * fh * 0.03
    cx0 = int(max(0, min(bg_w - fw, crop_cx - fw / 2)))
    cy0 = int(max(0, min(bg_h - fh, crop_cy - fh / 2)))
    bg_clipped = bg_resized.crop((cx0, cy0, cx0 + fw, cy0 + fh))

    # Paste clipped background inside frame
    out.alpha_composite(bg_clipped, (fx0, fy0))

    # 3. Draw crisp gallery / comic border + inner accent hairline
    draw = ImageDraw.Draw(out)
    draw.rectangle((fx0, fy0, fx0 + fw, fy0 + fh), outline=style["frame_border"], width=border_w)
    inset = border_w + 5
    draw.rectangle(
        (fx0 + inset, fy0 + inset, fx0 + fw - inset, fy0 + fh - inset),
        outline=style["inner_accent"],
        width=max(2, border_w // 4),
    )

    # 4. Optional gallery caption strip underneath the frame
    if caption_text.strip():
        cap_h = max(34, int(canvas_h * 0.044))
        cap_y0 = fy0 + fh + max(10, int(canvas_h * 0.014))
        draw.rectangle((fx0, cap_y0, fx0 + fw, cap_y0 + cap_h), fill=style["caption_bg"])
        font = load_font(max(14, int(cap_h * 0.44)), caption_text)
        bbox = draw.textbbox((0, 0), caption_text.strip(), font=font)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        draw.text(
            (fx0 + (fw - tw) / 2, cap_y0 + (cap_h - th) / 2 - 2),
            caption_text.strip(),
            fill=style["caption_fg"],
            font=font,
        )

    # 5. Composite each RGBA foreground layer POPPING OUT past the frame border!
    for idx, fg in enumerate(fg_layers):
        depth_factor = 1.0 + idx * 0.25
        # Scale relative to frame size * pop_scale so subject breaks outside frame cleanly
        fg_w = max(8, int(fw * pop_scale * (1.0 + idx * 0.03)))
        fg_h = max(8, int(fh * pop_scale * (1.0 + idx * 0.03)))

        lift_px = int(fh * (pop_lift_pct / 100.0))
        px_shift = int(parallax_x * fw * 0.065 * depth_factor)
        py_shift = int(parallax_y * fh * 0.055 * depth_factor)

        paste_x = int(fx0 + (fw - fg_w) / 2 + px_shift)
        paste_y = int(fy0 + (fh - fg_h) / 2 - lift_px + py_shift)

        if plans and plans[idx]:
            fg = plans[idx][0]
            paste_x, paste_y, fg_w, fg_h = protected_placement(
                plans[idx], canvas_w, canvas_h, pop_scale, pop_lift_pct,
                parallax_x * depth_factor, parallax_y * depth_factor,
            )
        fg_scaled = fg.resize((fg_w, fg_h), Image.Resampling.LANCZOS)

        # Realistic cast drop-shadow onto frame + outer backdrop
        sh_off_x = int(shadow_depth * 0.65 - parallax_x * 12)
        sh_off_y = int(shadow_depth * 0.95 - parallax_y * 10)
        fg_shadow = make_drop_shadow(fg_scaled, style["fg_shadow"], blur_radius=max(6.0, shadow_depth * 0.65))

        sh_layer = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 0))
        sh_layer.alpha_composite(fg_shadow, (paste_x + sh_off_x, paste_y + sh_off_y))
        out.alpha_composite(sh_layer)

        fg_canvas = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 0))
        fg_canvas.alpha_composite(fg_scaled, (paste_x, paste_y))
        out.alpha_composite(fg_canvas)

    # 6. Optional dynamic angled pop-out SFX / title badge breaking upper-right corner!
    if badge_text.strip():
        txt = badge_text.strip()
        font_sz = max(26, int(min(canvas_w, canvas_h) * 0.052))
        font = load_font(font_sz, txt)
        tmp = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 0))
        td = ImageDraw.Draw(tmp)
        bb = td.textbbox((0, 0), txt, font=font)
        tw, th = bb[2] - bb[0], bb[3] - bb[1]
        pad_x, pad_y = int(font_sz * 0.45), int(font_sz * 0.28)
        bw, bh = tw + pad_x * 2 + 12, th + pad_y * 2 + 12

        pill = Image.new("RGBA", (bw, bh), (0, 0, 0, 0))
        pd = ImageDraw.Draw(pill)
        pd.rounded_rectangle(
            (4, 4, bw - 4, bh - 4),
            radius=12,
            fill=style["badge_bg"],
            outline=style["badge_stroke"],
            width=4,
        )
        pd.text((pad_x + 4, pad_y + 2), txt, fill=style["badge_fg"], font=font)
        pill_rot = pill.rotate(7, resample=Image.Resampling.BICUBIC, expand=True)

        bx = int(fx0 + fw - pill_rot.width * 0.72 + parallax_x * 26)
        by = int(fy0 - pill_rot.height * 0.35 + parallax_y * 18)
        bx = max(12, min(canvas_w - pill_rot.width - 12, bx))
        by = max(12, min(canvas_h - pill_rot.height - 12, by))

        bsh = make_drop_shadow(pill_rot, style["fg_shadow"], blur_radius=12)
        b_canvas = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 0))
        b_canvas.alpha_composite(bsh, (bx + 8, by + 12))
        b_canvas.alpha_composite(pill_rot, (bx, by))
        out.alpha_composite(b_canvas)

    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--context", required=True)
    args = parser.parse_args()

    with open(args.context, "r", encoding="utf-8") as f:
        ctx = json.load(f)

    inputs = ctx.get("inputs", {})
    project = ctx.get("project") or {}
    out_dir = ctx["outputDir"]
    os.makedirs(out_dir, exist_ok=True)

    layers = [
        l for l in (project.get("layers") or [])
        if l.get("visible", True) and l.get("path") and os.path.exists(l["path"])
    ]
    if len(layers) < 2:
        raise RuntimeError(
            "破框裸眼 3D 需要至少 2 个可见图层（背景层 + 透明前景层）。请在输入框选择本地图片自动拆层，或先在 Extract 模块拆解图片。"
        )

    bg_path = layers[0]["path"]
    fg_paths = [l["path"] for l in layers[1:]]

    bg_img = Image.open(bg_path).convert("RGBA")
    fg_imgs = [Image.open(p).convert("RGBA") for p in fg_paths]

    if inputs.get("foregroundPath"):
        low, high = fg_imgs[0].getchannel("A").getextrema()
        if low == 255 or high == 0:
            raise RuntimeError("前景需同时包含透明区域和可见内容，请检查 PNG 或对调两张图。")

    protect = inputs.get("protectEdges", True)
    plans = [prepare_layer(fg) if protect else None for fg in fg_imgs]
    protected_count = sum(plan is not None for plan in plans)

    # Output canvas maintains source aspect ratio with clean even dimensions (<= 1440px)
    src_w, src_h = bg_img.size
    max_side = 1280
    scale_fit = min(1.0, max_side / max(src_w, src_h))
    # Expand outer canvas slightly around the source aspect for rich pop-out gallery mat
    canvas_w = int(round(src_w * scale_fit * 1.18))
    canvas_h = int(round(src_h * scale_fit * 1.18))
    canvas_w = max(512, canvas_w - (canvas_w % 2))
    canvas_h = max(512, canvas_h - (canvas_h % 2))

    style_key = str(inputs.get("frameStyle") or "warm-comic")
    style = STYLES.get(style_key, STYLES["warm-comic"])
    pop_scale = max(1.02, min(1.5, float(inputs.get("popScale") or 1.2)))
    pop_lift = float(inputs.get("popLift") if inputs.get("popLift") is not None else 5)
    shadow_depth = max(4.0, min(60.0, float(inputs.get("shadowDepth") or 26)))
    badge_text = str(inputs.get("badgeText") or "")
    caption_text = str(inputs.get("captionText") or "")
    render_video = bool(inputs.get("renderVideo", True))
    duration_sec = max(2, min(8, int(inputs.get("durationSec") or 4)))

    backdrop = build_backdrop(canvas_w, canvas_h, style)

    # Render hero still PNG
    hero = render_popout_frame(
        canvas_w, canvas_h, backdrop, bg_img, fg_imgs, style,
        pop_scale, pop_lift, shadow_depth, badge_text, caption_text,
        parallax_x=0.18, parallax_y=-0.12, plans=plans,
    )
    poster_path = os.path.join(out_dir, "naked_eye_3d_poster.png")
    hero.convert("RGB").save(poster_path, "PNG")

    outputs = [{"kind": "image", "label": "破框裸眼 3D 海报 PNG", "path": poster_path}]
    video_path = None

    if render_video:
        fps = 30
        total_frames = duration_sec * fps
        # Preserve the native aspect ratio even for unusually tall or wide art.
        long_edge = 1440 if inputs.get("highQuality", True) else 960
        v_scale = long_edge / max(canvas_w, canvas_h)
        video_factor = long_edge / max(src_w, src_h)
        vw = max(2, 2 * round(src_w * video_factor / 2))
        vh = max(2, 2 * round(src_h * video_factor / 2))
        v_backdrop = build_backdrop(vw, vh, style)

        video_warning = ""
        candidate_video_path = os.path.join(out_dir, "naked_eye_3d_motion.mp4")
        ffmpeg_bin = os.environ.get("CRAFT_FLOW_FFMPEG") or shutil.which("ffmpeg") or "ffmpeg"
        try:
            # Stream lossless frames directly. No intermediate JPEG colour shift or frame directory.
            with tempfile.TemporaryFile() as log, subprocess.Popen(
                [ffmpeg_bin, "-hide_banner", "-loglevel", "error", "-y",
                 "-f", "rawvideo", "-pixel_format", "rgb24", "-video_size", f"{vw}x{vh}",
                 "-framerate", str(fps), "-i", "-", "-an", "-c:v", "libx264",
                 "-vf", "scale=out_color_matrix=bt709,format=yuv420p",
                 "-colorspace", "bt709", "-color_trc", "bt709", "-color_primaries", "bt709",
                 "-movflags", "+faststart", "-crf", "16", candidate_video_path],
                stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=log,
            ) as encoder:
                try:
                    for i in range(total_frames):
                        t = i / total_frames
                        # Close the orbit after the final frame without duplicating frame zero.
                        px = math.sin(t * 2.0 * math.pi)
                        py = math.sin(t * 4.0 * math.pi) * 0.45
                        frame = render_popout_frame(
                            vw, vh, v_backdrop, bg_img, fg_imgs, style,
                            pop_scale, pop_lift, shadow_depth * v_scale, badge_text, caption_text,
                            parallax_x=px, parallax_y=py, plans=plans,
                        )
                        encoder.stdin.write(frame.convert("RGB").tobytes())
                    encoder.stdin.close()
                    if encoder.wait(timeout=120):
                        log.seek(0)
                        raise RuntimeError(log.read().decode("utf-8", "replace")[-240:] or "FFmpeg failed")
                finally:
                    if encoder.poll() is None:
                        encoder.kill()
            video_path = candidate_video_path
            outputs.append({"kind": "video", "label": f"裸眼 3D 视差摆动 MP4 ({duration_sec}s)", "path": video_path})
        except Exception as vid_err:
            # Preserve the rendered 3D poster PNG even when FFmpeg is unavailable or fails!
            video_path = None
            err_msg = getattr(vid_err, "stderr", None)
            if isinstance(err_msg, (bytes, bytearray)):
                err_msg = err_msg.decode("utf-8", errors="ignore").strip()[-240:]
            video_warning = str(err_msg or vid_err)[:240]
    else:
        video_warning = ""

    result = {
        "summary": (
            f"破框裸眼 3D 渲染完成（{canvas_w}×{canvas_h}，前景层数 {len(fg_imgs)}，风格={style_key}，溢出倍率={pop_scale:.2f}x"
            + (f"，已优化触边前景 {protected_count} 层" if protected_count else "")
            + (f"，含 {duration_sec}s {vw}×{vh} 30fps 动态 MP4" if video_path else "")
            + (f"；⚠️ 动态 MP4 生成失败，已保留 3D 海报：{video_warning}" if video_warning else "")
            + "）"
        ),
        "previewImagePath": poster_path,
        "videoPath": video_path,
        "warning": video_warning or None,
        "outputs": outputs,
        "nextModule": "timeline" if video_path else "extract",
    }

    with open(ctx["resultPath"], "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    main()
