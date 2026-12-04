"""Builds content/map/leonida.json, the Leonida map geometry, from the Open GTA 6 Map data.

    python tools/map/import-leonida.py [folder with the Open GTA 6 Map data files]

The folder defaults to local/sources/open-gta6-map (local/ is not in git; see local/README.md).

The folder holds land.json, surface.json, roads.json, rails.json, locations.json and places.json from
https://github.com/fbritoferreira/gta6 (public/data), plus SHA.txt with the commit they came from.
That data is CC BY 4.0 (credit: "Map data from Open GTA 6 Map (fbritoferreira), CC BY 4.0"); the
coastline in it was traced from Rockstar's printable Leonida map. Fetch it pinned to one commit:

    SHA=$(gh api repos/fbritoferreira/gta6/commits/main --jq .sha)
    for f in land surface roads rails locations places; do
      curl -sSL -o $f.json https://raw.githubusercontent.com/fbritoferreira/gta6/$SHA/public/data/$f.json
    done; echo $SHA > SHA.txt          # run inside local/sources/open-gta6-map

Buildings and street surfaces come from content/map/gtadb-trace.json when it is there: outlines traced
from GTADB.ORG's in-game map tiles (CC BY 4.0) by tools/map/trace-gtadb.py, which is far more complete
than the poster's buildings. Without it, the poster's buildings are used and the rest of the built-up
ground is filled with illustrative lots (houses, bigger blocks downtown and on the beach).

The land (coastline, rivers, lakes, ponds) comes from content/map/gtadb-coast.json when it is there:
traced from the same in-game tiles by tools/map/trace-coast.py. The poster's coastline missed whole
islands and drew lakes on dry hills (audit of 30 Nov 2026). Without it, the poster's land is used.

Needs shapely (pip install shapely==2.1.1). What it does, and what we changed (CC BY asks us to say):
- simplifies every shape a little (corners closer than a metre or two) so the page stays light;
- the shallow-water layer has the land taken out (in the data it covers the land too);
- buildings with a courtyard are cut into pieces without one (the page draws simple outlines);
- heights: neither source has any. Buildings get illustrative heights by the neighbourhood the data's
  own records name (towers downtown, mid-rise on the beach, low elsewhere), never much more than four
  times their width; the named towers are the tallest. Not measured.
Coordinates stay in the data's own map units (0 to 1024, y down; 1 unit = 32 m in game), stored as
integers in 1/40 unit, each ring delta-encoded.
"""
import json, math, os, sys
from shapely.geometry import Polygon, LineString, MultiPolygon, Point, box
from shapely.geometry.polygon import orient
from shapely.ops import unary_union, linemerge, split
from shapely.strtree import STRtree

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'local', 'sources', 'open-gta6-map')
if not os.path.exists(os.path.join(SRC, 'SHA.txt')): sys.exit(__doc__)
OUT = os.path.join(ROOT, 'content', 'map', 'leonida.json')
Q = 40
TRACE = os.path.join(ROOT, 'content', 'map', 'gtadb-trace.json')

def J(name): return json.load(open(os.path.join(SRC, name), encoding='utf8'))

def enc(coords, closed):
    pts = [(round(x * Q), round(y * Q)) for x, y in coords]
    if closed and len(pts) > 1 and pts[0] == pts[-1]: pts = pts[:-1]
    out, px, py = [], 0, 0
    for x, y in pts:
        if out and x == px and y == py: continue
        out += [x - px, y - py]; px, py = x, y
    return out

def polys(geom):
    if geom.is_empty: return []
    if isinstance(geom, Polygon): return [geom]
    if isinstance(geom, MultiPolygon): return list(geom.geoms)
    return [g for g in getattr(geom, 'geoms', []) if isinstance(g, Polygon)]

def enc_poly(p, tol, min_area=0.0):
    p = p.simplify(tol, preserve_topology=True)
    out = []
    for q in polys(p):
        if q.area < min_area or len(q.exterior.coords) < 4: continue
        q = orient(q, 1.0)   # outer ring one way, holes the other, so the page can fill with the nonzero rule
        rings = [enc(q.exterior.coords, True)] + [enc(h.coords, True) for h in q.interiors if Polygon(h).area >= min_area]
        out.append([r for r in rings if len(r) >= 6])
    return [o for o in out if o]

def clean(rings):
    try:
        g = Polygon(rings[0], rings[1:]).buffer(0)
    except Exception:
        return []
    return polys(g)

# ---------- land and surfaces ----------
def dec(e, q):
    x = y = 0; pts = []
    for i in range(0, len(e), 2): x += e[i]; y += e[i + 1]; pts.append((x / q, y / q))
    return pts

COAST = os.path.join(ROOT, 'content', 'map', 'gtadb-coast.json')
coast = json.load(open(COAST, encoding='utf8')) if os.path.exists(COAST) else None
if coast:   # the in-game coastline, traced from the tiles
    land = [q for rings in coast['land'] for q in clean([dec(r, coast['q']) for r in rings])]
else:       # the poster's
    land = [q for p in J('land.json') for q in clean(p)]
land_u = unary_union(land)
surf = {}
for f in J('surface.json')['features']:
    surf.setdefault(f['properties']['layer'], []).extend(clean(f['geometry']['coordinates']))
print({k: len(v) for k, v in surf.items()}, 'land', len(land))

out = {
    'source': 'Open GTA 6 Map (fbritoferreira), CC BY 4.0, https://github.com/fbritoferreira/gta6 at commit ' + open(os.path.join(SRC, 'SHA.txt')).read().strip(),
    'changes': 'Simplified shapes; shallow water with the land taken out; illustrative buildings on the built-up ground the data has no buildings for (lots between the real roads); illustrative building heights (the data has none).',
    'units': 'Open GTA 6 Map units: 0-1024, y down, 1 unit = 32 m; stored x40, delta-encoded per ring',
    'q': Q,
}
if coast:
    out['source'] += '; coastline, rivers and lakes: ' + coast['source']
    out['changes'] += ' Coastline, rivers and lakes: ' + coast['changes']
out['land'] = [r for p in land for r in enc_poly(p, 0.06 if coast else 0.1, 0.02)]
# a light outline for the first paint (the page draws it before the full map arrives)
out['coarse'] = [r for p in land if p.area > 1.5 for r in enc_poly(p, 0.45, 1.5)]
# the data's shallow layer is everything that is not deep sea, land included: keep only the water part
out['shallow'] = [r for p in surf.get('shallow', []) for r in enc_poly(p.difference(land_u), 0.3, 0.5)]
# with the in-game coastline, the poster's beaches, parks and built-up ground stop at the water's edge
# (13% of its beach shapes lay where the game shows water)
land_cl = land_u.buffer(0.05) if coast else None
on_land = lambda p: p.intersection(land_cl) if coast else p
out['park'] = [r for p in surf.get('park', []) for r in enc_poly(on_land(p), 0.15, 0.1)]
out['sand'] = [r for p in surf.get('sand', []) for r in enc_poly(on_land(p), 0.15, 0.1)]
out['urban'] = [r for p in surf.get('urban', []) for r in enc_poly(on_land(p), 0.2, 0.2)]
out['paved'] = [r for p in surf.get('paved', []) for r in enc_poly(on_land(p), 0.1, 0.1)]

# ---------- roads and rails ----------
roads = {}
for f in J('roads.json')['features']:
    roads.setdefault(f['properties']['kind'], []).append(LineString(f['geometry']['coordinates']))
TOL = {'highway': 0.08, 'main': 0.06, 'street': 0.06, 'minor': 0.12}
out['roads'] = {}
for k, ls in roads.items():
    merged = linemerge(ls)
    parts = list(getattr(merged, 'geoms', [merged]))
    out['roads'][k] = [e for e in (enc(l.simplify(TOL[k]).coords, False) for l in parts) if len(e) >= 4]
rails = [LineString(f['geometry']['coordinates']) for f in J('rails.json')['features']]
rm = linemerge(rails)
out['rail'] = [e for e in (enc(l.simplify(0.1).coords, False) for l in getattr(rm, 'geoms', [rm])) if len(e) >= 4]

# ---------- heights ----------
def rnd(x, y):
    v = math.sin(x * 12.9898 + y * 78.233) * 43758.5453
    return v - math.floor(v)
# What kind of ground each spot is, by the neighbourhood names the data's own records carry
# ("Heath Tower ... Downtown, Vice City"): the five nearest named records within 5 units vote.
# core = downtown towers, mid = low commercial, works = port and stockyards, beach = the beach strip
# (the data's Vice Beach outline), house = everything else. Runways make hangars.
KIND_OF = {'Downtown': 'core', 'Shoreline': 'core', 'Bayside': 'core', 'Tequesta Retreat': 'core',
           'Crosstown': 'mid', 'Vice Decor District': 'mid', 'Decor District': 'mid', 'Little Cuba': 'mid',
           'Stockyard': 'works', 'Port Vice City': 'works'}
named = []
for r in J('places.json') + J('locations.json'):
    parts = [t.strip() for t in (r.get('area') or '').split(',') if t.strip()]
    for t in parts:
        if t in KIND_OF: named.append((r['x'], r['y'], KIND_OF[t])); break
    else:
        if len(parts) >= 2: named.append((r['x'], r['y'], 'house'))
beach_rings = [d['rings'] for d in J('districts.json') if d['name'] == 'Vice Beach']
beach_u = unary_union([q for rings in beach_rings for ring in rings for q in clean([ring])]) if beach_rings else Polygon()
paved_u = unary_union(surf.get('paved', []))
near_runway = paved_u.buffer(4) if not paved_u.is_empty else Polygon()
def kind_at(x, y):
    if near_runway.contains(Point(x, y)): return 'hangar'
    near = sorted(((x - a) ** 2 + (y - b) ** 2, k) for a, b, k in named if abs(x - a) < 5 and abs(y - b) < 5)[:5]
    votes = {}
    for d2, k in near:
        if d2 <= 25: votes[k] = votes.get(k, 0) + 1
    k = max(votes, key=votes.get) if votes else 'house'
    if k == 'house' and beach_u.contains(Point(x, y)): return 'beach'
    return k

def no_holes(p, depth=0):
    """A polygon with courtyards, cut through each courtyard into pieces without any."""
    if not p.interiors: return [p]
    if depth > 8: return [Polygon(p.exterior)]
    cx = Polygon(p.interiors[0]).centroid.x
    out = []
    for q in split(p, LineString([(cx, p.bounds[1] - 1), (cx, p.bounds[3] + 1)])).geoms:
        if q.geom_type == 'Polygon' and q.area > 1e-4: out += no_holes(q, depth + 1)
    return out

trace = json.load(open(TRACE, encoding='utf8')) if os.path.exists(TRACE) else None
if trace:
    tq = trace['q']; bld = []
    for dark, rings in trace['bld']:
        try: g = Polygon(dec(rings[0], tq), [dec(r, tq) for r in rings[1:]]).buffer(0)
        except Exception: continue
        for q in polys(g): bld += [b for b in no_holes(q) if b.area >= 0.02]
    # The building colour also catches boats, wave pixels and bridge crumbs. A speck that is
    # small and sits in open water is not a building. Shoreline blocks, even ones the simplified
    # coast clips, stay.
    if bld and not land_u.is_empty:
        kept = [b for b in bld if not (b.area < 0.08 and land_u.distance(b.centroid) > 0.5)]
        print('dropped water specks', len(bld) - len(kept))
        bld = kept
    out['source'] += '; buildings and street surfaces: ' + trace['source']
    out['changes'] += ' Buildings and street surfaces: ' + trace['changes'] + ' Courtyards cut through; illustrative heights. Small outlines left in open water (under about 80 square metres and more than 16 m offshore) are dropped.'
else:
    bld = [b for b in surf.get('building', []) if b.area >= 0.02]
tower_names = ('tower', 'residences', 'financial center', 'celtica', 'clarissa', 'vice regal', 'akio')
not_towers = ('water tower', 'radio tower', 'control tower', 'observation tower', 'fire tower', 'tower lever')
marks = []
for r in J('locations.json') + J('places.json'):
    n = r['name'].lower()
    if any(t in n for t in tower_names) and not any(t in n for t in not_towers): marks.append(Point(r['x'], r['y']))
tall = set()
if bld:
    tree = STRtree(bld)
    for m in marks:
        i = tree.nearest(m)
        if bld[i].distance(m) < 1.5: tall.add(int(i))
out['bld'] = []
for i, b in enumerate(bld):
    c = b.centroid; k = kind_at(c.x, c.y); r = rnd(c.x, c.y)
    big = min(1.0, math.sqrt(b.area) / 3)
    h = (200 + 60 * r) if i in tall else {'house': 8 + 12 * r, 'mid': 12 + 24 * r, 'works': 10 + 10 * r, 'hangar': 10 + 8 * r,
        'beach': 22 + 40 * r * (0.5 + big), 'core': 18 + 190 * r * r * (0.35 + big)}[k]
    e4 = list(b.minimum_rotated_rectangle.exterior.coords)
    width_m = 32 * min(math.dist(e4[0], e4[1]), math.dist(e4[1], e4[2]))
    h = min(h, max(6, 4 * width_m))        # nothing much taller than four times its width
    for e in enc_poly(b, 0.035, 0.02): out['bld'].append([round(h), e[0]])
print('buildings', len(out['bld']), 'named towers', len(tall))

# ---------- the rest of the built-up ground: illustrative buildings ----------
# The poster draws only some buildings (about 6% of its built-up ground), and the data's streets are the
# bigger ones, so most built-up ground has no buildings and no local streets. That ground is filled with
# illustrative buildings: the built-up areas, minus the real roads at their real widths (and rails,
# parks, beaches, runways and the traced buildings), cut into lots along each piece's own long side:
# houses in the neighbourhoods, bigger blocks on the beach strip and downtown, hangars by the runways.
# Wide pieces get lanes every few rows where the data has no streets. Illustrative: no single one of
# these is a real building, but they sit only where the poster shows built-up ground.
HALF = {'highway': 0.42, 'main': 0.3, 'street': 0.2, 'minor': 0.14}   # half a road's width plus kerb (1 unit = 32 m)
road_u = Polygon() if trace else unary_union([l.buffer(HALF[k], quad_segs=2) for k in HALF for l in roads.get(k, [])] + [l.buffer(0.16, quad_segs=2) for l in rails])
urban_u = unary_union(surf.get('urban', []))
park_u = unary_union(surf.get('park', []) + surf.get('sand', []))
bld_u = unary_union(bld) if bld else Polygon()
fill = Polygon() if trace else urban_u.intersection(land_u).difference(road_u).difference(park_u).difference(paved_u.buffer(0.3)).difference(bld_u.buffer(0.15))

# Per kind of ground: lot size along and across the piece, gap between lots, the building's share of
# its lot (yards round a house), lanes (after how many lots, how wide) where a piece is wide.
KIND = {
    'house':  dict(su=0.62, sv=1.0, gap=0.1, fu=0.72, fv=0.62, eu=10, ev=2, lane=0.34),
    'beach':  dict(su=1.1, sv=1.3, gap=0.18, fu=0.9, fv=0.85, eu=5, ev=2, lane=0.4),
    'mid':    dict(su=0.9, sv=1.1, gap=0.14, fu=0.92, fv=0.88, eu=6, ev=2, lane=0.36),
    'works':  dict(su=2.0, sv=1.6, gap=0.3, fu=0.9, fv=0.85, eu=4, ev=3, lane=0.45),
    'core':   dict(su=1.5, sv=1.5, gap=0.24, fu=0.94, fv=0.94, eu=4, ev=3, lane=0.45),
    'hangar': dict(su=2.4, sv=1.8, gap=0.35, fu=0.9, fv=0.8, eu=4, ev=3, lane=0.5),
}
def lots(poly, k):
    """A piece of ground cut into lots along its own long side, one building per lot, lanes on wide pieces."""
    K = KIND[k]
    mrr = poly.minimum_rotated_rectangle
    xy = list(mrr.exterior.coords)
    e = max(((xy[i], xy[i + 1]) for i in range(4)), key=lambda s: math.dist(*s))
    ang = math.atan2(e[1][1] - e[0][1], e[1][0] - e[0][0])
    ca, sa = math.cos(ang), math.sin(ang)
    loc = lambda x, y: (x * ca + y * sa, -x * sa + y * ca)
    wld = lambda u, v: (u * ca - v * sa, u * sa + v * ca)
    us, vs = zip(*(loc(x, y) for x, y in mrr.exterior.coords))
    u0, u1, v0, v1 = min(us), max(us), min(vs), max(vs)
    def cuts(a0, a1, size, every, lane):
        n = max(1, round((a1 - a0) / size))
        wide = (a1 - a0) > size * (every + 1.5)
        if not wide: s = (a1 - a0) / n; return [(a0 + i * s, a0 + (i + 1) * s) for i in range(n)]
        out, a = [], a0
        while a + size * 0.6 < a1:
            for _ in range(every):
                if a + size * 0.6 >= a1: break
                out.append((a, min(a1, a + size))); a += size
            a += lane
        return out
    out = []
    for a, b in cuts(u0, u1, K['su'], K['eu'], K['lane']):
        for c, d in cuts(v0, v1, K['sv'], K['ev'], K['lane']):
            mu, mv = (a + b) / 2, (c + d) / 2
            hu, hv = (b - a - K['gap']) * K['fu'] / 2, (d - c - K['gap']) * K['fv'] / 2
            if hu <= 0.05 or hv <= 0.05: continue
            cell = Polygon([wld(mu - hu, mv - hv), wld(mu + hu, mv - hv), wld(mu + hu, mv + hv), wld(mu - hu, mv + hv)])
            for q in polys(cell.intersection(poly)):
                if q.area > 0.6 * cell.area: out.append(q)
    return out

blk, pieces, kinds = [], 0, {}
for piece in ([] if trace else polys(fill)):
    if piece.area < 0.2: continue
    pieces += 1
    c = piece.representative_point(); k = kind_at(c.x, c.y)
    for lot in lots(piece, k):
        lc = lot.centroid; r = rnd(lc.x, lc.y)
        h = {'house': 5 + 5 * r, 'mid': 8 + 14 * r, 'works': 9 + 7 * r, 'hangar': 9 + 8 * r, 'beach': 14 + 46 * r,
             'core': (150 + 70 * r) if r > 0.86 else 30 + 110 * r}[k]
        for e in enc_poly(lot, 0.03, 0.05): blk.append([round(h), e[0]]); kinds[k] = kinds.get(k, 0) + 1
out['blk'] = blk
# parks: the open data's, plus the green ground the in-game map shows in and round the towns
if trace and trace.get('park'):
    extra = []
    for rings in trace['park']:
        try: extra += polys(Polygon(dec(rings[0], tq), [dec(r, tq) for r in rings[1:]]).buffer(0))
        except Exception: pass
    merged = on_land(unary_union(surf.get('park', []) + extra))
    out['park'] = [r for p in polys(merged) for r in enc_poly(p, 0.08, 0.1)]
    print('parks', len(out['park']))
# the street surfaces from the in-game map (the open data has centre lines only, and not every street)
out['road'] = []
if trace:
    for rings in trace['road']:
        try: g = Polygon(dec(rings[0], tq), [dec(r, tq) for r in rings[1:]]).buffer(0)
        except Exception: continue
        for q in polys(g): out['road'] += enc_poly(q, 0.05, 0.04)
    print('street surfaces', len(out['road']))
print('built-up pieces', pieces, 'illustrative buildings', len(blk), kinds)

xs = [p.bounds for p in land]
out['bbox'] = [min(b[0] for b in xs), min(b[1] for b in xs), max(b[2] for b in xs), max(b[3] for b in xs)]
text = json.dumps(out, separators=(',', ':'))
open(OUT, 'w', encoding='utf8').write(text)
print('wrote', OUT, len(text) // 1024, 'KB', {k: len(v) for k, v in out.items() if isinstance(v, list)}, {k: len(v) for k, v in out['roads'].items()})
