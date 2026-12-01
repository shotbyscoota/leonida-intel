"""Render the small Leonida map used behind /intel map previews.

Draws land, parks, sand, urban blocks and main roads from content/map/leonida.json
(the same traced shapes the live map uses) into dist/intel/leonida-mini.webp.
Run with the map venv (it has Pillow):
  %USERPROFILE%/tools/map-venv/Scripts/python.exe tools/intel/render-minimap.py
Only needed again when the map shapes change.
"""
import json
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "content" / "map" / "leonida.json"
OUT = ROOT / "dist" / "intel" / "leonida-mini.webp"
# crop to the island (map units) at PX pixels per unit; build.mjs uses the same numbers
X0, Y0, W, H, PX = 190, 195, 420, 585, 4

m = json.loads(SRC.read_text(encoding="utf-8"))
q = m.get("q", 40)


def ring_pts(ring):
    x, y = ring[0], ring[1]
    pts = [((x / q - X0) * PX, (y / q - Y0) * PX)]
    for i in range(2, len(ring) - 1, 2):
        x += ring[i]
        y += ring[i + 1]
        pts.append(((x / q - X0) * PX, (y / q - Y0) * PX))
    return pts


def polys(key):
    for poly in m.get(key) or []:
        rings = poly if poly and isinstance(poly[0], list) else [poly]
        for k, ring in enumerate(rings):
            if isinstance(ring, list) and len(ring) >= 6:
                yield k, ring_pts(ring)


img = Image.new("RGB", (W * PX, H * PX), (12, 24, 32))
d = ImageDraw.Draw(img)
for k, pts in polys("shallow"):
    d.polygon(pts, fill=(20, 52, 66))
for k, pts in polys("land"):
    d.polygon(pts, fill=(46, 56, 50) if k == 0 else (12, 24, 32))
for key, col in (("park", (40, 74, 54)), ("sand", (92, 82, 60)), ("urban", (68, 63, 78))):
    for k, pts in polys(key):
        d.polygon(pts, fill=col if k == 0 else (46, 56, 50))
roads = m.get("roads") or {}
for name, width, col in (("highway", 4, (128, 110, 98)), ("main", 3, (104, 92, 88))):
    for line in roads.get(name) or []:
        if isinstance(line, list) and len(line) >= 4:
            d.line(ring_pts(line), fill=col, width=width)
img.save(OUT, "WEBP", quality=72, method=6)
print(OUT, OUT.stat().st_size // 1024, "KB")
