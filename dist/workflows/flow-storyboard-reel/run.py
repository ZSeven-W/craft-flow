#!/usr/bin/env python3
"""
Craft Flow Official Zero-API-Key Flow Pack (Level 2): Flow Storyboard Reel
Stitches multiple Google Flow video clips & still images into a polished MP4 reel with
Obsidian Atelier title/end slates, Pillow-rendered lower-third editorial captions (zero
FFmpeg drawtext dependency, CJK with a matching local font), smooth crossfade or
dip-to-black transitions, BGM ducking & -14 LUFS loudness mastering, keyframe contact
sheet, and ready-to-paste chapter timestamps.
"""

import argparse
import json
import math
import os
import shutil
import subprocess
import tempfile

try:
    from PIL import Image, ImageDraw, ImageFont, ImageOps
    from PIL.Image import Resampling
except ImportError:
    raise SystemExit("此工作流需要 Pillow >= 9.1。请为 Craft Flow 使用的 Python 3 安装或升级 Pillow，再重试。")


VIDEO_EXTS = {".mp4", ".mov", ".m4v", ".webm", ".mkv"}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".ogg", ".flac", ".aac"}

ASPECT_SIZES = {
    "16:9": (1280, 720),
    "9:16": (1080, 1920),
    "1:1": (1080, 1080),
}

FPS = 30
MAX_CLIPS = 12


def find_bin(env_key: str, name: str) -> str:
    env_val = clean_path(os.environ.get(env_key, ""))
    if env_val and os.path.isfile(env_val) and os.access(env_val, os.X_OK):
        return env_val
    found = shutil.which(name)
    if found:
        return found
    for d in ("/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", os.path.expanduser("~/.local/bin"), "/usr/bin"):
        cand = os.path.join(d, name)
        if os.path.isfile(cand) and os.access(cand, os.X_OK):
            return cand
    raise RuntimeError(
        f"未检测到 {name}。请安装包含 ffmpeg 和 ffprobe 的 FFmpeg，将程序目录添加到 PATH，"
        f"或设置 {env_key} 指向 {name} 可执行文件后重试。"
    )


def load_font(size: int, bold: bool = True, text: str = ""):
    # Each pack is also usable on its own, without the installed plugin's resources.
    win_fonts = os.path.join(os.environ.get("SystemRoot") or os.environ.get("WINDIR") or "C:/Windows", "Fonts")
    weights = ("Bold", "Regular") if bold else ("Regular", "Bold")
    candidates = [
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        os.path.join(win_fonts, "msyhbd.ttc" if bold else "msyh.ttc"),
        os.path.join(win_fonts, "msyh.ttc"),
        os.path.join(win_fonts, "simsun.ttc"),
    ]
    for directory in ("/usr/share/fonts/opentype/noto", "/usr/share/fonts/noto-cjk",
                      "/usr/share/fonts/truetype/noto", "/usr/share/fonts/noto",
                      os.path.expanduser("~/.local/share/fonts"), win_fonts):
        candidates.extend(os.path.join(directory, f"NotoSansCJK-{weight}.ttc") for weight in weights)
    candidates.extend([
        "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf" if bold else "/System/Library/Fonts/Helvetica.ttc",
        os.path.join(win_fonts, "segoeuib.ttf" if bold else "segoeui.ttf"),
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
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


def clean_path(raw: str) -> str:
    if not raw or not isinstance(raw, str):
        return ""
    s = raw.strip()
    if (len(s) >= 2) and ((s[0] == s[-1] == '"') or (s[0] == s[-1] == "'")):
        s = s[1:-1].strip()
    if not s:
        return ""
    return os.path.abspath(os.path.expanduser(s))


def run_cmd(cmd: list, timeout: int = 180):
    try:
        proc = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              encoding="utf-8", errors="replace", timeout=timeout)
    except subprocess.TimeoutExpired:
        raise RuntimeError(f"{os.path.basename(cmd[0])} 处理超时（{timeout} 秒）。请缩短素材后重试。")
    if proc.returncode != 0:
        tail = (proc.stderr or proc.stdout or "").strip()[-900:]
        raise RuntimeError(f"FFmpeg 命令失败 ({os.path.basename(cmd[0])}): {tail}")
    return proc.stdout


def probe_media(ffprobe: str, path: str) -> dict:
    out = run_cmd(
        [
            ffprobe,
            "-v",
            "error",
            "-show_entries",
            "format=duration:stream=codec_type,width,height",
            "-of",
            "json",
            path,
        ],
        timeout=20,
    )
    info = json.loads(out or "{}")
    streams = info.get("streams") or []
    fmt = info.get("format") or {}
    has_video = any(s.get("codec_type") == "video" for s in streams)
    has_audio = any(s.get("codec_type") == "audio" for s in streams)
    dur = float(fmt.get("duration") or 0.0)
    return {"has_video": has_video, "has_audio": has_audio, "duration": max(0.0, dur)}


def resolve_clips(ctx: dict) -> list:
    inputs = ctx.get("inputs") or {}
    raw = inputs.get("clipPaths")
    if raw is not None and not isinstance(raw, str):
        raise RuntimeError("请填写本地分镜素材路径，每行一个。")
    raw_lines = (raw or "").splitlines()
    clips = []

    def push(path_str: str, row: int = 0):
        p = clean_path(path_str)
        if not p or not os.path.isfile(p):
            if row:
                raise RuntimeError(f"第 {row} 行分镜素材不存在：{path_str.strip()}。请检查路径，或留空使用当前工程。")
            return
        ext = os.path.splitext(p)[1].lower()
        if ext in VIDEO_EXTS:
            kind = "video"
        elif ext in IMAGE_EXTS:
            kind = "image"
        else:
            if row:
                raise RuntimeError(f"第 {row} 行分镜格式不支持：{os.path.basename(p)}。请使用视频或图片。")
            return
        clips.append({"path": p, "kind": kind, "name": os.path.basename(p)})

    # Repeated lines are intentional shots, each with its own caption.
    for row, line in enumerate(raw_lines, start=1):
        if line.strip():
            push(line, row)

    if not clips:
        proj = ctx.get("project") or {}
        rendered = {clean_path((proj.get("timeline") or {}).get("renderedPath"))}
        rendered.update(clean_path(c.get("path")) for c in proj.get("videoClips") or []
                        if c.get("isFinalRender") or c.get("provider") == "flow:flow-storyboard-reel")
        for c in (proj.get("timeline") or {}).get("clips") or []:
            p = clean_path(c.get("path") or "")
            if p and p not in rendered:
                push(p)
        if not clips:
            for c in proj.get("videoClips") or []:
                if clean_path(c.get("path")) not in rendered:
                    push(c.get("path") or "")
        if not clips:
            for l in proj.get("layers") or []:
                if l.get("visible", True) and l.get("path"):
                    push(l.get("path"))
            if not clips and proj.get("sourceImagePath"):
                push(proj.get("sourceImagePath"))

    if not clips:
        raise RuntimeError(
            "未找到可用的分镜视频或图片素材。请在输入框粘贴 1–12 个本地 .mp4 / .png / .jpg 路径（每行一个），或先将 Google Flow 视频导入当前工程。"
        )
    if len(clips) > MAX_CLIPS:
        raise RuntimeError(f"共 {len(clips)} 段分镜，一次最多处理 {MAX_CLIPS} 段。请在输入框指定所需素材，每行一个路径。")
    return clips


def resolve_bgm(ctx: dict) -> str:
    inputs = ctx.get("inputs") or {}
    raw = inputs.get("bgmPath")
    if raw is not None and not isinstance(raw, str):
        raise RuntimeError("请填写本地背景音乐路径。")
    explicit = clean_path(raw)
    if raw and raw.strip():
        if not os.path.isfile(explicit):
            raise RuntimeError(f"指定的背景音乐文件不存在：{explicit}")
        ext = os.path.splitext(explicit)[1].lower()
        if ext not in AUDIO_EXTS:
            raise RuntimeError(f"不支持的背景音乐格式：{ext}（支持 mp3/wav/m4a/ogg/flac）")
        return explicit
    proj = ctx.get("project") or {}
    tracks = proj.get("audioTracks") or []
    for tr in reversed(tracks):
        p = clean_path(tr.get("path") or "")
        if p and os.path.isfile(p) and os.path.splitext(p)[1].lower() in AUDIO_EXTS:
            return p
    return ""


def wrap_text(draw: ImageDraw.ImageDraw, text: str, font, max_width: int, max_lines: int = 2) -> list:
    text = text.strip()
    if not text:
        return []

    def fits(line):
        box = draw.textbbox((0, 0), line, font=font)
        return box[2] - box[0] <= max_width

    lines = []
    cur = ""
    for ch in text:
        if ch != "\n" and (not cur or fits(cur + ch)):
            cur += ch
            continue
        if cur.strip():
            lines.append(cur.rstrip())
        cur = ch.lstrip()
        if len(lines) == max_lines:
            # Use both lines before truncating. Older Pillow bitmap fonts only support Latin-1.
            ellipsis = "…" if isinstance(font, ImageFont.FreeTypeFont) else "..."
            last = lines[-1]
            while last and not fits(last + ellipsis):
                last = last[:-1]
            lines[-1] = last.rstrip() + ellipsis
            return lines
    if cur.strip():
        lines.append(cur.rstrip())
    return lines


def render_slate_png(w: int, h: int, title: str, subtitle: str, out_path: str, is_end: bool = False):
    """Obsidian Atelier editorial title/end card (ZERO green UI accents)."""
    im = Image.new("RGB", (w, h), (11, 12, 16))
    draw = ImageDraw.Draw(im)

    # Subtle architectural inner hairline frame
    pad = max(24, int(min(w, h) * 0.042))
    draw.rectangle((pad, pad, w - pad, h - pad), outline=(36, 39, 49), width=1)

    short_side = min(w, h)
    title_sz = max(32, int(short_side * (0.062 if not is_end else 0.048)))
    sub_sz = max(18, int(short_side * 0.028))
    f_title = load_font(title_sz, bold=True, text=title)
    f_sub = load_font(sub_sz, bold=False, text=subtitle)

    max_tw = int(w * 0.78)
    t_lines = wrap_text(draw, title, f_title, max_tw, max_lines=2)
    s_lines = wrap_text(draw, subtitle, f_sub, max_tw, max_lines=2) if subtitle else []

    line_h = int(title_sz * 1.28)
    sub_lh = int(sub_sz * 1.42)
    rule_w = max(56, int(short_side * 0.095))
    rule_h = max(4, int(short_side * 0.007))

    block_h = rule_h + 26 + len(t_lines) * line_h + (20 + len(s_lines) * sub_lh if s_lines else 0)
    y = (h - block_h) // 2

    # Warm vermilion horizontal rule centered above title
    rx0 = (w - rule_w) // 2
    draw.rounded_rectangle((rx0, y, rx0 + rule_w, y + rule_h), radius=rule_h // 2, fill=(232, 84, 50))
    y += rule_h + 26

    for line in t_lines:
        bb = draw.textbbox((0, 0), line, font=f_title)
        tw = bb[2] - bb[0]
        draw.text(((w - tw) // 2 - bb[0], y), line, font=f_title, fill=(245, 242, 235))
        y += line_h

    if s_lines:
        y += 18
        for line in s_lines:
            bb = draw.textbbox((0, 0), line, font=f_sub)
            tw = bb[2] - bb[0]
            draw.text(((w - tw) // 2 - bb[0], y), line, font=f_sub, fill=(176, 171, 163))
            y += sub_lh

    # Subtle bottom-right amber/ivory tag
    f_tag = load_font(max(13, int(short_side * 0.018)), bold=False)
    tag = "CRAFT FLOW · LOCAL STORYBOARD REEL"
    tb = draw.textbbox((0, 0), tag, font=f_tag)
    draw.text((w - pad - 20 - (tb[2] - tb[0]), h - pad - 28), tag, font=f_tag, fill=(108, 105, 100))
    im.save(out_path, format="PNG")


def render_caption_overlay_png(w: int, h: int, index_num: int, text: str, out_path: str):
    """Transparent full-frame RGBA lower-third editorial caption card (Obsidian + Vermilion rule)."""
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im)

    short_side = min(w, h)
    font_sz = max(20, int(short_side * 0.033))
    badge_sz = max(14, int(short_side * 0.021))
    f_cap = load_font(font_sz, bold=True, text=text)
    f_idx = load_font(badge_sz, bold=True)

    margin_x = max(36, int(w * 0.045))
    margin_b = max(44, int(h * 0.065))
    max_text_w = int(w - margin_x * 2 - 96)
    lines = wrap_text(draw, text, f_cap, max_text_w, max_lines=2)
    if not lines:
        im.save(out_path, format="PNG")
        return

    line_h = int(font_sz * 1.32)
    max_lw = 0
    for ln in lines:
        bb = draw.textbbox((0, 0), ln, font=f_cap)
        max_lw = max(max_lw, bb[2] - bb[0])

    idx_txt = f"{index_num:02d}"
    ib = draw.textbbox((0, 0), idx_txt, font=f_idx)
    idx_w = (ib[2] - ib[0]) + 18

    pad_x = 20
    pad_y = 14
    bar_w = 5
    card_w = min(w - margin_x * 2, bar_w + 14 + idx_w + 14 + max_lw + pad_x)
    card_h = max(48, pad_y * 2 + len(lines) * line_h)

    x0 = margin_x
    y0 = h - margin_b - card_h

    # Translucent obsidian glass card + subtle ivory border + warm vermilion accent bar
    draw.rounded_rectangle(
        (x0, y0, x0 + card_w, y0 + card_h),
        radius=10,
        fill=(11, 12, 16, 214),
        outline=(245, 242, 235, 38),
        width=1,
    )
    draw.rounded_rectangle(
        (x0 + 8, y0 + 10, x0 + 8 + bar_w, y0 + card_h - 10),
        radius=2,
        fill=(232, 84, 50, 255),
    )

    # Shot number pill
    bx0 = x0 + 22
    by0 = y0 + (card_h - (badge_sz + 10)) // 2
    bh = badge_sz + 10
    draw.rounded_rectangle(
        (bx0, by0, bx0 + idx_w, by0 + bh),
        radius=5,
        fill=(227, 160, 72, 42),
        outline=(227, 160, 72, 150),
        width=1,
    )
    draw.text(
        (bx0 + (idx_w - (ib[2] - ib[0])) // 2 - ib[0], by0 + (bh - (ib[3] - ib[1])) // 2 - ib[1]),
        idx_txt,
        font=f_idx,
        fill=(227, 160, 72, 255),
    )

    tx = bx0 + idx_w + 14
    first_bb = draw.textbbox((0, 0), lines[0], font=f_cap)
    last_bb = draw.textbbox((0, 0), lines[-1], font=f_cap)
    text_block_h = (len(lines) - 1) * line_h + (last_bb[3] - first_bb[1])
    ty = y0 + (card_h - text_block_h) // 2 - first_bb[1]
    for ln in lines:
        draw.text((tx, ty), ln, font=f_cap, fill=(245, 242, 235, 255))
        ty += line_h

    im.save(out_path, format="PNG")


def encode_slate_segment(ffmpeg: str, slate_png: str, dur: float, out_mp4: str):
    fade_d = min(0.35, dur * 0.25)
    vf = f"fade=t=in:st=0:d={fade_d:.2f},fade=t=out:st={max(0.0, dur - fade_d):.2f}:d={fade_d:.2f},format=yuv420p"
    run_cmd(
        [
            ffmpeg,
            "-y",
            "-v",
            "error",
            "-loop",
            "1",
            "-t",
            f"{dur:.3f}",
            "-i",
            slate_png,
            "-f",
            "lavfi",
            "-t",
            f"{dur:.3f}",
            "-i",
            "anullsrc=channel_layout=stereo:sample_rate=48000",
            "-vf",
            vf,
            "-r",
            str(FPS),
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "18",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-shortest",
            out_mp4,
        ]
    )


def prepare_still_frame(src_path: str, target_w: int, target_h: int, out_path: str):
    """Cover-crop still image at 1.12x resolution for crisp Ken Burns motion without upscaling blur."""
    os_w = int(round(target_w * 1.12))
    os_h = int(round(target_h * 1.12))
    with Image.open(src_path) as raw:
        im = ImageOps.exif_transpose(raw).convert("RGB")
    fitted = ImageOps.fit(im, (os_w, os_h), method=Resampling.LANCZOS)
    fitted.save(out_path, format="PNG")


def encode_still_segment(
    ffmpeg: str,
    src_path: str,
    w: int,
    h: int,
    dur: float,
    caption_png: str,
    tmp_dir: str,
    idx: int,
    out_mp4: str,
):
    prep_png = os.path.join(tmp_dir, f"still_prep_{idx}.png")
    prepare_still_frame(src_path, w, h, prep_png)
    frames = max(15, int(round(dur * FPS)))
    zoom_step = 0.08 / float(frames)
    base_vf = (
        f"zoompan=z='min(1.0+{zoom_step:.6f}*on,1.08)':d={frames}:"
        f"x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s={w}x{h}:fps={FPS},setsar=1,format=yuv420p"
    )
    if caption_png:
        fc = (
            f"[0:v]{base_vf}[v0];"
            f"[v0][2:v]overlay=0:0:enable='between(t,0.18,{max(0.25, dur - 0.18):.3f})':format=auto,format=yuv420p[vout]"
        )
        cmd = [
            ffmpeg,
            "-y",
            "-v",
            "error",
            "-i",
            prep_png,
            "-f",
            "lavfi",
            "-t",
            f"{dur:.3f}",
            "-i",
            "anullsrc=channel_layout=stereo:sample_rate=48000",
            "-loop",
            "1",
            "-t",
            f"{dur:.3f}",
            "-i",
            caption_png,
            "-filter_complex",
            fc,
            "-map",
            "[vout]",
            "-map",
            "1:a",
            "-t",
            f"{dur:.3f}",
            "-r",
            str(FPS),
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "18",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-ar",
            "48000",
            "-ac",
            "2",
            out_mp4,
        ]
    else:
        cmd = [
            ffmpeg,
            "-y",
            "-v",
            "error",
            "-i",
            prep_png,
            "-f",
            "lavfi",
            "-t",
            f"{dur:.3f}",
            "-i",
            "anullsrc=channel_layout=stereo:sample_rate=48000",
            "-vf",
            base_vf,
            "-map",
            "0:v",
            "-map",
            "1:a",
            "-t",
            f"{dur:.3f}",
            "-r",
            str(FPS),
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "18",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-ar",
            "48000",
            "-ac",
            "2",
            out_mp4,
        ]
    run_cmd(cmd)
    return dur, False


def encode_video_segment(
    ffmpeg: str,
    ffprobe: str,
    src_path: str,
    w: int,
    h: int,
    keep_audio: bool,
    caption_png: str,
    out_mp4: str,
):
    meta = probe_media(ffprobe, src_path)
    if not meta["has_video"]:
        raise RuntimeError(f"视频文件不含有效画面轨：{os.path.basename(src_path)}")
    dur = max(0.5, meta["duration"])
    use_real_audio = bool(keep_audio and meta["has_audio"])

    scale_vf = (
        f"scale={w}:{h}:force_original_aspect_ratio=increase:flags=lanczos,"
        f"crop={w}:{h},setsar=1,fps={FPS},format=yuv420p"
    )
    cmd = [ffmpeg, "-y", "-v", "error", "-i", src_path]
    next_in = 1
    audio_map = "0:a:0"
    if not use_real_audio:
        cmd.extend(["-f", "lavfi", "-t", f"{dur:.3f}", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000"])
        audio_map = f"{next_in}:a"
        next_in += 1

    if caption_png:
        cmd.extend(["-loop", "1", "-t", f"{dur:.3f}", "-i", caption_png])
        cap_idx = next_in
        fc = (
            f"[0:v]{scale_vf}[v0];"
            f"[v0][{cap_idx}:v]overlay=0:0:enable='between(t,0.18,{max(0.25, dur - 0.18):.3f})':format=auto,format=yuv420p[vout]"
        )
        cmd.extend(["-filter_complex", fc, "-map", "[vout]", "-map", audio_map])
    else:
        cmd.extend(["-vf", scale_vf, "-map", "0:v:0", "-map", audio_map])

    # Some phone exports carry a shorter sound track. Do not trim their last frames.
    if use_real_audio:
        cmd.extend(["-af", "apad"])

    cmd.extend(
        [
            "-r",
            str(FPS),
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "18",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-shortest",
            out_mp4,
        ]
    )
    run_cmd(cmd)
    out_meta = probe_media(ffprobe, out_mp4)
    return max(0.5, out_meta["duration"] or dur), use_real_audio


def stitch_segments(
    ffmpeg: str,
    segments: list,
    transition: str,
    trans_sec: float,
    out_mp4: str,
) -> tuple:
    """Stitch normalized segments with xfade/acrossfade or concat and return (total_dur, chapter_starts)."""
    if len(segments) == 1:
        shutil.copyfile(segments[0]["path"], out_mp4)
        return segments[0]["duration"], [0.0]

    min_dur = min(s["duration"] for s in segments)
    eff_trans = 0.0 if transition == "cut" else max(0.15, min(trans_sec, min_dur * 0.35))

    starts = [0.0]
    acc = segments[0]["duration"]
    for s in segments[1:]:
        starts.append(max(0.0, acc - eff_trans))
        acc = acc + s["duration"] - eff_trans
    total_dur = max(0.5, acc)

    cmd = [ffmpeg, "-y", "-v", "error", "-filter_complex_threads", "1"]
    for s in segments:
        cmd.extend(["-i", s["path"]])

    if eff_trans <= 0.0:
        ins = "".join(f"[{i}:v][{i}:a]" for i in range(len(segments)))
        fc = f"{ins}concat=n={len(segments)}:v=1:a=1[vout][aout]"
    else:
        xf_name = "fadeblack" if transition == "dip-black" else "fade"
        filters = []
        v_cur = "[0:v]"
        a_cur = "[0:a]"
        running = segments[0]["duration"]
        for i in range(1, len(segments)):
            off = max(0.0, running - eff_trans)
            v_next = "[vout]" if i == len(segments) - 1 else f"[vx{i}]"
            a_next = "[aout]" if i == len(segments) - 1 else f"[ax{i}]"
            filters.append(f"{v_cur}[{i}:v]xfade=transition={xf_name}:duration={eff_trans:.3f}:offset={off:.3f}{v_next}")
            filters.append(f"{a_cur}[{i}:a]acrossfade=d={eff_trans:.3f}:c1=tri:c2=tri{a_next}")
            v_cur = v_next
            a_cur = a_next
            running = running + segments[i]["duration"] - eff_trans
        fc = ";".join(filters)

    cmd.extend(
        [
            "-filter_complex",
            fc,
            "-map",
            "[vout]",
            "-map",
            "[aout]",
            "-r",
            str(FPS),
            "-c:v",
            "libx264",
            "-preset",
            "medium",
            "-crf",
            "19",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-ar",
            "48000",
            "-ac",
            "2",
            out_mp4,
        ]
    )
    run_cmd(cmd, timeout=240)
    return total_dur, starts


def master_audio_and_finalize(
    ffmpeg: str,
    stitched_mp4: str,
    total_dur: float,
    bgm_path: str,
    bgm_volume: float,
    has_real_clip_audio: bool,
    final_mp4: str,
):
    fade_in = min(0.6, total_dur * 0.15)
    fade_out = min(1.2, total_dur * 0.22)
    fade_out_st = max(0.0, total_dur - fade_out)

    if bgm_path:
        if has_real_clip_audio:
            # Preserve clip dialogue/SFX while softly tucking BGM underneath, then broadcast loudnorm
            fc = (
                f"[1:a]atrim=0:{total_dur:.3f},asetpts=PTS-STARTPTS,"
                f"afade=t=in:st=0:d={fade_in:.2f},afade=t=out:st={fade_out_st:.2f}:d={fade_out:.2f},"
                f"volume={bgm_volume:.3f}[bgm];"
                f"[0:a][bgm]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,"
                f"loudnorm=I=-14:TP=-1.5:LRA=11[aout]"
            )
        else:
            fc = (
                f"[1:a]atrim=0:{total_dur:.3f},asetpts=PTS-STARTPTS,"
                f"afade=t=in:st=0:d={fade_in:.2f},afade=t=out:st={fade_out_st:.2f}:d={fade_out:.2f},"
                f"volume={max(0.25, bgm_volume):.3f},loudnorm=I=-14:TP=-1.5:LRA=11[aout]"
            )
        run_cmd(
            [
                ffmpeg,
                "-y",
                "-v",
                "error",
                "-i",
                stitched_mp4,
                "-stream_loop",
                "-1",
                "-i",
                bgm_path,
                "-filter_complex",
                fc,
                "-map",
                "0:v",
                "-map",
                "[aout]",
                "-c:v",
                "copy",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-ar",
                "48000",
                "-ac",
                "2",
                "-movflags",
                "+faststart",
                "-shortest",
                final_mp4,
            ]
        )
    elif has_real_clip_audio:
        run_cmd(
            [
                ffmpeg,
                "-y",
                "-v",
                "error",
                "-i",
                stitched_mp4,
                "-map",
                "0:v",
                "-map",
                "0:a",
                "-c:v",
                "copy",
                "-af",
                "loudnorm=I=-14:TP=-1.5:LRA=11",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-ar",
                "48000",
                "-ac",
                "2",
                "-movflags",
                "+faststart",
                final_mp4,
            ]
        )
    else:
        run_cmd(
            [
                ffmpeg,
                "-y",
                "-v",
                "error",
                "-i",
                stitched_mp4,
                "-c",
                "copy",
                "-movflags",
                "+faststart",
                final_mp4,
            ]
        )


def format_ts(sec: float) -> str:
    s = max(0, int(round(sec)))
    return f"{s // 60}:{s % 60:02d}"


def render_contact_sheet(
    ffmpeg: str,
    final_mp4: str,
    total_dur: float,
    aspect: str,
    clip_count: int,
    title: str,
    has_bgm: bool,
    tmp_dir: str,
    out_jpg: str,
):
    """Extract 6 evenly spaced frames from final_mp4 and build an Obsidian Atelier contact sheet."""
    count = 6
    cols = 3
    rows = 2
    thumbs = []
    for i in range(count):
        ts = total_dur * ((i + 0.5) / float(count))
        ts = max(0.08, min(max(0.1, total_dur - 0.12), ts))
        frame_p = os.path.join(tmp_dir, f"kf_{i:02d}.jpg")
        run_cmd(
            [
                ffmpeg,
                "-y",
                "-v",
                "error",
                "-ss",
                f"{ts:.3f}",
                "-i",
                final_mp4,
                "-frames:v",
                "1",
                "-q:v",
                "2",
                frame_p,
            ],
            timeout=20,
        )
        if os.path.isfile(frame_p):
            thumbs.append((ts, Image.open(frame_p).convert("RGB")))

    if not thumbs:
        raise RuntimeError("无法从成片提取预览帧，请检查视频素材及 FFmpeg 的 JPEG 支持。")

    tw = 420
    src_w, src_h = thumbs[0][1].size
    th = max(180, min(420, int(round(tw * (src_h / float(max(1, src_w)))))))
    gap = 16
    margin = 30
    header_h = 92
    footer_h = 38
    sheet_w = margin * 2 + cols * tw + (cols - 1) * gap
    sheet_h = header_h + rows * (th + 28) + (rows - 1) * gap + margin + footer_h

    sheet = Image.new("RGB", (sheet_w, sheet_h), (11, 12, 16))
    draw = ImageDraw.Draw(sheet)
    draw.rectangle((0, 0, sheet_w, 4), fill=(232, 84, 50))

    f_title = load_font(24, bold=True)
    f_sub = load_font(13, bold=False)
    f_lbl = load_font(12, bold=True)

    heading = title.strip() or "Flow Storyboard Reel · Contact Sheet"
    draw.text((margin, 20), heading, font=f_title, fill=(245, 242, 235))
    sub = (
        f"{aspect}  ·  {total_dur:.1f}s @ {FPS}fps  ·  {clip_count} Clips  ·  "
        f"{'BGM + -14 LUFS' if has_bgm else 'Local Render'}  ·  Zero API Key"
    )
    draw.text((margin, 54), sub, font=f_sub, fill=(168, 164, 156))
    draw.line((margin, header_h - 10, sheet_w - margin, header_h - 10), fill=(36, 39, 48), width=1)

    for idx, (ts, frame) in enumerate(thumbs):
        r = idx // cols
        c = idx % cols
        x = margin + c * (tw + gap)
        y = header_h + r * (th + 28 + gap)
        fitted = ImageOps.fit(frame, (tw, th), method=Resampling.LANCZOS)
        sheet.paste(fitted, (x, y))
        draw.rectangle((x, y, x + tw - 1, y + th - 1), outline=(52, 56, 68), width=1)
        # Timestamp badge
        draw.text((x + 2, y + th + 6), f"FRAME {idx + 1:02d}  ·  {format_ts(ts)} ({ts:.1f}s)", font=f_lbl, fill=(214, 210, 202))

    draw.text(
        (margin, sheet_h - 26),
        "Craft Flow · Zero-API-Key Storyboard Reel Pipeline",
        font=f_sub,
        fill=(112, 110, 106),
    )
    sheet.save(out_jpg, format="JPEG", quality=92, optimize=True)


def input_number(inputs: dict, name: str, fallback: float) -> float:
    value = inputs.get(name)
    return fallback if value is None or not str(value).strip() else float(value)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--context", required=True)
    args = parser.parse_args()

    with open(args.context, "r", encoding="utf-8") as f:
        ctx = json.load(f)

    ffmpeg = find_bin("CRAFT_FLOW_FFMPEG", "ffmpeg")
    ffprobe = find_bin("CRAFT_FLOW_FFPROBE", "ffprobe")

    inputs = ctx.get("inputs") or {}
    out_dir = ctx["outputDir"]
    os.makedirs(out_dir, exist_ok=True)

    aspect = str(inputs.get("aspect") or "16:9").strip()
    if aspect not in ASPECT_SIZES:
        aspect = "16:9"
    w, h = ASPECT_SIZES[aspect]

    transition = str(inputs.get("transition") or "crossfade").strip().lower()
    if transition not in ("crossfade", "dip-black", "cut"):
        transition = "crossfade"
    trans_sec = max(0.2, min(0.8, input_number(inputs, "transitionSec", 0.35)))
    still_dur = max(2.0, min(6.0, input_number(inputs, "stillDurationSec", 3.5)))
    opening_title = str(inputs.get("openingTitle") or "").strip()
    opening_sub = str(inputs.get("openingSubtitle") or "").strip()
    end_card = str(inputs.get("endCardText") or "").strip()
    keep_audio = str(inputs.get("keepClipAudio", True)).strip().lower() in ("true", "1", "yes", "on")
    bgm_vol = max(0.1, min(1.0, input_number(inputs, "bgmVolume", 0.35)))

    captions = [ln.strip() for ln in str(inputs.get("captionsText") or "").splitlines()]
    clips = resolve_clips(ctx)
    bgm_path = resolve_bgm(ctx)

    segments = []
    has_real_clip_audio = False

    with tempfile.TemporaryDirectory(prefix="cf-reel-") as tmp_dir:
        if opening_title:
            slate_png = os.path.join(tmp_dir, "opening_slate.png")
            slate_mp4 = os.path.join(tmp_dir, "seg_opening.mp4")
            render_slate_png(w, h, opening_title, opening_sub, slate_png, is_end=False)
            encode_slate_segment(ffmpeg, slate_png, 1.8, slate_mp4)
            segments.append({"path": slate_mp4, "duration": 1.8, "label": f"Intro · {opening_title}"})

        for idx, clip in enumerate(clips, start=1):
            cap_text = captions[idx - 1] if (idx - 1) < len(captions) else ""
            cap_png = ""
            if cap_text:
                cap_png = os.path.join(tmp_dir, f"cap_{idx:02d}.png")
                render_caption_overlay_png(w, h, idx, cap_text, cap_png)

            seg_mp4 = os.path.join(tmp_dir, f"seg_{idx:02d}.mp4")
            if clip["kind"] == "image":
                dur, seg_audio = encode_still_segment(ffmpeg, clip["path"], w, h, still_dur, cap_png, tmp_dir, idx, seg_mp4)
            else:
                dur, seg_audio = encode_video_segment(ffmpeg, ffprobe, clip["path"], w, h, keep_audio, cap_png, seg_mp4)

            if seg_audio:
                has_real_clip_audio = True
            seg_label = cap_text if cap_text else os.path.splitext(clip["name"])[0]
            segments.append({"path": seg_mp4, "duration": dur, "label": f"Shot {idx:02d} · {seg_label}"})

        if end_card:
            end_png = os.path.join(tmp_dir, "end_slate.png")
            end_mp4 = os.path.join(tmp_dir, "seg_end.mp4")
            render_slate_png(w, h, end_card, "Built with Craft Flow · Open Workflow Plaza", end_png, is_end=True)
            encode_slate_segment(ffmpeg, end_png, 2.0, end_mp4)
            segments.append({"path": end_mp4, "duration": 2.0, "label": f"Outro · {end_card}"})

        stitched_mp4 = os.path.join(tmp_dir, "stitched.mp4")
        total_dur, starts = stitch_segments(ffmpeg, segments, transition, trans_sec, stitched_mp4)

        final_mp4 = os.path.join(out_dir, "reel.mp4")
        master_audio_and_finalize(
            ffmpeg,
            stitched_mp4,
            total_dur,
            bgm_path,
            bgm_vol,
            has_real_clip_audio,
            final_mp4,
        )

        final_meta = probe_media(ffprobe, final_mp4)
        actual_dur = final_meta["duration"] or total_dur

        contact_jpg = os.path.join(out_dir, "contact_sheet.jpg")
        render_contact_sheet(
            ffmpeg,
            final_mp4,
            actual_dur,
            aspect,
            len(clips),
            opening_title or "Flow Storyboard Reel",
            bool(bgm_path),
            tmp_dir,
            contact_jpg,
        )

    chapters_path = os.path.join(out_dir, "chapters.txt")
    chapter_lines = [f"{format_ts(st)} {seg['label']}" for st, seg in zip(starts, segments)]
    with open(chapters_path, "w", encoding="utf-8") as f:
        f.write("\n".join(chapter_lines) + "\n")

    size_mb = os.path.getsize(final_mp4) / (1024.0 * 1024.0)
    summary = (
        f"已完成 {len(clips)} 段分镜成片（{aspect} · {actual_dur:.1f}s @ {FPS}fps · {size_mb:.2f} MB，"
        f"转场：{transition}{'，已混入 BGM 并做 -14 LUFS 响度母带' if bgm_path else ''}），"
        f"同时导出关键帧总览图与章节时间戳（零 API Key 本地渲染）。"
    )
    result = {
        "summary": summary,
        "previewImagePath": contact_jpg,
        "videoPath": final_mp4,
        "durationSec": round(actual_dur, 2),
        "outputs": [
            {"kind": "video", "label": f"成片 MP4 ({aspect} · {actual_dur:.1f}s)", "path": final_mp4},
            {"kind": "image", "label": "关键帧总览图", "path": contact_jpg},
            {"kind": "file", "label": "章节时间戳 chapters.txt", "path": chapters_path},
        ],
        "nextModule": "timeline",
    }
    with open(ctx["resultPath"], "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, ValueError, Image.DecompressionBombError) as exc:
        raise SystemExit(str(exc))
