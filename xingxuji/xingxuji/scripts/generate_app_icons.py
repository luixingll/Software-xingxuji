from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
SIZE = 1024
BACKGROUND = "#2b233d"
INK = "#f1edf6"
RES = ROOT / "android/app/src/main/res"


def save(image, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, optimize=True)


def main():
    mark = Image.new("RGBA", (SIZE, SIZE))
    ImageDraw.Draw(mark).ellipse((216, 360, 808, 658), outline="#b1a0ce", width=24)
    mark = mark.rotate(29, resample=Image.Resampling.BICUBIC)
    draw = ImageDraw.Draw(mark)
    draw.polygon([(512, 274), (560, 465), (706, 512), (560, 558), (512, 737),
                  (467, 558), (318, 512), (467, 465)], fill=INK)
    draw.ellipse((672, 325, 730, 383), fill="#f3cfa4")
    draw.ellipse((293, 658, 327, 692), fill=INK)

    app = Image.new("RGBA", mark.size, BACKGROUND)
    app.alpha_composite(mark)
    save(app.convert("RGB"), ROOT / "scripts/assets/xingxuji-icon.png")
    ios = ROOT / "ios/App/App/Assets.xcassets/AppIcon.appiconset"
    save(app.convert("RGB"), ios / "AppIcon-512@2x.png")

    mask = Image.new("L", app.size)
    ImageDraw.Draw(mask).ellipse((1, 1, SIZE - 2, SIZE - 2), fill=255)
    circle = app.copy()
    circle.putalpha(mask)
    foreground = Image.new("RGBA", mark.size)
    edge = 790
    offset = (SIZE - edge) // 2
    foreground.alpha_composite(mark.resize((edge, edge), Image.Resampling.LANCZOS), (offset, offset))

    densities = {"mdpi": (48, 108), "hdpi": (72, 162), "xhdpi": (96, 216),
                 "xxhdpi": (144, 324), "xxxhdpi": (192, 432)}
    for density, (legacy, adaptive) in densities.items():
        directory = RES / ("mipmap-" + density)
        for name, icon, size in [("ic_launcher.png", app, legacy),
                                  ("ic_launcher_round.png", circle, legacy),
                                  ("ic_launcher_foreground.png", foreground, adaptive)]:
            save(icon.resize((size, size), Image.Resampling.LANCZOS), directory / name)


if __name__ == "__main__":
    main()
