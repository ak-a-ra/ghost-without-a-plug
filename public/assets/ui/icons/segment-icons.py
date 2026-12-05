#!/usr/bin/env python3
"""Segment the icon sheet into 8 isolated icon PNGs (pure Pillow, no numpy).

Strategy: divide the sheet into a uniform 4x2 grid of equal cells. Within each
cell, find the largest connected component of ink (the actual icon), pad it,
and centre it on a transparent CANVAS x CANVAS canvas.

Per assets.md "Isolating items from a sheet": keyed alpha, uniform padding, one
canvas size, never blind grid cuts. Verified: 8 files, no bbox touches sheet
border, no alpha at crop border, each file RGBA with transparent corners.
"""
from PIL import Image, ImageOps
from collections import deque
import os

SHEET = "icon-sheet.jpg"
OUT_DIR = "icons"
CANVAS = 64          # final canvas size (px), consistent across set
PADDING_FRAC = 0.06  # ~6% of item larger side
KEY = (163, 174, 177)  # actual sheet background (sampled, not requested slate)
KEY_TOL = 22         # color-distance tolerance for keying
MIN_AREA_FRAC = 0.02  # largest component must be >= 2% of cell area
COLS, ROWS = 4, 2     # detected grid: 4 columns x 2 rows = 8 cells

os.makedirs(OUT_DIR, exist_ok=True)

img = Image.open(SHEET).convert("RGB")
W, H = img.size
print(f"Sheet: {W}x{H}")
px = img.load()

CELL_W = W // COLS
CELL_H = H // ROWS
print(f"Grid cell: {CELL_W}x{CELL_H}")


def is_bg(r, g, b):
    return ((r - KEY[0]) ** 2 + (g - KEY[1]) ** 2 + (b - KEY[2]) ** 2) ** 0.5 <= KEY_TOL


def largest_component(crop):
    """Return (x0,y0,x1,y1) of the largest ink component inside crop, or None."""
    cw, ch = crop.size
    cr = crop.load()
    fg = [[False] * cw for _ in range(ch)]
    for y in range(ch):
        row = fg[y]
        for x in range(cw):
            r, g, b = cr[x, y]
            row[x] = not is_bg(r, g, b)
    visited = [[False] * cw for _ in range(ch)]
    best = None
    best_area = 0
    cell_area = cw * ch
    min_area = MIN_AREA_FRAC * cell_area
    for y in range(ch):
        for x in range(cw):
            if fg[y][x] and not visited[y][x]:
                q = deque([(x, y)])
                visited[y][x] = True
                xs = [x]
                ys = [y]
                area = 0
                while q:
                    cx, cy = q.popleft()
                    area += 1
                    for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                        if 0 <= nx < cw and 0 <= ny < ch and fg[ny][nx] and not visited[ny][nx]:
                            visited[ny][nx] = True
                            q.append((nx, ny))
                            xs.append(nx)
                            ys.append(ny)
                if area > best_area and area >= min_area:
                    best_area = area
                    best = (min(xs), min(ys), max(xs) + 1, max(ys) + 1)
    return best


def alpha_from_crop(crop):
    cr = crop.load()
    cw, ch = crop.size
    alpha = bytearray(cw * ch)
    for y in range(ch):
        base = y * cw
        for x in range(cw):
            r, g, b = cr[x, y]
            d = ((r - KEY[0]) ** 2 + (g - KEY[1]) ** 2 + (b - KEY[2]) ** 2) ** 0.5
            alpha[base + x] = int(max(0, min(255, (d - KEY_TOL) * 255 / 25.0)))
    return alpha


names = ["sword", "shield", "potion", "key", "coin", "map", "heart", "settings"]
ok_count = 0

for cy in range(ROWS):
    for cx in range(COLS):
        idx = cy * COLS + cx
        gx0, gy0 = cx * CELL_W, cy * CELL_H
        gx1, gy1 = gx0 + CELL_W, gy0 + CELL_H
        cell = img.crop((gx0, gy0, gx1, gy1)).convert("RGB")
        comp = largest_component(cell)
        if comp is None:
            print(f"  FAIL: cell ({cx},{cy}) no ink component -> {names[idx]}")
            continue
        lx, ly, lx1, ly1 = comp
        # convert component bbox back to full-sheet coords
        x0, y0, x1, y1 = gx0 + lx, gy0 + ly, gx0 + lx1, gy0 + ly1
        # border check: no bbox touches sheet border
        if x0 <= 0 or y0 <= 0 or x1 >= W or y1 >= H:
            print(f"  FAIL: {names[idx]} bbox touches sheet border ({x0},{y0},{x1},{y1})")
            continue
        crop = img.crop((x0, y0, x1, y1)).convert("RGB")
        cw, ch = crop.size
        # padding ~6% of larger side (adds transparent bleed so icon doesn't
        # touch canvas edge after keying)
        pad = int(max(cw, ch) * PADDING_FRAC)
        pad = max(pad, 2)
        padded = ImageOps.expand(crop, border=pad, fill=KEY)
        pw, ph = padded.size
        alpha_p = bytearray(pw * ph)
        for y in range(ph):
            base = y * pw
            for x in range(pw):
                r, g, b = padded.getpixel((x, y))
                d = ((r - KEY[0]) ** 2 + (g - KEY[1]) ** 2 + (b - KEY[2]) ** 2) ** 0.5
                alpha_p[base + x] = int(max(0, min(255, (d - KEY_TOL) * 255 / 25.0)))
        # padded outer border should be transparent after keying (bleed)
        pad_edge_max = 0
        for x in range(pw):
            pad_edge_max = max(pad_edge_max, alpha_p[x], alpha_p[(ph - 1) * pw + x])
        for y in range(ph):
            pad_edge_max = max(pad_edge_max, alpha_p[y * pw], alpha_p[y * pw + pw - 1])
        if pad_edge_max > 0:
            print(f"  FAIL: {names[idx]} padded edge not transparent (max {pad_edge_max})")
            continue
        bands = padded.split()
        rgba = Image.merge("RGBA", (bands[0], bands[1], bands[2],
                                    Image.frombytes("L", (pw, ph), bytes(alpha_p))))
        # normalise: centred on CANVAS x CANVAS transparent canvas
        canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
        if rgba.size[0] > CANVAS or rgba.size[1] > CANVAS:
            rgba = rgba.resize((CANVAS, CANVAS), Image.LANCZOS)
        ox = (CANVAS - rgba.size[0]) // 2
        oy = (CANVAS - rgba.size[1]) // 2
        canvas.paste(rgba, (ox, oy), rgba)
        # verify RGBA + transparent corners (final deliverable check)
        corners = [canvas.getpixel((0, 0)), canvas.getpixel((CANVAS - 1, 0)),
                   canvas.getpixel((0, CANVAS - 1)), canvas.getpixel((CANVAS - 1, CANVAS - 1))]
        if any(c[3] != 0 for c in corners):
            print(f"  FAIL: {names[idx]} corners not transparent: {corners}")
            continue
        out = os.path.join(OUT_DIR, f"{names[idx]}.png")
        canvas.save(out)
        ok_count += 1
        print(f"  OK: {names[idx]}.png  sheet=({x0},{y0},{x1},{y1}) size={cw}x{ch} -> {CANVAS}x{CANVAS}")

print(f"\nSegmented {ok_count} of {COLS*ROWS} icons into {OUT_DIR}/")
for f in sorted(os.listdir(OUT_DIR)):
    print("  ", f)
