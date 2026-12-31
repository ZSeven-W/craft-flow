"""Craft Flow • three beat-matched product shots, rendered on the user's computer."""
import argparse
import array
import math
import random
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import wave

try:
    from PIL import Image, ImageDraw, ImageFont, ImageOps
except ImportError:
    sys.exit("请在 Craft Flow 使用的 Python 中安装 Pillow。Please install Pillow.")

W, H, FPS, SECONDS = 720, 1280, 30, 8
RESAMPLE = getattr(Image, "Resampling", Image)
SHOTS = (("scene1", 0, 2), ("scene2", 2, 5), ("scene3", 5, 8))


def compose(destination):
    """Compose a four-bar instrumental sting without samples or network access."""
    rate = 24000
    bar = 2 * rate  # 120 bpm
    samples = [0.0] * (bar * 4)
    rng = random.Random(127)
    tau = math.tau

    def place(beat, seconds, voice):
        start = round(beat * rate / 2)
        for i in range(min(round(seconds * rate), len(samples) - start)):
            t = i / rate
            samples[start+i] += voice(t) * min(1, (seconds-t)*80)

    def note(beat, midi, level, duration, decay):
        freq = tau * 440 * 2**((midi-69)/12)
        place(beat, duration, lambda t: level * min(1, 240*t) * math.exp(-decay*t)
              * (math.sin(freq*t) + 0.29*math.sin(2*freq*t) + 0.18*math.exp(-16*t)*math.sin(4.01*freq*t)))

    # Bass, staggered upper voicings, then a mallet figure with a soft delay.
    harmony = [(38, (62, 66, 69, 76)), (37, (61, 64, 69, 71)),
               (35, (59, 62, 66, 73)), (38, (62, 66, 69, 76))]
    for n, (root, chord) in enumerate(harmony):
        start = 4*n
        for j, pitch in enumerate(chord):
            note(start + 0.035*j, pitch, .061, 1.8, 1.7)
        for b, interval in ((0, 0), (1.5, 12), (2, 0), (3.25, 7)):
            if start+b < 14:
                note(start+b, root+interval, .27, .44, 4.4)
        for b, j in ((0, 1), (.75, 3), (1.5, 2), (2.5, 1), (3.5, 0)):
            if start+b < 14:
                note(start+b, chord[j]+12, .11, .55, 8)
                note(start+b+.75, chord[j]+12, .025, .5, 9)
    for beat in (0, 1.5, 2, 4, 5.5, 6, 8, 9.5, 10, 12, 14):
        place(beat, .35, lambda t: .48 * math.exp(-15*t) * math.sin(tau*(53*t+1.6*(1-math.exp(-62*t)))))
    for beat in (1, 3, 5, 7, 9, 11, 13):
        place(beat, .14, lambda t: math.exp(-29*t)*(.22*rng.uniform(-1,1) + .14*math.sin(tau*204*t)))
    for i in range(28):
        place(i/2, .075, lambda t: (.046 if i%2 else .021)*rng.uniform(-1, 1)*math.exp(-48*t))
    note(14, 74, .17, 1, 5)
    gain = 24500 / max(map(abs, samples))
    pcm = array.array('h', (round(x*gain) for x in samples))
    if sys.byteorder != 'little':
        pcm.byteswap()
    with wave.open(str(destination), 'wb') as file:
        file.setparams((1, 2, rate, 0, 'NONE', ''))
        file.writeframes(pcm.tobytes())


def tool(name):
    path = os.environ.get("CRAFT_FLOW_"+name.upper()) or shutil.which(name)
    if not path:
        raise ValueError(f"请安装 {name}。Missing {name}.")
    return path


def command(args):
    proc = subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True, timeout=50)
    if proc.returncode:
        raise ValueError(f"{Path(args[0]).name}: {proc.stderr.decode('utf8','replace')[-750:]}")
    return proc.stdout


def local_path(value):
    if not isinstance(value, str) or not value or not Path(value).is_file():
        raise ValueError("请提供可读取的本地素材。Missing local media.")
    return Path(value).resolve()


def picture(value, *, shot=False):
    with Image.open(local_path(value)) as source:
        if source.width * source.height > 40_000_000 or min(source.size) < 32:
            raise ValueError("商品图片尺寸异常。Image size outside supported bounds.")
        image = ImageOps.exif_transpose(source)
        image.thumbnail((2400, 2400), RESAMPLE.LANCZOS)
        if "A" in image.getbands() or "transparency" in image.info:
            image = image.convert("RGBA")
            if not image.getchannel("A").getbbox():
                raise ValueError("图片完全透明。Empty image.")
            paper = Image.new("RGB", image.size, "#f6f3ec")
            paper.paste(image, mask=image.getchannel("A"))
            image = paper
        image = image.convert("RGB")
        if shot:
            if not .50 <= image.width/image.height <= .67:
                raise ValueError("请使用 9:16 竖屏分镜。Expected portrait scene, about 9:16.")
            if max(high-low for low, high in image.getextrema()) < 4:
                raise ValueError("生成的分镜图为纯色。The generated scene is blank.")
        return image


def caption(value, max_size):
    """Choose a verified font including every visible character, then fit within safe margins."""
    if value is not None and not isinstance(value, str):
        raise ValueError("标题和文案必须是文字。Expected text.")
    text = " ".join((value or "").split())
    if not text:
        return None
    if len(text) > 100:
        raise ValueError("请精简文案。Shorten the on-screen copy.")
    windows = Path(os.getenv("WINDIR", r"C:\Windows")) / "Fonts"
    candidates = [
        ("/System/Library/Fonts/Supplemental/Arial Black.ttf", 0),
        (windows/"ariblk.ttf", 0), (windows/"arialbd.ttf", 0),
        ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 0),
        ("/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf", 0),
        ("/System/Library/Fonts/STHeiti Medium.ttc", 1),
        ("/System/Library/Fonts/Hiragino Sans GB.ttc", 0),
        (windows/"msyhbd.ttc", 0), (windows/"simhei.ttf", 0),
        ("/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc", 2),
        ("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", 2),
        ("/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc", 2),
        ("/usr/share/fonts/google-noto-sans-cjk-vf-fonts/NotoSansCJK-VF.ttc", 2),
        ("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc", 0),
    ]
    for path, index in candidates:
        if not Path(path).is_file():
            continue
        try:
            font = ImageFont.truetype(str(path), 48, index=index)
        except OSError:
            continue
        missing = bytes(font.getmask("\U0010ffff"))
        if any(not mask or mask == missing for mask in
               (bytes(font.getmask(c)) for c in set(text) if not c.isspace())):
            continue
        width = max(font.getlength(text), 1)
        size = min(max_size, int(48*(W-104)/width))
        if size < 24:
            raise ValueError("文字太长，请精简后再试。Shorten title or tagline.")
        font = font.font_variant(size=size)
        sw = 1 if size > 58 else 0
        x0, y0, x1, y1 = font.getbbox(text, stroke_width=sw)
        mask = Image.new("L", (x1-x0, y1-y0))
        ImageDraw.Draw(mask).text((-x0, -y0), text, font=font, fill=255, stroke_width=sw)
        return mask
    raise ValueError("文案缺少匹配字体。请安装思源黑体或 Noto Sans CJK，或移除不支持的字符。"
                     " Install Noto Sans CJK or remove unsupported glyphs.")


def crop(image, width, height, zoom=1, x=.5, y=.5):
    # Fractional box coordinates avoid the one-pixel jumps of integer crop + resize.
    scale = min(image.width / width, image.height / height) / zoom
    w, h = min(image.width, width*scale), min(image.height, height*scale)
    left, top = (image.width-w)*x, (image.height-h)*y
    return image.resize((width, height), RESAMPLE.BICUBIC, (left, top, left+w, top+h))


def lettering(frame, mask, y, color):
    if mask is not None:
        frame.paste(color, ((W-mask.width)//2, y-mask.height//2,
                            (W-mask.width)//2+mask.width, y-mask.height//2+mask.height), mask)


def fade(frame):
    stops = Image.new("L", (1, 480))
    stops.putdata([round(190 * (1-(1-i/479)**2)) for i in range(480)])
    frame.paste((11, 7, 6), (0, H-480, W, H), stops.resize((W, 480)))


def scene(image, n, title, tagline, generated):
    """Cut on beats 1, 5 and 11. Let each scene fully settle before the next cut."""
    count = (SHOTS[n][2] - SHOTS[n][1])*FPS
    paper = (255, 249, 228)
    if n == 2 and not generated:
        # Derive the final print's palette from the product, not a stock frame.
        tiny = image.resize((1, 1), RESAMPLE.BOX).getpixel((0, 0))
        ink = tuple(round(v*.27) for v in tiny)
        tint = tuple(round(.22*v+.78*p) for v, p in zip(tiny, paper))
        image_scale = min(W/image.width, (H-405)/image.height)
        box = (round(image.width*image_scale), round(image.height*image_scale))
    for i in range(count):
        t = i / (count-1)
        ease = 1 - (1-t)**3
        if n == 0:
            frame = crop(image, W, H, 1.25-.22*ease if not generated else 1.09-.08*ease,
                         .46+.08*t, .41+.09*t)
            if title:
                fade(frame)
                lettering(frame, title, 1068-round(34*ease), paper)
        elif n == 1 and not generated:
            # Three independent strips scan from top to bottom in counter-motion.
            frame = Image.new("RGB", (W,H), paper)
            for j, (top, height) in enumerate(((0,388),(396,488),(892,388))):
                panel = crop(image, W, height, (2.20, 1.66, 2.20)[j]+.14*t,
                             .28+.44*(t if j == 1 else 1-t), (.015,.303,.940)[j])
                frame.paste(panel, (0, top))
        elif n == 1:
            frame = crop(image, W, H, 1.02+.085*t, .20+.60*t)
        elif generated:
            frame = crop(image, W, H, 1.12-.12*ease)
            if title or tagline:
                fade(frame)
                lettering(frame, title, 1010, paper)
                lettering(frame, tagline, 1142, paper)
        else:
            frame = Image.new("RGB", (W,H), tint)
            draw = ImageDraw.Draw(frame)
            for radius in (315, 435, 555):
                r = radius + int(72*ease)
                draw.ellipse((W//2-r,H//2-r,W//2+r,H//2+r), outline=paper, width=6)
            width, height = box
            if not title and not tagline:
                width, height = round(width*.96), round(height*.96)
            multiplier = .90+.10*ease
            photo = image.resize((max(1,round(width*multiplier)), max(1,round(height*multiplier))),
                                 RESAMPLE.BICUBIC)
            frame.paste(photo, ((W-photo.width)//2, (H-photo.height)//2))
            lettering(frame, title, 165-round(36*ease), ink)
            lettering(frame, tagline, 1110+round(25*ease), ink)
        yield frame


def soundtrack(ffmpeg, tmp, score):
    source = local_path(score["path"]) if score is not None else tmp/"music.wav"
    if score is None:
        compose(source)
    name = tmp/"score.wav"
    gain = "volume=3.2dB" if score is None else "loudnorm=I=-16:TP=-1.5:LRA=7"
    command([*ffmpeg, "-protocol_whitelist", "file,pipe", "-i", str(source), "-map", "0:a:0",
             "-map_metadata", "-1", "-af", f"atrim=duration=8,{gain},afade=in:d=0.015,afade=out:st=7.5:d=0.5",
             "-t", str(SECONDS), "-ac", "2", "-ar", "48000", "-c:a", "pcm_s16le", str(name)])
    with wave.open(str(name), "rb") as track:
        if track.getnframes() < SECONDS*track.getframerate() - 1:
            raise ValueError("配乐应至少 8 秒。The soundtrack must be at least 8 seconds.")
        if not any(track.readframes(track.getnframes())):
            raise ValueError("配乐没有声音。Silent soundtrack.")
    return name


def encode(ffmpeg, tmp, frames, music):
    video = tmp/"spot.mp4"
    args = [*ffmpeg, "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-framerate", str(FPS),
            "-i", "pipe:0", "-i", str(music), "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "libx264", "-threads", "3", "-preset", "veryfast", "-crf", "17",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(video)]
    # Keep stderr out of the frame pipe: encoder diagnostics cannot block input.
    with tempfile.TemporaryFile(dir=tmp) as log, subprocess.Popen(
            args, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=log) as proc:
        try:
            with proc.stdin:
                for frame in frames:
                    proc.stdin.write(frame.tobytes())
            if proc.wait(timeout=40):
                raise BrokenPipeError
        except BrokenPipeError:
            proc.wait(timeout=5)
            log.seek(0)
            raise ValueError("FFmpeg 编码失败，请确认支持 libx264 和 AAC。"
                             + log.read().decode("utf8", "replace")[-550:]) from None
        finally:
            if proc.poll() is None:
                proc.kill()
    return video


def verify(ffmpeg, ffprobe, file):
    info = json.loads(command([ffprobe, "-v", "error", "-show_streams", "-of", "json", str(file)]))
    streams = {s["codec_type"]: s for s in info["streams"]}
    video = streams.get("video", {})
    if (video.get("codec_name") != "h264" or streams.get("audio", {}).get("codec_name") != "aac"
            or (video.get("width"),video.get("height")) != (W,H)
            or int(video.get("nb_frames", 0)) != FPS*SECONDS
            or any(abs(float(s.get("duration", 0))-SECONDS) > .05 for s in streams.values())):
        raise ValueError("音画输出校验失败。Invalid media tracks.")
    command([*ffmpeg, "-xerror", "-i", str(file), "-map", "0:v", "-map", "0:a", "-f", "null", "-"])
    command([*ffmpeg, "-i", str(file), "-vf",
             "select='eq(n,30)+eq(n,105)+eq(n,225)',scale=288:512,tile=3x1:padding=6:color=white",
             "-frames:v", "1", "-q:v", "2", str(file.with_name("storyboard.jpg"))])


def source_art(inputs):
    title = caption(inputs.get("title"), 147)
    tagline = caption(inputs.get("tagline"), 56)
    return title, tagline, picture(inputs["imagePath"])


def preflight(inputs):
    source_art(inputs)
    command([tool("ffprobe"), "-version"])
    ffmpeg = [tool("ffmpeg"), "-v", "error", "-nostdin"]
    encoders = command([*ffmpeg, "-encoders"]).splitlines()
    available = {line.split()[1] for line in encoders if len(line.split()) > 1}
    if not {b"libx264", b"aac"} <= available:
        raise ValueError("请安装支持 libx264 和 AAC 的 FFmpeg。Missing libx264 or AAC.")
    if inputs.get("lyria") is True and b"loudnorm" not in command([*ffmpeg, "-filters"]):
        raise ValueError("配乐需要支持 loudnorm 的 FFmpeg。Missing loudnorm.")


def render(ctx):
    ffmpeg = [tool("ffmpeg"), "-v", "error", "-nostdin"]
    ffprobe = tool("ffprobe")
    output = Path(ctx["outputDir"]).resolve()
    steps = ctx.get("preSteps", {})
    inputs = ctx["inputs"]
    title, tagline, hero = source_art(inputs)
    generated = inputs.get("mode") == "ai" or any(key in steps for key, _, _ in SHOTS)
    if generated and not all(steps.get(key, {}).get("path") for key, _, _ in SHOTS):
        raise ValueError("缺少已生成的分镜图。Expected scene1, scene2 and scene3.")
    pictures = [picture(steps[key]["path"], shot=True) for key, _, _ in SHOTS] if generated else [hero]*3
    frames = (frame for n, image in enumerate(pictures)
              for frame in scene(image, n, title, tagline, generated))
    score = steps.get("score")
    if (inputs.get("lyria") is True and generated or "score" in steps) and not (score or {}).get("path"):
        raise ValueError("缺少所选的配乐。Missing requested music.")
    board = {
        "width": W, "height": H, "fps": FPS, "durationSec": SECONDS,
        "title": inputs.get("title", ""), "tagline": inputs.get("tagline", ""),
        "soundtrack": "score" if score is not None else "local-120bpm",
        "shots": [
            {"startSec": start, "endSec": end, "source": key if generated else "imagePath",
             "motion": motion}
            for (key,start,end), motion in zip(SHOTS, ("pull-back", "push-in" if generated
                                                     else "detail-triptych", "hero-hold"))
        ]
    }
    outputs = [
        {"kind": kind, "label": label, "path": str(output / name)}
        for kind,label,name in (("video","竖屏广告 · 8s MP4","spot.mp4"),
                                ("image","三镜头预览","storyboard.jpg"),
                                ("audio","配乐 · WAV","score.wav"),
                                ("file","分镜与时间码 · JSON","storyboard.json"))
    ]
    with tempfile.TemporaryDirectory(dir=output) as work:
        tmp = Path(work)
        music = soundtrack(ffmpeg, tmp, score)
        video = encode(ffmpeg, tmp, frames, music)
        verify(ffmpeg, ffprobe, video)
        (tmp/"storyboard.json").write_text(json.dumps(board, ensure_ascii=False, indent=2), encoding="utf8")
        for row in outputs:
            (tmp/Path(row["path"]).name).replace(row["path"])
    report = {
        "summary": ("三张场景图" if generated else "单张商品图") +
                   ("，已配入生成音乐" if score is not None else "，已配入本机合成音乐") +
                   "。竖屏广告 8 秒，720 × 1280，30 fps。",
        "videoPath": outputs[0]["path"], "previewImagePath": outputs[1]["path"],
        "durationSec": SECONDS, "outputs": outputs, "nextModule": "timeline"
    }
    Path(ctx["resultPath"]).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--context", type=Path)
    mode.add_argument("--preflight", action="store_true")
    mode.add_argument("--check-sheet", type=Path)
    args = parser.parse_args()
    try:
        if args.preflight:
            preflight(json.load(sys.stdin))
        elif args.check_sheet:
            picture(str(args.check_sheet), shot=True)
        else:
            render(json.loads(args.context.read_text(encoding="utf8")))
        print(json.dumps({"ok": True}))
    except (ValueError, OSError, KeyError, subprocess.SubprocessError) as exc:
        sys.exit(str(exc))
