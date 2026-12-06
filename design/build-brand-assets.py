"""从 design/runtrace-brand-preview.png 生成 App 图标与启动页素材。

一次性出图脚本，不参与 App 运行，也不引入运行时依赖（仅本地用到 Pillow）。
用法：python design/build-brand-assets.py

素材来源与切图位置（基于 1254x1254 的预览稿实测）：
- 图标：左侧圆角方块，x 42..533、y 371..866
- 启动页：右侧竖版海报，x 574..1247、y 6..1247

输出（全部进版本库）：
- static/brand/icon/runtrace-icon-1024.png   图标母版（1024x1024，圆角透明）
- static/brand/icon/icon-{72,96,144,192}.png Android hdpi/xhdpi/xxhdpi/xxxhdpi
- static/brand/splash/splash-{480x762,720x1136,1080x1704,1440x2272}.png
"""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "design" / "runtrace-brand-preview.png"
ICON_DIR = ROOT / "static" / "brand" / "icon"
SPLASH_DIR = ROOT / "static" / "brand" / "splash"

# 预览稿中两块素材的实际像素范围（左闭右开，避免切到白色留白）
ICON_BOX = (42, 371, 534, 867)
SPLASH_BOX = (574, 6, 1248, 1248)

ICON_MASTER = 1024
# 圆角半径约等于设计稿比例（110/492 ≈ 0.224），用于还原圆角方块
ICON_RADIUS_RATIO = 110 / 492

ICON_SIZES = {
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}

SPLASH_SIZES = {
    "hdpi": (480, 762),
    "xhdpi": (720, 1136),
    "xxhdpi": (1080, 1704),
    "xxxhdpi": (1440, 2272),
}
SPLASH_MANIFEST_SIZES = ("hdpi", "xhdpi", "xxhdpi")


def crop_square(image: Image.Image, box: tuple[int, int, int, int]) -> Image.Image:
    """按给定范围裁剪，并居中裁成正方形（设计稿图标本身非严格 1:1）。"""
    crop = image.crop(box)
    side = min(crop.size)
    left = (crop.size[0] - side) // 2
    top = (crop.size[1] - side) // 2
    return crop.crop((left, top, left + side, top + side))


def rounded_mask(size: int, radius_ratio: float) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    radius = int(round(size * radius_ratio))
    draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return mask


def build_icon(preview: Image.Image) -> Image.Image:
    """生成 1024 图标母版：向上重采样到 1024 并套圆角透明遮罩。"""
    art = crop_square(preview, ICON_BOX).convert("RGB")
    big = art.resize((ICON_MASTER, ICON_MASTER), Image.LANCZOS)
    out = big.convert("RGBA")
    out.putalpha(rounded_mask(ICON_MASTER, ICON_RADIUS_RATIO))
    return out


def cover_resize(image: Image.Image, size: tuple[int, int]) -> Image.Image:
    """等比放大/缩小到刚好覆盖目标尺寸后居中裁剪 —— 只裁剪，不拉伸。"""
    target_w, target_h = size
    scale = max(target_w / image.size[0], target_h / image.size[1])
    scaled = image.resize(
        (max(1, round(image.size[0] * scale)), max(1, round(image.size[1] * scale))),
        Image.LANCZOS,
    )
    left = (scaled.size[0] - target_w) // 2
    top = (scaled.size[1] - target_h) // 2
    return scaled.crop((left, top, left + target_w, top + target_h))


def main() -> None:
    if not SOURCE.exists():
        raise SystemExit(f"缺少设计稿：{SOURCE}")

    preview = Image.open(SOURCE).convert("RGB")
    ICON_DIR.mkdir(parents=True, exist_ok=True)
    SPLASH_DIR.mkdir(parents=True, exist_ok=True)

    icon = build_icon(preview)
    icon.save(ICON_DIR / f"runtrace-icon-{ICON_MASTER}.png", optimize=True)
    for name, size in ICON_SIZES.items():
        icon.resize((size, size), Image.LANCZOS).save(
            ICON_DIR / f"icon-{size}.png", optimize=True
        )

    splash_art = preview.crop(SPLASH_BOX).convert("RGB")
    for name, size in SPLASH_SIZES.items():
        cover_resize(splash_art, size).save(
            SPLASH_DIR / f"splash-{size[0]}x{size[1]}.png", optimize=True
        )

    print("icon master:", ICON_DIR / f"runtrace-icon-{ICON_MASTER}.png")
    for name, size in ICON_SIZES.items():
        print(f"icon {name}:", ICON_DIR / f"icon-{size}.png")
    for name, size in SPLASH_SIZES.items():
        mark = " (manifest)" if name in SPLASH_MANIFEST_SIZES else " (hi-res)"
        print(f"splash {name}{mark}:", SPLASH_DIR / f"splash-{size[0]}x{size[1]}.png")


if __name__ == "__main__":
    main()
