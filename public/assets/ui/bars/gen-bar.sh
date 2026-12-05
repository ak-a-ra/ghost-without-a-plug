#!/bin/sh
curl -s -w "\nHTTP_CODE:%{http_code}\n" -X POST "https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux-3-image-klein" \
  -H "Authorization: Bearer $NVIDIA_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  -d '{
    "prompt": "A single horizontal game health bar outline frame on a flat single-color light gray-blue background, isolated, centered horizontally, no text, no lettering, no ground scene, no cast shadow. The frame is an empty rectangle outline with slightly rounded corners, uniform thin slate/steel stroke, transparent interior, clean silhouette. Even soft lighting, no baked shadows. Suitable as a 9-slice bar frame with ornament in corners.",
    "width": 1024,
    "height": 1024,
    "steps": 50,
    "samples": 1,
    "cfg_scale": 3.5
  }' --max-time 180 -o bar-frame-response.json
