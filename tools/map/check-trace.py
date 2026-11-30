"""Draws the traced outlines on top of the in-game map tiles, to check a trace by eye.

    python tools/map/check-trace.py X Y [SIZE] [OUT.png]

X Y is the centre in map units (Open GTA 6 Map units; Downtown Vice City is about 492 516, Port
Gellhorn 309 386), SIZE the width in map units (default 16, 1 unit = 32 m). Reads
content/map/gtadb-trace.json and the tiles in local/sources/gtadb. Buildings: pink (darker roof shade)
or orange (lighter), streets: green outline, parks: blue outline. A good trace has every blue-grey
building filled and no fill on the elevated rail lines. Writes OUT.png (default
local/check-trace.png). Needs pillow.
"""
import json, os, sys
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
if len(sys.argv) < 3:
    sys.exit(__doc__)
X, Y = float(sys.argv[1]), float(sys.argv[2])
SIZE = float(sys.argv[3]) if len(sys.argv) > 3 else 16
OUT = sys.argv[4] if len(sys.argv) > 4 else os.path.join(ROOT, 'local', 'check-trace.png')
TILES = os.path.join(ROOT, 'local', 'sources', 'gtadb', 'maps', 'tiles', '6', 'day', '6')
PU = 64   # pixels per map unit at zoom 6

x0, y0 = (X - SIZE / 2) * PU, (Y - SIZE / 2) * PU
side = int(SIZE * PU)
tx0, ty0, tx1, ty1 = int(x0 // 256), int(y0 // 256), int((x0 + side) // 256), int((y0 + side) // 256)
img = Image.new('RGB', ((tx1 - tx0 + 1) * 256, (ty1 - ty0 + 1) * 256))
for ty in range(ty0, ty1 + 1):
    for tx in range(tx0, tx1 + 1):
        f = os.path.join(TILES, f'6,{ty},{tx}.jpg')
        if os.path.exists(f):
            img.paste(Image.open(f).convert('RGB'), ((tx - tx0) * 256, (ty - ty0) * 256))
img = img.convert('RGBA')
over = Image.new('RGBA', img.size, (0, 0, 0, 0))
d = ImageDraw.Draw(over)
T = json.load(open(os.path.join(ROOT, 'content', 'map', 'gtadb-trace.json'), encoding='utf8'))
Q = T['q']


def ring(e):
    x = y = 0
    pts = []
    for i in range(0, len(e), 2):
        x += e[i]; y += e[i + 1]
        pts.append((x / Q * PU - tx0 * 256, y / Q * PU - ty0 * 256))
    return pts


def near(pts):
    return any(-50 < px < img.size[0] + 50 and -50 < py < img.size[1] + 50 for px, py in pts[:: max(1, len(pts) // 8)])


for rings in T['road']:
    pts = ring(rings[0])
    if near(pts):
        for r in rings:
            d.polygon(ring(r), outline=(0, 160, 0, 255))
for rings in T.get('park', []):
    pts = ring(rings[0])
    if near(pts):
        d.polygon(pts, outline=(0, 90, 255, 255), width=3)
for dark, rings in T['bld']:
    pts = ring(rings[0])
    if near(pts):
        d.polygon(pts, fill=(255, 0, 80, 70) if dark else (255, 140, 0, 70), outline=(220, 0, 60, 255))
ox, oy = int(x0 - tx0 * 256), int(y0 - ty0 * 256)
Image.alpha_composite(img, over).convert('RGB').crop((ox, oy, ox + side, oy + side)).save(OUT)
print('wrote', OUT)
