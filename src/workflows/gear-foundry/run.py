"""Build a portable RPG armory from ten 5 × 2 equipment sheets."""
import argparse
import base64
import hashlib
import json
import tempfile
import zipfile
from itertools import groupby
from pathlib import Path

try:
    from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps
    from PIL.Image import Resampling
except ImportError:
    raise SystemExit("装备切图需要 Python 3 和 Pillow >= 9.1。")

# The release build inlines these resources for existing two-file updaters.
BUNDLED_CATALOG = None
BUNDLED_INVENTORY = None
HERE = Path(__file__).resolve().parent
CATEGORIES = ("blades", "ranged", "helms", "armor", "gloves", "boots",
              "shields", "rings", "amulets", "arcane")
SIZE = 256
GAP = 12


def sheets(ctx):
    """Use only this run's pre-step outputs, never a previous project layer."""
    catalog = json.loads(BUNDLED_CATALOG or (HERE / "catalog.json").read_text(encoding="utf-8"))
    groups = {group["id"]: group for group in catalog}
    sources = []
    seen = set()
    for key in CATEGORIES:
        group = groups[key]
        if [item["id"] for item in group["items"]] != [f"{key}_{i:02d}" for i in range(1, 11)]:
            raise ValueError(f"{key} 装备清单编号错误。")
        path = ((ctx.get("preSteps") or {}).get(key) or {}).get("path")
        if not isinstance(path, str) or not path.strip() or not Path(path).is_file():
            raise ValueError(f"{key} 缺少装备原图，未打包。")
        source = Path(path).resolve()
        if source in seen:
            raise ValueError(f"{key} 重复使用原图，请按分类分别提供。")
        seen.add(source)
        sources.append((group, source))
    return sources


def keyed_image(source):
    """Preserve alpha on transparent originals and remove chroma spill on JPEGs."""
    with Image.open(source) as original:
        if (original.format not in ("PNG", "JPEG", "WEBP")
                or original.width * original.height > 18_000_000
                or getattr(original, "is_animated", False)):
            raise ValueError("需要 1800 万像素以内的静态 PNG、JPEG 或 WebP。")
        im = ImageOps.exif_transpose(original).convert("RGBA")
    if im.width < 500 or im.height < 200:
        raise ValueError("原图太小，请取回原始尺寸。")
    r, g, b, a = im.split()
    if a.histogram()[0] > im.width * im.height * .25:
        return im
    peak = ImageChops.lighter(r, b)
    spill = ImageChops.subtract(g, peak)
    matte = spill.point(lambda x: 255 - (x - 15) * 255 / 182)
    if matte.histogram()[0] < im.width * im.height * .22:
        raise ValueError("未识别到绿幕或透明底，请检查原图。")
    green = ImageChops.darker(g, peak.point(lambda x: x + 3))
    return Image.merge("RGBA", (r, green, b, ImageChops.darker(a, matte)))


def divisions(mask, axis, count):
    """Find wide gutters near the intended divisions. Never cut across occupied pixels."""
    occupied = mask.getprojection()[axis]
    stride = len(occupied) / count
    # Well-separated extra objects are a malformed sheet, not a compound icon.
    bands = sum(1 for value, band in groupby(occupied)
                if value and sum(band) >= stride * .25)
    if bands > count:
        raise ValueError("检测到多余格子，请使用 5 列 × 2 行的原图。")
    edges = [0]
    for i in range(1, count):
        mid = stride * i
        j, hi = round(mid - stride * .38), round(mid + stride * .38)
        gaps = []
        while j < hi:
            if occupied[j]:
                j += 1
                continue
            start = j
            while j < hi and not occupied[j]:
                j += 1
            if j - start >= 3:
                center = (start + j) // 2
                gaps.append((abs(mid - center) - min(stride * .18, j - start) * .7, center))
        if not gaps:
            raise ValueError("无法找到安全的切分间隙，请检查装备是否跨格。")
        edges.append(min(gaps)[1])
    return edges + [len(occupied)]


def split_sheet(file):
    img = keyed_image(file)
    mask = img.getchannel("A").point(lambda x: 255 if x > 125 else 0)
    # A small opening suppresses JPEG speckle for detection only, preserving thin details.
    measure = mask.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(3))
    ys = divisions(measure, 1, 2)
    for top, bottom in zip(ys, ys[1:]):
        xs = divisions(measure.crop((0, top, img.width, bottom)), 0, 5)
        for left, right in zip(xs, xs[1:]):
            rect = (left, top, right, bottom)
            m = mask.crop(rect)
            bounds = m.getbbox()
            if not bounds or m.histogram()[255] < img.width * img.height * .001:
                raise ValueError(f"在 {rect} 检测到空格。")
            x, y, xx, yy = bounds
            if min(x, y, m.width - xx, m.height - yy) <= 2:
                raise ValueError(f"在 {rect} 检测到触边或跨格。")
            if xx - x < img.width * .05 or yy - y < img.height * .075:
                raise ValueError(f"在 {rect} 检测到异常小的装备。")
            # Keep the antialiased fringe and resample in premultiplied alpha.
            trimmed = img.crop((left + x - 2, top + y - 2, left + xx + 2, top + yy + 2))
            icon = ImageOps.contain(trimmed.convert("RGBa"), (SIZE - GAP * 2,) * 2,
                                    Resampling.LANCZOS).convert("RGBA")
            tile = Image.new("RGBA", (SIZE, SIZE))
            tile.paste(icon, ((SIZE - icon.width) // 2, (SIZE - icon.height) // 2))
            yield tile, rect


def write_json(out, data):
    out.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def export(dest, sources):
    (dest / "icons").mkdir()
    atlas = Image.new("RGBA", (SIZE * 10, SIZE * len(sources)))
    preview = Image.new("RGB", (1440, len(sources) * 144), (16, 19, 26))
    draw = ImageDraw.Draw(preview)
    items, fingerprints = [], {}
    for row, (group, source) in enumerate(sources):
        key = group["id"]
        try:
            tiles = list(split_sheet(source))
        except (OSError, ValueError, Image.DecompressionBombError) as error:
            raise ValueError(f"{key} 切图失败。{error}") from error
        for col, (icon, rect) in enumerate(tiles):
            info = group["items"][col]
            item_id = info["id"]
            file = f"icons/{item_id}.png"
            fingerprint = hashlib.sha256(icon.tobytes()).digest()
            if fingerprint in fingerprints:
                raise ValueError(f"{item_id} 与 {fingerprints[fingerprint]} 重复，请复核原图。")
            fingerprints[fingerprint] = item_id
            icon.save(dest / file)
            atlas.paste(icon, (col * SIZE, row * SIZE))
            px, py = col * 144, row * 144
            draw.rounded_rectangle((px + 4, py + 4, px + 139, py + 139), radius=10,
                                   fill=(33, 39, 51), outline="#414958", width=2)
            small = icon.resize((138, 138), Resampling.LANCZOS)
            preview.paste(small, (px + 3, py + 3), small)
            items.append(dict(id=item_id, name=info["name"], category=group["title"],
                              group=key, description=info["description"], file=file,
                              sourceRect=rect, frame=dict(x=col * SIZE, y=row * SIZE,
                                                          w=SIZE, h=SIZE), issues=[]))
    if len(items) != 100:
        raise ValueError("未得到完整的 100 件装备，已停止打包。")
    atlas.save(dest / "atlas.png")
    preview.save(dest / "preview.jpg", quality=95, subsampling=0)
    write_json(dest / "items.json", dict(version=1, atlas="atlas.png", width=atlas.width,
                                         height=atlas.height, items=items))
    # Embed only safe catalog fields, never paths or untrusted template markup.
    gallery = [{**item, "png": base64.b64encode((dest / item["file"]).read_bytes()).decode("ascii")}
               for item in items]
    template = BUNDLED_INVENTORY or (HERE / "inventory.html").read_text(encoding="utf-8")
    data = json.dumps(gallery, separators=(",", ":")).replace("<", r"\u003c")
    (dest / "inventory.html").write_text(template.replace("__ITEMS__", data), encoding="utf-8")
    with zipfile.ZipFile(dest / "equipment.zip", "x", compression=zipfile.ZIP_DEFLATED) as archive:
        for name in ["atlas.png", "items.json", "preview.jpg"] + [item["file"] for item in items]:
            archive.write(dest / name, name)


def run(ctx):
    sources = sheets(ctx)
    root = Path(ctx["outputDir"])
    dest = root / "equipment"
    if dest.exists():
        raise ValueError("本次运行目录已有装备包，请使用新的运行目录。")
    # A failed or partial export must not leave a usable-looking ZIP or result.
    with tempfile.TemporaryDirectory(prefix=".building-", dir=root) as temporary:
        staging = Path(temporary) / "equipment"
        staging.mkdir()
        export(staging, sources)
        staging.rename(dest)
    files = [("file", "equipment.zip"), ("file", "inventory.html"), ("file", "items.json"),
             ("image", "atlas.png"), ("image", "preview.jpg")]
    write_json(Path(ctx["resultPath"]), dict(
        summary="已导出 100 件透明装备、图集与离线图鉴。请对照画面核对命名和顺序。",
        previewImagePath=str(dest / "preview.jpg"), nextModule="flows",
        outputs=[dict(kind=kind, path=str(dest / name), label=name) for kind, name in files],
    ))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--context", type=Path)
    mode.add_argument("--check-sheet", type=Path)
    args = parser.parse_args()
    try:
        if args.check_sheet is not None:
            if len({icon.tobytes() for icon, _ in split_sheet(args.check_sheet)}) != 10:
                raise ValueError("原图必须包含 10 件不同装备。")
        else:
            run(json.loads(args.context.read_text(encoding="utf-8")))
    except (OSError, ValueError, KeyError) as error:
        raise SystemExit(str(error)) from error
