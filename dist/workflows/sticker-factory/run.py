#!/usr/bin/env python3
"""Validate four RGBA sheets and package their cells without background removal."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import tempfile
import zipfile

from PIL import Image, ImageDraw

BUNDLED_CATALOG = "[\n  {\n    \"word\": \"你好\",\n    \"action\": \"smiling and waving hello\"\n  },\n  {\n    \"word\": \"早安\",\n    \"action\": \"stretching awake with a tiny sunrise\"\n  },\n  {\n    \"word\": \"晚安\",\n    \"action\": \"sleeping under a blanket with a moon\"\n  },\n  {\n    \"word\": \"收到\",\n    \"action\": \"giving a serious salute\"\n  },\n  {\n    \"word\": \"好的\",\n    \"action\": \"making a big OK sign\"\n  },\n  {\n    \"word\": \"感谢\",\n    \"action\": \"gratefully bowing with a flower\"\n  },\n  {\n    \"word\": \"客气了\",\n    \"action\": \"bashfully waving off praise\"\n  },\n  {\n    \"word\": \"辛苦\",\n    \"action\": \"offering a steaming cup with both hands\"\n  },\n  {\n    \"word\": \"加油\",\n    \"action\": \"pumping a fist and cheering\"\n  },\n  {\n    \"word\": \"赞\",\n    \"action\": \"grinning with a big thumbs up\"\n  },\n  {\n    \"word\": \"抱抱\",\n    \"action\": \"open arms reaching for a hug\"\n  },\n  {\n    \"word\": \"想你\",\n    \"action\": \"holding a small red heart to the chest\"\n  },\n  {\n    \"word\": \"大笑\",\n    \"action\": \"rolling over laughing with tears\"\n  },\n  {\n    \"word\": \"无语\",\n    \"action\": \"unimpressed blank stare and drooped shoulders\"\n  },\n  {\n    \"word\": \"震惊\",\n    \"action\": \"jumping back with mouth agape\"\n  },\n  {\n    \"word\": \"委屈\",\n    \"action\": \"pouting with watery eyes\"\n  },\n  {\n    \"word\": \"生气\",\n    \"action\": \"crossed arms and puffed cheeks, angry\"\n  },\n  {\n    \"word\": \"害怕\",\n    \"action\": \"hiding behind a pillow in fear\"\n  },\n  {\n    \"word\": \"拒绝\",\n    \"action\": \"crossing arms in a firm X\"\n  },\n  {\n    \"word\": \"拜托\",\n    \"action\": \"pleading with clasped hands\"\n  },\n  {\n    \"word\": \"在吗\",\n    \"action\": \"peeking around a little open door\"\n  },\n  {\n    \"word\": \"马上到\",\n    \"action\": \"sprinting with speed lines\"\n  },\n  {\n    \"word\": \"开饭\",\n    \"action\": \"eagerly lifting a full bowl\"\n  },\n  {\n    \"word\": \"再见\",\n    \"action\": \"waving goodbye while walking away\"\n  }\n]\n"
COUNT = 24
SIZE = 240
FILTER = Image.Resampling.LANCZOS


def digest(data):
    return hashlib.sha256(data).hexdigest()


def dump(path, obj):
    path.write_text(json.dumps(obj, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def resize(im, side):
    # Only the boundary test ignores low-alpha compression noise. Resize the original
    # RGBA pixels in premultiplied space, preserving tears, props and detached details.
    scale = side / max(im.size)
    size = tuple(max(1, round(d * scale)) for d in im.size)
    return im.convert("RGBa").resize(size, FILTER).convert("RGBA")


def cut_sheet(path, label, seen):
    if not path.is_file():
        raise ValueError(f"{label} 缺少 PNG 文件。")
    with path.open("rb") as source:
        raw = source.read(48 * 1024 * 1024 + 1)
    if len(raw) > 48 * 1024 * 1024:
        raise ValueError(f"{label} 需要不超过 48 MB 的 PNG 文件。")
    # Decode and hash the same bounded snapshot even if a source is later replaced.
    with Image.open(io.BytesIO(raw)) as sheet:
        w, h = sheet.size
        if sheet.format != "PNG" or sheet.mode != "RGBA" or sheet.is_animated:
            raise ValueError(f"{label} 需要原生透明 RGBA PNG 静态原图，请勿使用白底、棋盘格或 JPEG。")
        if w * h > 25_000_000 or w < 96 or h < 64:
            raise ValueError(f"{label} 尺寸超限，请使用 3 列 × 2 行，96×64 至 2500 万像素。")
        alpha = sheet.getchannel("A")
        hist = alpha.histogram()
        if hist[0] < w * h / 10 or any(alpha.getpixel((x, y)) for x in (0, w-1) for y in (0, h-1)):
            raise ValueError(f"{label} 四角必须全透明，至少 10% 像素透明。请重新提供原生透明图。")
        stickers = []
        for i in range(6):
            row, col = divmod(i, 3)
            box = (round(w*col/3), round(h*row/2), round(w*(col+1)/3), round(h*(row+1)/2))
            cell = alpha.crop(box)
            bounds = cell.point(lambda a: 255 if a >= 24 else 0).getbbox()
            if not bounds or sum(cell.histogram()[128:]) < max(48, cell.width * cell.height / 100):
                raise ValueError(f"{label} 第 {i+1} 格为空或主体太小。")
            x0, y0, x1, y1 = bounds
            margin = min(x0, y0, cell.width-x1, cell.height-y1)
            if margin < 1:
                raise ValueError(f"{label} 第 {i+1} 格贴边或跨格，请为每格四周留出透明间隙。")
            pad = min(3, margin)
            sprite = sheet.crop((box[0]+x0-pad, box[1]+y0-pad, box[0]+x1+pad, box[1]+y1+pad))
            tile = resize(sprite, SIZE-20)
            out = Image.new("RGBA", (SIZE, SIZE))
            out.paste(tile, ((SIZE-tile.width)//2, (SIZE-tile.height)//2))
            # Ignore invisible RGB differences in transparent pixels.
            key = digest(out.convert("RGBa").tobytes())
            ref = f"{label} 第 {i+1} 格"
            if key in seen:
                raise ValueError(f"{ref}与 {seen[key]} 重复，请核对原图。")
            seen[key] = ref
            stickers.append(out)
        return stickers, {
            "id": label, "sha256": digest(raw), "width": w, "height": h,
            "transparentRatio": round(hist[0] / (w*h), 6),
            "nearOpaqueVisibleRatio": round(sum(hist[250:]) / max(1, w*h-hist[0]), 6),
        }


def load_art(steps):
    sources, images, seen = [], [], {}
    for index in range(1, 5):
        label = f"sheet{index}"
        step = steps.get(label)
        src = step.get("path") if isinstance(step, dict) else None
        if not isinstance(src, str) or not src.strip():
            raise ValueError(f"缺少 {label} 原图，共需 4 张 3 列 × 2 行透明 PNG。")
        tiles, record = cut_sheet(Path(src), label, seen)
        sources.append(record)
        images.extend(tiles)
    return images, sources


def write_png(image, path):
    image.save(path)
    with Image.open(path) as check:
        alpha = check.getchannel("A")
        box = alpha.getbbox()
        size = image.width
        if (check.mode != "RGBA" or check.size != (size, size) or not box
                or min(box[0], box[1], size-box[2], size-box[3]) < 3
                or alpha.histogram()[0] < size * size / 10
                or path.stat().st_size > (100_000 if size == 50 else 500_000)):
            raise ValueError(f"{path.name} 尺寸、透明边距或文件大小校验失败。")
    return digest(path.read_bytes())


def board(images, side, dark, path):
    bg, ink = (("#20242c", "#dbdfe4") if dark else ("#faf8f3", "#415060"))
    cell = side + 24
    out = Image.new("RGB", (cell*6, cell*4), bg)
    draw = ImageDraw.Draw(out)
    for i, sticker in enumerate(images):
        x, y = i % 6 * cell, i // 6 * cell
        sprite = sticker if side == SIZE else resize(sticker, side)
        out.paste(sprite, (x+12, y+4), sprite)
        draw.text((x+cell//2-6, y+side+5), f"{i+1:02}", fill=ink)
    out.save(path)


def build(ctx):
    catalog = json.loads(BUNDLED_CATALOG or Path(__file__).with_name("catalog.json").read_text(encoding="utf-8"))
    if not isinstance(catalog, list) or len(catalog) != COUNT:
        raise ValueError("内置含义清单必须含有 24 条记录。")
    images, sources = load_art(ctx.get("preSteps", {}))
    root = Path(ctx["outputDir"]).resolve()
    bundle = root / "stickers-24"
    if bundle.exists():
        raise ValueError("目标目录已存在，请在新工程运行。")
    manifest = {
        "schemaVersion": 2,
        "generationPolicy": {
            "nativeAlphaRequired": True, "backgroundRemovalAllowed": False, "chromaKeyAllowed": False,
            "serialGeneration": True, "maximumAttemptsPerSticker": 3, "untouchedOriginalEvidenceRequired": True,
        },
        "sources": sources, "stickers": [], "stickerCount": COUNT,
        "captionApplied": False, "visualReviewRequired": True,
    }
    outputs = []

    def add(file, label, kind="image"):
        outputs.append({"path": str(bundle / file), "label": label, "kind": kind})

    with tempfile.TemporaryDirectory(dir=root) as tmp:
        stage = Path(tmp) / "bundle"
        (stage / "stickers").mkdir(parents=True)
        add("stickers.zip", "24 枚表情、封面、图标与含义清单", "file")
        add("manifest.json", "含义、动作与图像校验值", "file")
        for side in (120, 240, 50):
            for dark in (False, True):
                name = f"{'dark' if dark else 'light'}-{side}.png"
                board(images, side, dark, stage / name)
                add(name, f"{'深' if dark else '浅'}色底预览 · {side} px")
        for index, (item, tile) in enumerate(zip(catalog, images), 1):
            word = item["word"]
            safe = re.sub(r"[^\w-]", "", word)[:24]
            if not safe:
                raise ValueError(f"第 {index} 个含义词不能用于命名。")
            filename = f"{index:02}_{safe}.png"
            sha = write_png(tile, stage / "stickers" / filename)
            manifest["stickers"].append({
                "index": index, "file": filename, "meaning": word, "text": word,
                "pose": item["action"], "sha256": sha,
            })
            add("stickers/" + filename, f"{index:02}  {word}")
        icon = Image.new("RGBA", (50, 50))
        icon.paste(resize(images[0], 44), (3, 3))
        manifest["assets"] = {}
        for file, image, label in [("cover.png", images[0], "封面 240×240"), ("icon.png", icon, "图标 50×50")]:
            manifest["assets"][file] = write_png(image, stage / file)
            add(file, label)
        dump(stage / "manifest.json", manifest)
        with zipfile.ZipFile(stage / "stickers.zip", "w") as archive:
            for rec in manifest["stickers"]:
                name = "stickers/" + rec["file"]
                archive.write(stage / name, name)
            for name in ("cover.png", "icon.png", "manifest.json"):
                archive.write(stage / name, name)
        stage.rename(bundle)
    dump(Path(ctx["resultPath"]), {
        "summary": "已导出 24 枚 240×240 透明表情、封面、图标与 ZIP。请对照含义清单检查角色、动作与顺序。未上传。",
        "previewImagePath": str(bundle / "light-120.png"), "outputs": outputs, "nextModule": "flows",
    })


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    arg = parser.add_mutually_exclusive_group(required=True)
    arg.add_argument("--context", type=Path)
    arg.add_argument("--check-sheet", type=Path, nargs="+")
    args = parser.parse_args()
    try:
        if args.check_sheet:
            seen = {}
            for i, src in enumerate(args.check_sheet, 1):
                cut_sheet(src, f"sheet{i}", seen)
        else:
            build(json.loads(args.context.read_text(encoding="utf-8")))
    except (OSError, ValueError, Image.DecompressionBombError) as error:
        raise SystemExit(str(error))
