"""Generate RadioDock's Windows icon assets from simple vector shapes.

Requires Pillow. The generated PNG and ICO are committed, so building the app
does not depend on this script or on Python image libraries.
"""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

OUT = Path(__file__).parent / "res"
OUT.mkdir(exist_ok=True)
S = 4
SIZE = 512 * S


def box(*coords):
    return tuple(round(value * S) for value in coords)


def width(value):
    return round(value * S)


art = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))

# A restrained glow adds depth without muddying the small taskbar icon.
glow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
g = ImageDraw.Draw(glow)
g.ellipse(box(250, 30, 520, 300), fill=(20, 174, 221, 115))
glow = glow.filter(ImageFilter.GaussianBlur(width(80)))

panel = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
p = ImageDraw.Draw(panel)
p.rounded_rectangle(box(12, 12, 500, 500), radius=width(110), fill=(11, 19, 27, 255))
panel.alpha_composite(glow)
mask = Image.new("L", (SIZE, SIZE), 0)
ImageDraw.Draw(mask).rounded_rectangle(box(12, 12, 500, 500), radius=width(110), fill=255)
panel.putalpha(mask)
art.alpha_composite(panel)

d = ImageDraw.Draw(art)
d.rounded_rectangle(box(18, 18, 494, 494), radius=width(104), outline=(66, 118, 137, 110), width=width(3))

# Antenna and top dial.
d.line(box(211, 90, 211, 158), fill=(111, 224, 251, 255), width=width(20))
d.ellipse(box(201, 80, 221, 100), fill=(111, 224, 251, 255))
d.rounded_rectangle(box(276, 136, 314, 162), radius=width(10), fill=(105, 203, 230, 255))

# A single strong radio outline stays legible even at 16 pixels.
d.rounded_rectangle(box(151, 149, 351, 385), radius=width(43), fill=(20, 37, 49, 255), outline=(102, 218, 249, 255), width=width(10))
d.rounded_rectangle(box(180, 195, 322, 268), radius=width(13), fill=(6, 18, 27, 255), outline=(191, 241, 252, 255), width=width(5))

# The waveform is the one bright detail inside the display.
wave = [(195, 234), (218, 234), (234, 215), (250, 250), (267, 230), (306, 230)]
d.line([box(x, y) for x, y in wave], fill=(64, 210, 250, 255), width=width(8), joint="curve")
for x, y in [wave[0], wave[-1]]:
    d.ellipse(box(x - 4, y - 4, x + 4, y + 4), fill=(64, 210, 250, 255))

# Minimal controls and a low dock cradle complete the silhouette.
for x in (208, 294):
    d.ellipse(box(x - 10, 310, x + 10, 330), fill=(200, 241, 250, 255))
d.rounded_rectangle(box(217, 347, 285, 354), radius=width(3), fill=(101, 191, 215, 255))
d.rounded_rectangle(box(128, 407, 374, 431), radius=width(12), fill=(31, 70, 88, 255), outline=(111, 221, 248, 255), width=width(5))

icon = art.resize((512, 512), Image.Resampling.LANCZOS)
icon.save(OUT / "icon.png", optimize=True)
icon.save(OUT / "icon.ico", format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("Wrote build/res/icon.png and build/res/icon.ico")
