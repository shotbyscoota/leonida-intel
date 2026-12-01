"""Traces Leonida's buildings and road surfaces from GTADB.ORG's in-game map tiles into
content/map/gtadb-trace.json, which tools/map/import-leonida.py then uses for the map's buildings.

    python tools/map/trace-gtadb.py [GTADB checkout with SHA.txt] [Open GTA 6 Map data folder] [x0 y0 x1 y1]

The folders default to local/sources/gtadb and local/sources/open-gta6-map (local/ is not in git).

The tiles are GTADB.ORG's "GTA VI Map Tiles" (CC BY 4.0, https://map.gtadb.org; repo
https://github.com/rolux/gtadb.org, maps/tiles/6/day/6/6,<y>,<x>.jpg: zoom 6, 256 px, 2 px per metre,
64 px per Open GTA 6 Map unit, same origin). The map art in them is Rockstar Games'. We do not copy the
pictures: we trace outlines from them and draw those in our own style. Fetch only that folder, pinned:

    git clone --depth 1 --filter=blob:none --sparse https://github.com/rolux/gtadb.org local/sources/gtadb
    cd local/sources/gtadb && git checkout <sha> && git sparse-checkout set maps/tiles/6/day/6 && git log -1 --format=%H > SHA.txt

(never clone the whole repo: it is about 4 GB). Needs numpy, shapely and opencv-python-headless.
How: buildings are the map's blue-grey, roads its light grey. Elevated highways and rail lines are drawn
in the same blue-grey as buildings, so the Open GTA 6 Map highway and rail lines are erased from the
building colour first (except blue-grey too wide for an elevated line, about 24 m or more across: that is
a building beside the tracks); then thin blue-grey that runs over the roads (the Metromover, walkways) is dropped,
while thin pieces on open ground (trailers, sheds) stay. Optional x0 y0 x1 y1 (map units)
traces just that window into gtadb-trace.window.json, for trying a change.
"""
import json, math, os, sys
import numpy as np, cv2
from shapely.geometry import Polygon, box
from shapely.ops import unary_union
from shapely.strtree import STRtree
from shapely.validation import make_valid

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
ARGS = sys.argv[1:]
GT, OGM = (ARGS[0], ARGS[1]) if len(ARGS) in (2, 6) else (os.path.join(ROOT, 'local', 'sources', 'gtadb'), os.path.join(ROOT, 'local', 'sources', 'open-gta6-map'))
WIN = [float(v) for v in ARGS[-4:]] if len(ARGS) in (4, 6) else None
OUT = os.path.join(ROOT, 'content', 'map', 'gtadb-trace.window.json' if WIN else 'gtadb-trace.json')
TILES = os.path.join(GT, 'maps', 'tiles', '6', 'day', '6')
SHA = open(os.path.join(GT, 'SHA.txt')).read().strip()
PU = 64            # pixels per map unit at zoom 6
CH = 16            # tiles per chunk side
PAD = 2            # extra tiles read round a chunk, so a building across its edge is whole
Q = 50             # stored as integers in 1/50 unit (0.64 m), delta-encoded per ring

have = {}
for f in os.listdir(TILES):
    if f.endswith('.jpg'):
        z, y, x = f[:-4].split(',')
        have[(int(x), int(y))] = f
xs = [k[0] for k in have]
ys = [k[1] for k in have]
tx0, tx1, ty0, ty1 = min(xs), max(xs) + 1, min(ys), max(ys) + 1
if WIN:
    tx0, ty0 = max(tx0, int(WIN[0] * PU // 256)), max(ty0, int(WIN[1] * PU // 256))
    tx1, ty1 = min(tx1, int(math.ceil(WIN[2] * PU / 256))), min(ty1, int(math.ceil(WIN[3] * PU / 256)))
print('tiles', len(have), 'range x', tx0, tx1, 'y', ty0, ty1)

# the Open GTA 6 Map highway and rail lines (map units) and how wide to erase them (pixels)
lines = []
for f in json.load(open(os.path.join(OGM, 'roads.json'), encoding='utf8'))['features']:
    if f['properties']['kind'] == 'highway':
        lines.append((f['geometry']['coordinates'], 40))
for f in json.load(open(os.path.join(OGM, 'rails.json'), encoding='utf8'))['features']:
    lines.append((f['geometry']['coordinates'], 40))
line_bb = [(min(p[0] for p in c), min(p[1] for p in c), max(p[0] for p in c), max(p[1] for p in c)) for c, _ in lines]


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
    """The polygons in a geometry, also inside nested collections: make_valid can hand back a big building
    as a MultiPolygon inside a GeometryCollection, and looking only one level down dropped it (audit of
    30 Nov 2026: the large three-tower building at 491,547 was missing)."""
    if g.is_empty:
        return []
    if g.geom_type == 'Polygon':
        return [g]
    return [q for p in getattr(g, 'geoms', []) for q in polys(p)]


def contours_to_polys(mask, ox, oy, eps):
    """Outlines (with holes) of a 0/255 mask, as shapely polygons in map units."""
    cs, hier = cv2.findContours(mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    out = []
    if hier is None:
        return out
    hier = hier[0]
    tr = lambda a: [((ox + x + 0.5) / PU, (oy + y + 0.5) / PU) for x, y in a]
    for i, c in enumerate(cs):
        if hier[i][3] != -1 or len(c) < 3:
            continue
        outer = cv2.approxPolyDP(c, eps, True).reshape(-1, 2)
        if len(outer) < 3:
            continue
        holes, j = [], hier[i][2]
        while j != -1:
            h = cv2.approxPolyDP(cs[j], eps, True).reshape(-1, 2)
            if len(h) >= 3 and cv2.contourArea(h) >= 60:
                holes.append(h)
            j = hier[j][0]
        p = Polygon(tr(outer), [tr(h) for h in holes])
        if not p.is_valid:
            p = make_valid(p)
        out += polys(p)
    return out


# built-up ground (Open GTA 6 Map) and a margin round it: parks are traced there only, not the countryside
urban = []
for f in json.load(open(os.path.join(OGM, 'surface.json'), encoding='utf8'))['features']:
    if f['properties']['layer'] == 'urban':
        try: urban.append(Polygon(f['geometry']['coordinates'][0]).buffer(0))
        except Exception: pass
town = unary_union(urban).buffer(1.5)
bld, road, park = [], [], []
K3 = np.ones((3, 3), np.uint8)
K11 = np.ones((11, 11), np.uint8)
K17 = np.ones((17, 17), np.uint8)   # about 8.5 m: the Metromover is about 6 m wide
K7 = np.ones((7, 7), np.uint8)
K25 = np.ones((25, 25), np.uint8)
K49 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (49, 49))   # about 24 m across: wider than an elevated line   # about 5 m: thinner blue-grey is a rail line, a walkway, a trailer or a shed
for cy in range(ty0, ty1, CH):
    for cx in range(tx0, tx1, CH):
        ex, ey = min(cx + CH, tx1), min(cy + CH, ty1)
        if not any((x, y) in have for x in range(cx, ex) for y in range(cy, ey)):
            continue
        ax, ay, bx, by = cx - PAD, cy - PAD, ex + PAD, ey + PAD
        W, H = (bx - ax) * 256, (by - ay) * 256
        img = np.zeros((H, W, 3), np.uint8)
        for y in range(ay, by):
            for x in range(ax, bx):
                f = have.get((x, y))
                if f:
                    img[(y - ay) * 256:(y - ay + 1) * 256, (x - ax) * 256:(x - ax + 1) * 256] = cv2.imread(os.path.join(TILES, f))[:, :, ::-1]
        r, g, b = (img[:, :, i].astype(np.int16) for i in range(3))
        bmask = ((b - r >= 22) & (g - r >= 9) & (g - r <= 22) & (r >= 125) & (r <= 192) & (b >= 168)).astype(np.uint8) * 255
        rmask = ((r >= 198) & (b - r >= 5) & (b - r <= 16) & (np.abs(g - r) <= 4)).astype(np.uint8) * 255
        # erase the highway and rail corridors from the building colour, except blue-grey too wide to be an
        # elevated line (a disc about 24 m across fits inside it): that is a building beside the tracks. The
        # disc rounds the corners off, so the kept part is grown back by about 4 m within the building colour.
        ox, oy = ax * 256, ay * 256
        u0, v0, u1, v1 = ox / PU, oy / PU, (ox + W) / PU, (oy + H) / PU
        corr = np.zeros((H, W), np.uint8)
        for (c, w), (a0, b0, a1, b1) in zip(lines, line_bb):
            if a1 < u0 - 1 or a0 > u1 + 1 or b1 < v0 - 1 or b0 > v1 + 1:
                continue
            pts = np.array([[round((x * PU - ox) * 4), round((y * PU - oy) * 4)] for x, y in c], np.int32)
            cv2.polylines(corr, [pts], False, 255, w, lineType=cv2.LINE_8, shift=2)
        wide = cv2.dilate(cv2.morphologyEx(bmask, cv2.MORPH_OPEN, K49), K17)
        bmask[(corr > 0) & (wide == 0)] = 0
        del wide
        rmask = cv2.morphologyEx(rmask, cv2.MORPH_OPEN, K3)
        # Thin blue-grey (under about 8 m) is either an elevated line (Metromover, walkway), which runs
        # over the roads, or a trailer or shed, which stands on open ground: keep the thin pieces that
        # are mostly away from the roads.
        bmask = cv2.morphologyEx(bmask, cv2.MORPH_OPEN, K3)
        thick = cv2.morphologyEx(bmask, cv2.MORPH_OPEN, K17)
        thin = cv2.subtract(bmask, thick)
        n, lab = cv2.connectedComponents(thin, connectivity=8)
        if n > 1:
            near_road = cv2.dilate(rmask, K25) > 0     # within about 6 m of a road
            tot = np.bincount(lab.ravel(), minlength=n)
            on = np.bincount(lab.ravel(), weights=near_road.ravel().astype(np.float32), minlength=n)
            touch = np.bincount(lab.ravel(), weights=(cv2.dilate(thick, K3) > 0).ravel().astype(np.float32), minlength=n) > 0
            # a piece on its own (a trailer, a shed): kept unless it is mostly by a road
            alone = (~touch) & (on < 0.8 * np.maximum(tot, 1)) & (tot >= 40)
            alone[0] = False
            # a thin strip joined to a building (a wing, or an elevated line passing it): kept where it is away from the roads
            wing = touch.copy(); wing[0] = False
            add = alone[lab] | (wing[lab] & ~near_road)
            thick[add] = 255
            thick = cv2.morphologyEx(thick, cv2.MORPH_OPEN, K7)
        bmask = thick
        near_road_f = cv2.dilate(rmask, K25)
        core = box(cx * 256 / PU, cy * 256 / PU, ex * 256 / PU, ey * 256 / PU)
        # The map parts neighbouring buildings with a 1 px darker line (red 128-143) or by a change of shade
        # (deep about 140,157,181; dark about 151,167,190; light about 174,187,204). Each shade is traced on
        # its own and opened by 3 px, which also wipes out the 1 px lines, so a block comes out as the
        # separate buildings the map draws.
        shades = []
        for dark, m in ((1, (r < 146)), (1, (r >= 146) & (r < 163)), (0, (r >= 163))):
            sm = cv2.morphologyEx(np.where(m, bmask, 0).astype(np.uint8), cv2.MORPH_OPEN, K3)
            shades += [(dark, p) for p in contours_to_polys(sm, ox, oy, 1.8)]
        cand = []
        for dark, p in shades:
            if p.area < 100 / PU ** 2 or not core.contains(p.representative_point()):
                continue
            # Long and thin (a strip under about 6 m wide and over about 40 m long, straight or curved, or
            # a narrow bar): an elevated line, a bridge or a ramp when it follows the roads; a shed when not.
            wid, length = 2 * p.area / p.length, p.length / 2
            e = list(p.minimum_rotated_rectangle.exterior.coords)
            s1, s2 = sorted((math.dist(e[0], e[1]), math.dist(e[1], e[2])))
            if (wid < 0.2 and length > 1.2) or (s1 < 0.34 and s2 > 6 * s1) or (s1 < 0.22 and s2 > 2.2 * s1):
                bx0, by0 = max(0, int(p.bounds[0] * PU - ox)), max(0, int(p.bounds[1] * PU - oy))
                win = near_road_f[by0:int(p.bounds[3] * PU - oy) + 1, bx0:int(p.bounds[2] * PU - ox) + 1]
                pm = np.zeros(win.shape, np.uint8)
                cv2.fillPoly(pm, [np.array([[round(x * PU - ox - bx0), round(y * PU - oy - by0)] for x, y in p.exterior.coords], np.int32)], 1)
                if pm.any() and float((win[pm > 0] > 0).mean()) > 0.5:
                    continue
            p = p.simplify(0.025, preserve_topology=True)
            cand.append((dark, p))
        # Roof markings (helipad rings, roof plant) are drawn in another shade on top of a building: a shape
        # lying inside a bigger building's outline is part of that building. Small courtyards are filled.
        outl = [Polygon(p.exterior) for _, p in cand]
        tree = STRtree(outl) if outl else None
        for i, (dark, p) in enumerate(cand):
            o = outl[i]
            if any(j != i and outl[j].area > 1.5 * o.area and outl[j].contains(o.representative_point())
                   and outl[j].intersection(o).area > 0.7 * o.area for j in tree.query(o)):
                continue
            p = Polygon(p.exterior, [h for h in p.interiors if Polygon(h).area >= 0.4])
            bld.append([dark, [enc(p.exterior.coords)] + [enc(h.coords) for h in p.interiors]])
        # parks and other green ground in and round the towns (the open data misses many of them)
        gmask = ((g - r >= 35) & (g >= 110) & (b < g)).astype(np.uint8) * 255
        gmask = cv2.morphologyEx(cv2.resize(gmask, (W // 4, H // 4), interpolation=cv2.INTER_AREA), cv2.MORPH_OPEN, K3)
        gmask = np.where(gmask >= 128, 255, 0).astype(np.uint8)
        for p in contours_to_polys(gmask, ox / 4, oy / 4, 1.0):
            p = Polygon([(x * 4 - 1.5 / PU, y * 4 - 1.5 / PU) for x, y in p.exterior.coords], [[(x * 4, y * 4) for x, y in h.coords] for h in p.interiors])
            for q in polys(p.buffer(0).intersection(core)):
                if q.area < 0.3 or not town.intersects(q):
                    continue
                q = q.intersection(town).simplify(0.05, preserve_topology=True)
                for qq in polys(q):
                    if qq.area >= 0.3: park.append([enc(qq.exterior.coords)] + [enc(h.coords) for h in qq.interiors])
        for p in contours_to_polys(rmask, ox, oy, 1.2):
            for q in polys(p.intersection(core)):
                if q.area < 400 / PU ** 2:
                    continue
                q = q.simplify(0.02, preserve_topology=True)
                road.append([enc(q.exterior.coords)] + [enc(h.coords) for h in q.interiors])
        print(f'chunk {cx},{cy}: buildings {len(bld)} road pieces {len(road)}', flush=True)

out = {
    'source': f'GTA VI Map Tiles (CC BY 4.0), GTADB.ORG, https://map.gtadb.org, repo https://github.com/rolux/gtadb.org at commit {SHA}, maps/tiles/6/day/6. Map art (c) Rockstar Games.',
    'changes': 'Building outlines, road surfaces and parks traced from the zoom-6 tiles (colour masks, elevated highways and rails removed, simplified to about half a metre); no pictures copied.',
    'units': 'Open GTA 6 Map units (0-1024, y down, 1 unit = 32 m); stored x50, delta-encoded per ring',
    'q': Q, 'bld': bld, 'road': road, 'park': park,
}
text = json.dumps(out, separators=(',', ':'))
open(OUT, 'w', encoding='utf8').write(text)
print('wrote', OUT, len(text) // 1024, 'KB, buildings', len(bld), 'road pieces', len(road), 'parks', len(park))
