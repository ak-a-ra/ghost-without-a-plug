# UI Asset Manifest — Ghost Without a Plug

## Style contract (applies to every asset in this set)

| Property | Value |
|---|---|
| Treatment | All outlined (no filled tiles mixed into outlined set) |
| Stroke weight | Uniform across the set |
| Palette family | Slate/steel (#2d3436 body, #8c9ea8 frame) |
| Background | Transparent (keyed from generated flat background) |
| Padding | Icons: uniform ~6% then centred on 64×64 canvas |
| Canvas size | Icons 64×64; bar 300×24; button 200×48 |
| State geometry (buttons) | Bit-identical alpha mask across normal/hover/pressed |
| Text | None baked in anywhere |

## Spec checklist

- [x] 8 icons: sword, shield, potion, key, coin, map, heart, settings
- [x] Each icon isolated on transparent alpha, tight bounds + uniform padding
- [x] Each icon 64×64 RGBA, corners transparent
- [x] No icon touches sheet border (segmented from grid cells)
- [x] Health bar frame + fill, 300×24 RGBA, fill inset 4px inside frame
- [x] Button normal/hover/pressed, 200×48 RGBA, identical alpha masks
- [x] Overlay-compare: outlines coincide across button states
- [x] Component count == expected count; nothing clipped

## Deviations from defaults (consciously accepted)

| Default | What happened | Why |
|---|---|---|
| Key background #2d3436 slate | Generated sheets came out light gray-blue (#e7eeec / #e7eef6) | NIM FLUX 3 did not honor requested bg color; keyed out anyway to transparency |
| NIM cannot edit existing images | Button hover/pressed built compositionally with Pillow (shared alpha mask) | Guarantees the ui-icons.md freeze-list (identical geometry across states) |
| No image editing | bar-fill drawn procedurally (dominant ink color from frame) | NIM has no editing; procedurally consistent with frame color |

## File layout

- `public/assets/ui/icons/icons/*.png` — 8 isolated icon PNGs (sword, shield, potion, key, coin, map, heart, settings)
- `public/assets/ui/buttons/button-normal.png` / `button-hover.png` / `button-pressed.png`
- `public/assets/ui/bars/bar-frame.png` / `bar-fill.png`
- `public/assets/ui/MANIFEST.md` — this file

## Source

- Generated via NVIDIA NIM FLUX 3 Image Klein (`https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux-3-image-klein`), key `NVIDIA_API_KEY`.
- Button hover/pressed are Pillow compositions of button-normal (shared alpha mask), not NIM edits.
