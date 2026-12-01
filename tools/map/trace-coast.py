"""Traces Leonida's coastline (land and water) from GTADB.ORG's in-game map tiles into
content/map/gtadb-coast.json, which tools/map/import-leonida.py then uses for the map's land.

    python tools/map/trace-coast.py [GTADB checkout with SHA.txt] [x0 y0 x1 y1]

The folder defaults to local/sources/gtadb (local/ is not in git): the same pinned, sparse copy of
maps/tiles/6/day/6 that tools/map/trace-gtadb.py reads (see its notes for how to fetch it). The map art
in the tiles is Rockstar Games'. We do not copy the pictures: we trace the outline of the water and draw
it in our own style. Optional x0 y0 x1 y1 (map units) traces just that window into
gtadb-coast.window.json, for trying a change. Needs numpy, shapely and opencv-python-headless.

Why: the Open GTA 6 Map coastline is hand-drawn. The audit of 30 Nov 2026 found it missing the two
residential islands in the bay east of Downtown Vice City (their houses stood in the water), drawing
lens-shaped "lakes" on dry hills, and filling channels the game shows as water.

How: water is the map's blue (sea, shallows, rivers, lakes, ponds); everything else is land. Worked at
16 px per map unit (2 m per pixel). Bridges, causeways, piers and elevated lines over the water are drawn
in road or building colours, so land under about 26 m across that is not natural ground (grass, scrub,
sand) is given back to the water; thin natural ground (a sandbar, a mangrove spit) stays. Ponds under
about 150 m2 (pools) and specks of land under about 50 m2 are left out.
"""
import json, os, sys
import numpy as np, cv2
from shapely.geometry import Polygon
from shapely.validation import make_valid

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
ARGS = sys.argv[1:]
GT = ARGS[0] if len(ARGS) in (1, 5) else os.path.join(ROOT, 'local', 'sources', 'gtadb')
WIN = [float(v) for v in ARGS[-4:]] if len(ARGS) in (4, 5) else None
OUT = os.path.join(ROOT, 'content', 'map', 'gtadb-coast.window.json' if WIN else 'gtadb-coast.json')
TILES = os.path.join(GT, 'maps', 'tiles', '6', 'day', '6')
SHA = open(os.path.join(GT, 'SHA.txt')).read().strip()
TU = 4             # map units per tile
S = 64             # pixels per tile here (a quarter of the tile's 256): 16 px per map unit
PX = S / TU
Q = 50             # stored as integers in 1/50 unit (0.64 m), delta-encoded per ring
MIN_LAND = 0.05    # map units squared (about 50 m2)
MIN_POND = 0.15    # about 150 m2
EPS = 0.8          # outline simplification, pixels (about 1.6 m)

have = {}
for f in os.listdir(TILES):
    if f.endswith('.jpg'):
        z, y, x = f[:-4].split(',')
        have[(int(x), int(y))] = f
tx0, tx1 = min(k[0] for k in have), max(k[0] for k in have) + 1
ty0, ty1 = min(k[1] for k in have), max(k[1] for k in have) + 1
if WIN:
    tx0, ty0 = max(tx0, int(WIN[0] // TU) - 1), max(ty0, int(WIN[1] // TU) - 1)
    tx1, ty1 = min(tx1, int(-(-WIN[2] // TU)) + 1), min(ty1, int(-(-WIN[3] // TU)) + 1)
W, H = (tx1 - tx0) * S, (ty1 - ty0) * S
print('tiles', len(have), 'window x', tx0, tx1, 'y', ty0, ty1, 'grid', W, H, flush=True)

# Missing tiles are open sea (the set covers the whole island and a margin of sea round it).
water = np.full((H, W), 255, np.uint8)
natural = np.zeros((H, W), np.uint8)
for (x, y), f in have.items():
    if not (tx0 <= x < tx1 and ty0 <= y < ty1):
        continue
    im = cv2.imread(os.path.join(TILES, f)).astype(np.int16)
    b, g, r = im[:, :, 0], im[:, :, 1], im[:, :, 2]
    wm = (b > g) & (b - r >= 70) & (r < 130)                       # every blue of the sea, shallows, rivers and ponds
    nm = ((g - r >= 20) & (g > b)) | ((r >= 170) & (r - b >= 30) & (g - b >= 25))   # grass and scrub, or sand
    oy, ox = (y - ty0) * S, (x - tx0) * S
    water[oy:oy + S, ox:ox + S] = cv2.resize(wm.astype(np.uint8) * 255, (S, S), interpolation=cv2.INTER_AREA)
    natural[oy:oy + S, ox:ox + S] = cv2.resize(nm.astype(np.uint8) * 255, (S, S), interpolation=cv2.INTER_AREA)
land = np.where(water >= 128, 0, 255).astype(np.uint8)
del water
# Thin land (under about 26 m across) that is not grass, scrub or sand: bridges, causeways, piers,
# elevated lines. It goes back to the water.
wide = cv2.morphologyEx(land, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13)))
nat = cv2.dilate(np.where(natural >= 128, 255, 0).astype(np.uint8), np.ones((3, 3), np.uint8))
del natural
thin_built = (land > 0) & (wide == 0) & (nat == 0)
print('thin built-over-water pixels removed', int(thin_built.sum()), flush=True)
land[thin_built] = 0
del wide, nat, thin_built
land = cv2.morphologyEx(land, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))   # single stray pixels


def enc(coords):
    pts = [(round(x * Q), round(y * Q)) for x, y in coords]
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts = pts[:-1]
    out, px, py = [], 0, 0
    for x, y in pts:
        if out and x == px and y == py:
            continue
        out += [x - px, y - py]
        px, py = x, y
    return out


def polys(g):
    """The polygons in a geometry, also inside nested collections: make_valid can hand back the
    mainland as a MultiPolygon inside a GeometryCollection, and skipping that dropped the whole island."""
    if g.is_empty:
        return []
    if g.geom_type == 'Polygon':
        return [g]
    return [q for p in getattr(g, 'geoms', []) for q in polys(p)]


cs, hier = cv2.findContours(land, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
del land
hier = hier[0] if hier is not None else []
tr = lambda a: [((tx0 * S + x + 0.5) / PX, (ty0 * S + y + 0.5) / PX) for x, y in a]
out, ponds = [], 0
for i, c in enumerate(cs):
    if hier[i][3] != -1 or cv2.contourArea(c) < MIN_LAND * PX * PX:
        continue
    outer = cv2.approxPolyDP(c, EPS, True).reshape(-1, 2)
    if len(outer) < 3:
        continue
    holes, j = [], hier[i][2]
    while j != -1:
        if cv2.contourArea(cs[j]) >= MIN_POND * PX * PX:
            h = cv2.approxPolyDP(cs[j], EPS, True).reshape(-1, 2)
            if len(h) >= 3:
                holes.append(h)
        j = hier[j][0]
    ponds += len(holes)
    p = Polygon(tr(outer), [tr(h) for h in holes])
    if not p.is_valid:
        p = make_valid(p)
    for q in polys(p):
        if q.area >= MIN_LAND:
            out.append([enc(q.exterior.coords)] + [enc(h.coords) for h in q.interiors])

res = {
    'source': f'GTA VI Map Tiles (CC BY 4.0), GTADB.ORG, https://map.gtadb.org, repo https://github.com/rolux/gtadb.org at commit {SHA}, maps/tiles/6/day/6. Map art (c) Rockstar Games.',
    'changes': 'Coastline, rivers, lakes and ponds traced from the zoom-6 tiles at 2 m per pixel (water colour mask; bridges, piers and elevated lines over the water removed; simplified to about 1.6 m); no pictures copied.',
    'units': 'Open GTA 6 Map units (0-1024, y down, 1 unit = 32 m); stored x50, delta-encoded per ring',
    'q': Q, 'land': out,
}
text = json.dumps(res, separators=(',', ':'))
open(OUT, 'w', encoding='utf8').write(text)
print('wrote', OUT, len(text) // 1024, 'KB, land pieces', len(out), 'lakes and ponds', ponds)
