"""Draws the picture at the top of the Windows installer (header.bmp).

    python3 scripts/make-installer-art.py

Output: src-tauri/installer/header.bmp (150 x 57, 24-bit, the size the installer expects). The colour behind it
matches the installer's dark header (080B14), so the picture melts into it.
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src-tauri" / "installer" / "header.bmp"
BG, WHITE, BLUE = (8, 11, 20), (245, 247, 255), (88, 152, 248)
FONT = "/usr/share/fonts/truetype/google-fonts/Poppins-Bold.ttf"

SCALE = 4  # drawn large, then shrunk, for smooth edges
W, H = 150 * SCALE, 57 * SCALE
img = Image.new("RGB", (W, H), BG)
draw = ImageDraw.Draw(img)

icon = Image.open(ROOT / "src-tauri" / "icons" / "icon.png").convert("RGBA").resize((38 * SCALE, 38 * SCALE), Image.LANCZOS)
img.paste(icon, (12 * SCALE, 9 * SCALE), icon)

font = ImageFont.truetype(FONT, 19 * SCALE)
x, y = 56 * SCALE, 11 * SCALE
draw.text((x, y), "Vid", font=font, fill=WHITE)
x += draw.textlength("Vid", font=font)
draw.text((x, y), "Aud", font=font, fill=BLUE)
small = ImageFont.truetype(FONT, 8 * SCALE)
draw.text((56 * SCALE, 36 * SCALE), "by KS", font=small, fill=(139, 149, 179))

OUT.parent.mkdir(parents=True, exist_ok=True)
img.resize((150, 57), Image.LANCZOS).save(OUT, format="BMP")
print("saved", OUT, Image.open(OUT).size, Image.open(OUT).mode)
