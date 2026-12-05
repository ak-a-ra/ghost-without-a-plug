#!/usr/bin/env python3
"""Produce health bar frame + fill PNGs from the raw NIM frame generation.

- Frame: crop the bar outline band, key background to transparent, resize to 300x24.
- Fill: same outer size (300x24), solid bar color with rounded corners, transparent
  background, no stroke (works at any percentage).
- Verify: RGBA, transparent corners, exact 300x24, no opaque pixel at final border.
"""
from PIL import Image, ImageOps, ImageDraw
import os

RAW = "bar-frame-raw.jpg"
OUT_DIR = "."
W, H = 300, 24   # final health bar size
KEY = (231, 238, 246)   # sampled sheet background
KEY_TOL = 24

os.makedirs(OUT_DIR, exist_ok=True)

# ---- crop the frame band (found via ink profile: x 60..965, y 480..558) ----
img = Image.open(RAW).convert("RGB")
band = img.crop((60, 480, 965, 558)).convert("RGB")
print(f"Band crop: {band.size}")

# key background -> alpha
bw, bh = band.size
bpx = band.load()
alpha = bytearray(bw * bh)
for y in range(bh):
    base = y * bw
    for x in range(bw):
        r, g, b = bpx[x, y]
        d = ((r - KEY[0]) ** 2 + (g - KEY[1]) ** 2 + (b - KEY[2]) ** 2) ** 0.5
        alpha[base + x] = int(max(0, min(255, (d - KEY_TOL) * 255 / 22.0)))
bands = band.split()
frame_rgba = Image.merge("RGBA", (bands[0], bands[1], bands[2],
                                  Image.frombytes("L", (bw, bh), bytes(alpha))))

# ---- frame: resize band to 300x24 ----
frame = frame_rgba.resize((W, H), Image.LANCZOS)
frame.save(os.path.join(OUT_DIR, "bar-frame.png"))
print("wrote bar-frame.png", frame.size, frame.mode)

# ---- fill: solid bar color with rounded corners, transparent bg, no stroke ----
# pick the frame's dominant ink color as the fill color
from collections import Counter
cnt = Counter()
fpx = frame_rgba.load()
fa = bytes(alpha)
for y in range(bh):
    base = y * bw
    for x in range(bw):
        if fa[base + x] > 128:
            r, g, b = fpx[x, y][:3]
            cnt[(r, g, b)] += 1
fill_color = cnt.most_common(1)[0][0] if cnt else (90, 140, 170)
print("fill color (dominant ink):", fill_color)

# fill inset by INSET px so at 100% it sits inside the frame stroke, not
# colliding with the outer border when composited over bar-frame.png.
INSET = 4
fw, fh = W - 2 * INSET, H - 2 * INSET
fill = Image.new("RGBA", (W, H), (0, 0, 0, 0))
d = ImageDraw.Draw(fill)
d.rounded_rectangle([INSET, INSET, INSET + fw - 1, INSET + fh - 1], radius=4,
                    fill=(*fill_color, 255))
fill.save(os.path.join(OUT_DIR, "bar-fill.png"))
print("wrote bar-fill.png", fill.size, fill.mode, "inset", INSET)

# ---- verification ----
for name in ("bar-frame.png", "bar-fill.png"):
    im = Image.open(os.path.join(OUT_DIR, name))
    px = im.load()
    corners = [px[0, 0][3], px[W - 1, 0][3], px[0, H - 1][3], px[W - 1, H - 1][3]]
    border_opaque = 0
    for x in range(W):
        border_opaque += (px[x, 0][3] > 128) + (px[x, H - 1][3] > 128)
    for y in range(H):
        border_opaque += (px[0, y][3] > 128) + (px[W - 1, y][3] > 128)
    n_opq = sum(1 for y in range(H) for x in range(W) if px[x, y][3] > 128)
    print(f"VERIFY {name}: mode={im.mode} size={im.size} corners_alpha={corners} "
          f"border_opaque_px={border_opaque} total_opaque={n_opq}")
