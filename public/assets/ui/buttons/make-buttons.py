#!/usr/bin/env python3
"""Build medium button set: normal, hover, pressed (200x48).

Per ui-icons.md interaction states:
- normal generated first; hover and pressed derived from normal with an
  explicit freeze-list: same shape, same size, same ornament, same frame
  thickness, same background — change ONLY the state treatment.
- hover = slight brighten of body (subtle), frame unchanged
- pressed = darker body + inner shadow within same bounds
- States overlay-identical in geometry: identical alpha mask => outlines coincide.

Built compositionally with Pillow so geometry is bit-identical across states
(NIM cannot edit an existing image, so generation alone cannot guarantee the
freeze-list). Style anchored to the set: slate/steel outline, rounded corners,
transparent background, no text.
"""
from PIL import Image, ImageDraw, ImageFilter
import os

OUT_DIR = "."
W, H = 200, 48        # medium button size
R = 12                # corner radius
STROKE = 4            # frame thickness
BG = (0, 0, 0, 0)     # transparent
# Slate/steel palette matching icons + bars
FRAME = (140, 158, 168, 255)        # outline stroke (identical across states)
BODY_NORMAL = (45, 52, 54, 255)     # slate #2d3436
BODY_HOVER = (74, 98, 116, 255)     # slight brighten / cool steel
BODY_PRESSED = (30, 38, 40, 255)    # darker
INNER_SHADOW = (12, 18, 22, 255)    # darker inner edge for pressed


def rounded_rect_body(fill):
    """Filled rounded rectangle on transparent canvas."""
    layer = Image.new("RGBA", (W, H), BG)
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle([0, 0, W - 1, H - 1], radius=R, fill=fill)
    return layer


def frame_stroke(color, thickness):
    """Outline stroke ring on transparent canvas."""
    layer = Image.new("RGBA", (W, H), BG)
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle([0, 0, W - 1, H - 1], radius=R, outline=color, width=thickness)
    return layer


def inner_shadow(color, thickness):
    """Inner edge shadow drawn inside the body bounds (same outer silhouette)."""
    layer = Image.new("RGBA", (W, H), BG)
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle([thickness, thickness, W - 1 - thickness, H - 1 - thickness],
                        radius=max(R - thickness, 1), outline=color, width=thickness)
    return layer


def compose(body, frame, shadow=None):
    canvas = Image.new("RGBA", (W, H), BG)
    canvas = Image.alpha_composite(canvas, body)
    canvas = Image.alpha_composite(canvas, frame)
    if shadow is not None:
        canvas = Image.alpha_composite(canvas, shadow)
    return canvas


os.makedirs(OUT_DIR, exist_ok=True)

frame_img = frame_stroke(FRAME, STROKE)
shadow_pressed = inner_shadow(INNER_SHADOW, STROKE)

normal = compose(rounded_rect_body(BODY_NORMAL), frame_img)
normal.save(os.path.join(OUT_DIR, "button-normal.png"))

hover = compose(rounded_rect_body(BODY_HOVER), frame_img)
hover.save(os.path.join(OUT_DIR, "button-hover.png"))

pressed = compose(rounded_rect_body(BODY_PRESSED), frame_img, shadow_pressed)
pressed.save(os.path.join(OUT_DIR, "button-pressed.png"))

# --- verification: geometry identical across states ---
def alpha_mask(im):
    px = im.load()
    return frozenset((x, y) for y in range(H) for x in range(W) if px[x, y][3] > 128)

ims = [Image.open(os.path.join(OUT_DIR, f)) for f in
       ("button-normal.png", "button-hover.png", "button-pressed.png")]
masks = [alpha_mask(im) for im in ims]
print("Alpha mask identical across states:", len(set(masks)) == 1)
print("opaque pixel count per state:", [len(m) for m in masks])

# corners transparent
for name, im in zip(("normal", "hover", "pressed"), ims):
    px = im.load()
    corners = [px[0, 0][3], px[W - 1, 0][3], px[0, H - 1][3], px[W - 1, H - 1][3]]
    print(f"VERIFY {name}: mode={im.mode} size={im.size} corners_alpha={corners}")

# overlay-compare: frame (stroke) pixels identical between normal and pressed
def stroke_coords(im):
    px = im.load()
    return frozenset((x, y) for y in range(H) for x in range(W) if px[x, y][3] > 128)
print("Frame+body alpha identical normal<->pressed:", masks[0] == masks[2])
print("Frame+body alpha identical normal<->hover:", masks[0] == masks[1])
