#!/bin/sh
curl -s -w "\nHTTP_CODE:%{http_code}\n" -X POST "https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux-3-image-klein" \
  -H "Authorization: Bearer $NVIDIA_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  -d '{
    "prompt": "A tidy two-row four-column grid of eight game HUD icon cells on a flat single-color slate-gray background (#2d3436), equal-sized cells separated by clear slate-gray gaps so no icons touch, all outlined style with uniform thin stroke weight, no filled tiles, no solid fills mixed in. Each icon is isolated in its own cell with uniform slate padding around it, centered, clean silhouette. Row one left to right: a sword pointing up-right, a round shield, a potion bottle with cork, an old-fashioned key. Row two left to right: a round coin, a folded map, a heart, a gear cog for settings. Muted slate/steel palette with one accent tint per icon. Outlined line-art look, no text, no lettering, no ground scene, no cast shadow, even soft lighting, no baked shadows. Suitable for segmentation into isolated icons.",
    "width": 1344,
    "height": 768,
    "steps": 50,
    "samples": 1,
    "cfg_scale": 3.5
  }' --max-time 180 -o icon-sheet-response.json
