"""Builds the Android launcher icon, notification icon and splash logo from the VidAud icon.

    python3 scripts/make-android-icons.py

Source: src-tauri/icons/icon.png (1024 px). Output goes into android/app/src/main/res.
"""
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src-tauri" / "icons" / "icon.png"
RES = ROOT / "android" / "app" / "src" / "main" / "res"

icon = Image.open(SRC).convert("RGBA")
NAVY = icon.getpixel((190, 520))[:3]           # the dark fill inside the icon
GLYPH = (245, 185, 815, 862)                    # play shape + arrow, tight box in the 1024 icon


def feathered(img: Image.Image, margin: int) -> Image.Image:
    """Fade the edges out so the crop melts into the background layer (no visible square)."""
    w, h = img.size
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rectangle((margin, margin, w - margin, h - margin), fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(margin / 2.2))
    out = img.copy()
    out.putalpha(ImageChops.multiply(img.getchannel("A"), mask))
    return out


# ---- adaptive launcher icon: navy background colour + the glyph in the middle
pad = 70
crop = icon.crop((GLYPH[0] - pad, GLYPH[1] - pad, GLYPH[2] + pad, GLYPH[3] + pad))
crop = feathered(crop, 48)
fg = Image.new("RGBA", (432, 432), (0, 0, 0, 0))                       # 108 dp at xxxhdpi
target_h = int(432 * 0.47 * crop.height / (GLYPH[3] - GLYPH[1]))        # glyph about 47% of the canvas high
scaled = crop.resize((round(crop.width * target_h / crop.height), target_h), Image.LANCZOS)
fg.alpha_composite(scaled, ((432 - scaled.width) // 2, (432 - scaled.height) // 2 + 4))
fg.save(RES / "drawable-nodpi" / "ic_launcher_foreground.png")

# ---- themed (monochrome) icon: bright shapes only
g = icon.crop(GLYPH).convert("RGB")
lum = g.convert("L").point(lambda v: 255 if v > 55 else 0).filter(ImageFilter.GaussianBlur(1.2))
mono_src = Image.new("RGBA", g.size, (255, 255, 255, 0))
mono_src.putalpha(lum)
mono = Image.new("RGBA", (432, 432), (0, 0, 0, 0))
mh = int(432 * 0.47)
m = mono_src.resize((round(mono_src.width * mh / mono_src.height), mh), Image.LANCZOS)
mono.alpha_composite(m, ((432 - m.width) // 2, (432 - m.height) // 2 + 4))
mono.save(RES / "drawable-nodpi" / "ic_launcher_monochrome.png")

# ---- notification icon (white on clear), five densities at 24 dp
for folder, px in (("mdpi", 24), ("hdpi", 36), ("xhdpi", 48), ("xxhdpi", 72)):
    side = px
    n = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    inner = side - max(2, side // 8)
    k = mono_src.resize((round(mono_src.width * inner / mono_src.height), inner), Image.LANCZOS)
    n.alpha_composite(k, ((side - k.width) // 2, (side - k.height) // 2))
    n.save(RES / f"drawable-{folder}" / "ic_stat.png")

# ---- splash logo: the whole icon
icon.resize((384, 384), Image.LANCZOS).save(RES / "drawable-nodpi" / "splash_logo.png")

(RES / "values" / "ic_launcher_background.xml").write_text(
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#%02X%02X%02X</color>\n</resources>\n' % NAVY
)
for name in ("ic_launcher", "ic_launcher_round"):
    (RES / "mipmap-anydpi-v26" / f"{name}.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
        '    <background android:drawable="@color/ic_launcher_background" />\n'
        '    <foreground android:drawable="@drawable/ic_launcher_foreground" />\n'
        '    <monochrome android:drawable="@drawable/ic_launcher_monochrome" />\n</adaptive-icon>\n'
    )

# ---- preview: how common launcher shapes will crop it
if len(sys.argv) > 1:
    bg = Image.new("RGBA", (432, 432), NAVY + (255,))
    full = Image.alpha_composite(bg, fg)
    sheet = Image.new("RGBA", (432 * 3 + 80, 432 + 40), (200, 205, 215, 255))
    shapes = []
    for i, kind in enumerate(("circle", "squircle", "rounded")):
        m = Image.new("L", (432, 432), 0)
        d = ImageDraw.Draw(m)
        box = (72, 72, 360, 360)  # the 72 dp window that launchers show
        if kind == "circle":
            d.ellipse(box, fill=255)
        elif kind == "squircle":
            d.rounded_rectangle(box, radius=110, fill=255)
        else:
            d.rounded_rectangle(box, radius=60, fill=255)
        tile = Image.new("RGBA", (432, 432), (0, 0, 0, 0))
        tile.paste(full, (0, 0), m)
        sheet.alpha_composite(tile, (20 + i * 452, 20))
    sheet.convert("RGB").save(sys.argv[1])
print("icons written to", RES)
