// Tests for the Leonida map data rules. No network.
//   node --test tools/test-map.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { validate, build, pinMedia, indexShots, pinIndex, placeDetails, SCHEMA, CATS, splitWorld, worldFiles, lineBox, tileKm, TILE } from './build-map.mjs';
import { loadChallenges, validate as validateChallenges } from './build-challenges.mjs';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const real = JSON.parse(readFileSync(join(root, 'content/map/places.json'), 'utf8'));
const world = JSON.parse(readFileSync(join(root, 'content/map/leonida.json'), 'utf8'));
const base = () => JSON.parse(JSON.stringify(real));
const one = (patch) => { const d = base(); d.places = [{ ...d.places[0], ...patch }]; return validate(d, world); };

test('the committed map data passes every rule', () => {
  assert.deepEqual(validate(real, world), []);
  assert.equal(real.schema, SCHEMA);
  assert.ok(real.places.length >= 40, 'about 40 places at launch');
  assert.ok(real.places.every((p) => p.sources.length >= 1));
});

test('the map geometry is Leonida from the Open GTA 6 Map data, credited, with the islands', () => {
  assert.ok(world.land.length > 100, 'the keys and islands are separate shapes');
  assert.ok(world.coarse.length > 10 && world.coarse.length < world.land.length, 'a lighter first-paint outline');
  assert.match(world.source, /Open GTA 6 Map.*CC BY 4\.0.*commit [0-9a-f]{40}/, 'source, licence and the exact commit');
  assert.match(world.changes, /heights/i, 'says what we changed (CC BY)');
  const [x0, y0, x1, y1] = world.bbox;
  assert.ok(x0 > 150 && y0 > 150 && x1 < 850 && y1 < 850, 'inside the map box the pins use');
  assert.ok(world.roads.highway.length > 100);
});

test('buildings, streets and parks are traced from the GTADB.ORG in-game map tiles, credited', () => {
  assert.match(world.source, /GTA VI Map Tiles \(CC BY 4\.0\), GTADB\.ORG.*commit [0-9a-f]{40}.*Rockstar/, 'tile source, licence, exact commit, whose map art');
  assert.match(world.changes, /traced/i, 'says the outlines are traced, not copied');
  assert.ok(world.bld.length > 5000, 'thousands of real building outlines');
  assert.equal(world.blk.length, 0, 'no illustrative lots once the real buildings are there');
  assert.ok(world.road.length > 1000 && world.park.length > 300, 'street surfaces and parks');
  const html = readFileSync(join(root, 'dist/map.html'), 'utf8');
  const credit = html.match(/<p class="credit" id="credit">([\s\S]*?)<\/p>/)[1];
  for (const want of [/Open GTA 6 Map/, /GTADB\.ORG/, /CC BY 4\.0/, /Rockstar/, /illustrative/]) assert.match(credit, want);
});

test('a place without a source, or with a bad link, is refused', () => {
  assert.match(one({ sources: [] }).join(), /needs at least one source/);
  assert.match(one({ sources: [{ publisher: 'X', url: 'javascript:alert(1)' }] }).join(), /source url/);
});

test('labels keep their meaning', () => {
  assert.match(one({ status: 'Tested' }).join(), /Tested needs checked/);
  assert.deepEqual(one({ status: 'Tested', checked: { on: '2026-11-30', version: '1.002.002', platform: 'PS5' } }), []);
  assert.match(one({ status: 'Official' }).join(), /rockstargames\.com/);
  assert.match(one({ status: 'Confirmed' }).join(), /status must be/);
  assert.match(one({ precision: 'spot' }).join(), /only for places we stood on/);
});

test('an exact pin names the community map record it came from', () => {
  const m = real.places.find((p) => p.precision === 'mapped');
  assert.ok(m && m.mapRef.id && m.mapRef.name);
  const d = base(); d.places = [{ ...m, mapRef: undefined }];
  assert.match(validate(d, world).join(), /needs mapRef/);
  d.places = [{ ...m, precision: 'near', mapRef: { id: 'L1' } }];
  assert.match(validate(d, world).join(), /needs mapRef/);
  d.places = [{ ...m, more: [{ pos: [-80.1, 25.7], label: 'part 2' }] }];
  assert.match(validate(d, world).join(), /more must be/);
  assert.equal(build(base(), world).places.find((p) => p.id === m.id).mapRef.name, m.mapRef.name);
});

test('the five cars the desk tested are Tested on both consoles, on their exact spots', () => {
  for (const id of ['vapid-stainer-55', 'wyman-transgressor', 'dominator-buggy-ue', 'wyman-riata', 'grotti-cheetah-95']) {
    const p = real.places.find((x) => x.id === id);
    assert.equal(p.status, 'Tested', id);
    assert.deepEqual(p.checked, { on: '2026-11-27', version: '1.002.002', platform: 'PS5 + Xbox Series X|S' });
    assert.equal(p.precision, 'mapped', id);
  }
  assert.equal(real.places.find((x) => x.id === 'wyman-riata').more.length, 2, 'all three Riata wrecks');
});

test('positions stay on the map, and unknown places stay off it', () => {
  assert.match(one({ pos: [-80.2, 25.7] }).join(), /inside the map/, 'an old longitude/latitude pair is caught');
  assert.match(one({ pos: [900, 400] }).join(), /inside the map/);
  assert.match(one({ pos: null, precision: 'area' }).join(), /no pin has precision 'region'/);
  assert.deepEqual(one({ pos: null, precision: 'region', mapRef: undefined, more: undefined }), []);
});

test('Capri is a region filter and its places use it', () => {
  const capri = real.regions.find((r) => r.id === 'capri');
  assert.ok(capri && capri.name === 'Capri' && capri.anchor.length === 2);
  const ids = [
    'bravado-banshee-capri',
    'watch-capri-clovis-way-argonaut',
    'watch-capri-coconut-cove-tv-stand',
    'watch-capri-bedroom-side-table',
    'watch-capri-upstairs-argonaut',
    'watch-capri-upstairs-bedroom-ashore',
    'watch-capri-vr-gamer-safe',
  ];
  for (const id of ids) assert.equal(real.places.find((p) => p.id === id).region, 'capri', id);
  const banshee = real.places.find((p) => p.id === 'bravado-banshee-capri');
  assert.equal(banshee.status, 'Reported');
  assert.equal(banshee.checked, undefined);
  assert.ok(banshee.how.every((s) => !/Sources disagree/.test(s)));
  assert.match(banshee.how[0], /3 AM/);
  assert.match(banshee.how.join(' '), /sunrise-premium-autos-banshee/);
  const showroom = real.places.find((p) => p.id === 'sunrise-premium-autos-banshee');
  assert.equal(showroom.status, 'Reported');
  assert.equal(showroom.precision, 'near');
  assert.deepEqual(showroom.pos, [459, 568.4]);
  assert.equal(showroom.region, 'vice-city');
  assert.ok(showroom.sources.some((s) => s.publisher === 'Push Square'));
  assert.ok(showroom.sources.some((s) => s.publisher === 'AllThingsHow'));
  const driveshaft = real.places.find((p) => p.id === 'driveshaft-banshee');
  assert.ok(driveshaft.how.every((s) => !/Go to the spot named above/.test(s)));
  assert.match(driveshaft.how[0], /Boone Speedway/);
  for (const [id, re] of [
    ['thrax-dalton-island', /wait for Randy to call/i],
    ['coquette-d10-waxman-island', /wait for Randy to call/i],
    ['wyman-deviant', /wait for Wyman to call/i],
    ['pegassi-tempesta-raul', /wait for Randy to call/i],
  ]) assert.match(real.places.find((p) => p.id === id).how[0], re, id);
  const andrew = real.places.find((p) => p.id === 'andrew-node-thrax');
  assert.match(andrew.how[0], /No Flusher/);
  assert.match(andrew.how[0], /no-flushers-dr-merle/);
  assert.ok(andrew.how.every((s) => !/glitch/i.test(s)));
});

test('ids, regions and categories are checked', () => {
  const d = base(); d.places.push({ ...d.places[0] });
  assert.match(validate(d, world).join(), /duplicate id/);
  assert.match(one({ id: 'Bad Id' }).join(), /lower-case/);
  assert.match(one({ region: 'liberty-city' }).join(), /region must be/);
  assert.match(one({ cat: 'gun' }).join(), new RegExp(`cat must be one of ${CATS[0]}`));
});

test('the page payload is plain text only', () => {
  const d = base();
  d.places[0] = { ...d.places[0], name: '<img src=x onerror=alert(1)>Tank', summary: 'Hi <b>there</b>' };
  const out = build(d, world);
  assert.equal(out.places[0].name, 'Tank');
  assert.equal(out.places[0].summary, 'Hi there');
  assert.doesNotMatch(JSON.stringify(out), /<img|onerror|<b>/);
});

test('a pin photo is only the short img path and alt from overrides media[0]', () => {
  assert.equal(pinMedia(undefined), null);
  assert.equal(pinMedia([]), null);
  assert.equal(pinMedia([{ src: 'https://evil.example/a.webp', alt: 'no' }]), null);
  assert.equal(pinMedia([{ src: '/img/a.webp" onerror="alert(1)', alt: 'no' }]), null);
  assert.equal(pinMedia([{ src: '/img/../secret.webp', alt: 'no' }]), null);
  const shot = pinMedia([{ src: '/img/intel/watches/example-watch.webp', alt: 'A <b>watch</b>', caption: 'drop me', w: 1600, h: 900 }]);
  assert.deepEqual(shot, { img: '/img/intel/watches/example-watch.webp', alt: 'A watch' });

  const d = base();
  const id = d.places[0].id;
  const shots = indexShots({ guides: { [id]: { media: [{ src: shot.img, alt: 'Gold watch in the wardrobe', caption: 'nope', w: 10 }] }, 'Not A Place': { media: [{ src: shot.img, alt: 'x' }] } } });
  const out = build(d, world, shots);
  assert.equal(out.places[0].img, shot.img);
  assert.equal(out.places[0].alt, 'Gold watch in the wardrobe');
  assert.equal(out.places[0].caption, undefined);
  assert.equal('w' in out.places[0], false);
  assert.equal(out.places[1].img, undefined);
  assert.equal(build(d, world).places[0].img, undefined, 'pins stay photo-free when no overrides are passed');
  assert.doesNotMatch(JSON.stringify(out.places[0]), /<img|onerror|<b>|caption/);

  const overrides = JSON.parse(readFileSync(join(root, 'content/intel/overrides.json'), 'utf8'));
  const live = build(real, world, indexShots(overrides));
  const withImg = live.places.filter((p) => p.img);
  const wardrobe = withImg.filter((p) => p.cat === 'watch');
  assert.equal(wardrobe.length, 27, 'the 27 matched wardrobe photos');
  assert.ok(wardrobe.every((p) => p.alt && /^\/img\/intel\/watches\/[a-z0-9-]+\.webp$/.test(p.img)));
  const gameplayPins = {
    'andrew-node-thrax': '/img/intel/howto/andrew-node-10-pay-n-spray-register-70k.webp',
    'giant-crab-research-outpost': '/img/intel/howto/crab-01-boathouse.webp',
    'jewelry-stores': '/img/intel/howto/icegem-01-safe.webp',
    'no-flushers-dr-merle': '/img/intel/howto/no-flushers-00a-qr-poster-scan.webp',
  };
  for (const [id, img] of Object.entries(gameplayPins)) assert.equal(live.places.find((p) => p.id === id).img, img, id);
  assert.equal(withImg.length, wardrobe.length + Object.keys(gameplayPins).length, 'wardrobe photos plus the gameplay screenshots on those pins');
  assert.match(live.places.find((p) => p.id === 'watch-watson-bay-safehouse-quantum').img, /jason-bg-ark-royal-quantum-titanium-black\.webp$/);
  assert.match(live.places.find((p) => p.id === 'watch-belpoint-capsized-yacht-safe').img, /jason-bg-ark-royal-ashore-steel-blue\.webp$/);
  const addedShots = {
    'watch-lake-tallaloko-cabin-ambassador-sprunk': 'jason-crowex-ambassador-sprunk-white-gold-green.webp',
    'watch-rialto-islands-gene-haute-grandeur': 'lucia-novak-laurent-haute-grandeur-platinum-lacquered-red.webp',
    'watch-marbelle-hotel-ambassador-breakfast': 'lucia-crowex-ambassador-breakfast-platinum-icy-blue.webp',
    'watch-park-apartments-octane-plutus': 'lucia-crowex-octane-plutus-platinum-icy-blue.webp',
    'watch-key-lento-alcazar-party-house': 'lucia-novak-laurent-alcazar-steel-opaline-salmon.webp',
    'watch-kamar-devon-community-center-argonaut': 'lucia-novak-laurent-argonaut-platinum-diamond.webp',
  };
  for (const [id, file] of Object.entries(addedShots)) {
    const pin = live.places.find((p) => p.id === id);
    assert.equal(pin && pin.img, `/img/intel/watches/${file}`, id);
  }
  const cove = live.places.find((p) => p.id === 'watch-capri-coconut-cove-tv-stand');
  assert.match(cove.img, /jason-crowex-ambassador-platinum-diamond\.webp$/);
  // Capri Coconut Cove Court already has the Ambassador photo. No place names the
  // narrow three-storey villa or the emerald-pave Ashore, so that file stays off every pin.
  assert.equal(live.places.some((p) => String(p.img || '').includes('emerald-pave')), false);
  assert.equal(live.places.find((p) => p.cat === 'weapon').img, undefined);
});

test('the intel board examples point at spots that exist', () => {
  const site = readFileSync(join(root, 'dist/site.js'), 'utf8');
  const block = site.match(/const FEATURED = \{([\s\S]*?)\n\};/);
  assert.ok(block, 'FEATURED list found in dist/site.js');
  const ids = [...block[1].matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]);
  const have = new Set(real.places.map((p) => p.id));
  for (const id of ids) assert.ok(have.has(id), `featured spot ${id} is missing from places.json`);
});

function loadMapState() {
  const src = readFileSync(join(root, 'dist/map.js'), 'utf8');
  const m = src.match(/\/\* map-state start \*\/([\s\S]*?)\/\* map-state end \*\//);
  assert.ok(m, 'hash parser block in dist/map.js');
  return vm.runInNewContext(`${m[1]}\n({ parseMapHash, formatMapHash, encodeFound, decodeFound, MAP_CATS })`, {
    btoa: (s) => Buffer.from(s, 'utf8').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('utf8'),
  });
}

test('the world file is content-hashed and decoded off the page', () => {
  const html = readFileSync(join(root, 'dist/map.html'), 'utf8');
  const m = html.match(/id="world-src" href="(data\/leonida\.[0-9a-f]{10}\.js)"/);
  assert.ok(m, 'the page names a hashed world file');
  assert.equal(existsSync(join(root, 'dist', m[1])), true);
  assert.equal(existsSync(join(root, 'dist/data/leonida.js')), false);
  assert.match(readFileSync(join(root, 'dist/world-worker.js'), 'utf8'), /TextDecoder/);
  assert.match(readFileSync(join(root, 'netlify.toml'), 'utf8'), /\/data\/leonida\.\*\.js/);
  assert.match(html, /new Worker\('world-worker\.js'\)/);
  assert.match(readFileSync(join(root, 'dist/world-worker.js'), 'utf8'), /priority: 'low'/);
});

test('the world is split into a base layer and area files, and nothing is lost or doubled', () => {
  const { base, tiles } = splitWorld(world);
  for (const k of ['land', 'shallow', 'park', 'sand', 'urban', 'paved', 'rail']) assert.deepEqual(base[k], world[k], k);
  assert.deepEqual(base.roads, { highway: world.roads.highway, main: world.roads.main });
  for (const k of ['bld', 'blk', 'road', 'coarse']) assert.equal(base[k], undefined, k);
  const count = (f) => tiles.reduce((n, t) => n + (f(t.data) || []).length, 0);
  assert.equal(count((d) => d.bld), world.bld.length + world.blk.length);
  assert.equal(count((d) => d.road), world.road.length);
  assert.equal(count((d) => d.roads?.street), world.roads.street.length);
  assert.equal(count((d) => d.roads?.minor), world.roads.minor.length);
  const seen = new Set();
  for (const t of tiles) for (const b of t.data.bld || []) { assert.ok(!seen.has(b), 'a building in two areas'); seen.add(b); }
  const inside = (box, bb) => box[0] >= bb[0] - 1e-9 && box[1] >= bb[1] - 1e-9 && box[2] <= bb[2] + 1e-9 && box[3] <= bb[3] + 1e-9;
  for (const t of tiles) {
    for (const b of t.data.bld || []) assert.ok(inside(lineBox(b[1], world.q), t.bb), t.key);
    for (const r of t.data.road || []) assert.ok(inside(lineBox(r[0], world.q), t.bb), t.key);
    for (const a of [...(t.data.roads?.street || []), ...(t.data.roads?.minor || [])]) assert.ok(inside(lineBox(a, world.q), t.bb), t.key);
    assert.equal(t.data.q, world.q);
  }
  assert.ok(tiles.length >= 9, 'split into areas, not one file');
  assert.deepEqual(tileKm([400, 488, 400 + TILE, 488 + TILE]), [0, -TILE * 0.032, TILE * 0.032, 0].map((v) => Math.round(v * 1000) / 1000));
});

test('the page names the current base file and area index, every file exists and is cached for a year', () => {
  const html = readFileSync(join(root, 'dist/map.html'), 'utf8');
  const W = worldFiles(world);
  assert.ok(html.includes(`id="world-src" href="data/${W.base}"`), 'base file named on the page');
  const m = html.match(/<script type="application\/json" id="world-tiles">([^<]*)<\/script>/);
  assert.ok(m, 'area index on the page');
  const index = JSON.parse(m[1]);
  assert.deepEqual(index, W.index);
  assert.ok(html.indexOf('id="world-tiles"') < html.indexOf("new Worker('world-worker.js')"), 'index is read before the worker starts');
  const toml = readFileSync(join(root, 'netlify.toml'), 'utf8');
  const glob = toml.match(/for = "(\/data\/leonida\.\*\.js)"\s*\[headers\.values\]\s*Cache-Control = "[^"]*max-age=31536000, immutable"/);
  assert.ok(glob, 'a year-long immutable rule for the world files');
  const re = new RegExp('^' + glob[1].replace(/\./g, '\\.').replace(/\*/g, '.*') + '$');
  for (const f of W.files) {
    assert.match(f.name, /^leonida\.(x\d+y\d+\.)?[0-9a-f]{10}\.js$/);
    assert.ok(existsSync(join(root, 'dist/data', f.name)), f.name);
    assert.match('/data/' + f.name, re, 'covered by the cache rule');
  }
  for (const [url, x0, y0, x1, y1] of index) { assert.ok(url.startsWith('data/leonida.')); assert.ok(x0 <= x1 && y0 <= y1); }
});

test('the map paints from a pins index and loads the card later', () => {
  const overrides = JSON.parse(readFileSync(join(root, 'content/intel/overrides.json'), 'utf8'));
  const full = build(real, world, indexShots(overrides));
  const pins = pinIndex(full);
  const details = placeDetails(full);
  assert.equal(pins.places.length, full.places.length);
  assert.deepEqual(pins.world, full.world);
  const heavy = ['summary', 'how', 'sources', 'reward', 'needs', 'mapRef', 'more', 'statusNote', 'checked', 'img', 'alt'];
  for (const p of pins.places) {
    for (const k of heavy) assert.equal(p[k], undefined, p.id + ' ' + k);
    assert.ok(p.id && p.name && p.cat && p.precision && p.status);
    assert.ok('pos' in p && 'region' in p);
  }
  const withAka = pinIndex(build({ ...real, places: [{ ...real.places[0], aliases: ['The Tank', '<b>nope</b>'] }] }, world));
  assert.deepEqual(withAka.places[0].aka, ['The Tank', 'nope']);
  assert.equal(Object.keys(details).length, full.places.length);
  for (const p of full.places) {
    assert.equal(details[p.id].summary, p.summary);
    assert.deepEqual(details[p.id].sources, p.sources);
    assert.deepEqual(details[p.id].how, p.how);
    if (p.img) assert.equal(details[p.id].img, p.img);
  }
  const html = readFileSync(join(root, 'dist/map.html'), 'utf8');
  const mapJs = readFileSync(join(root, 'dist/map.js'), 'utf8');
  assert.match(html, /id="pins-src" src="data\/pins\.[0-9a-f]{10}\.js"/);
  assert.match(html, /id="details-src" href="data\/details\.[0-9a-f]{10}\.js"/);
  assert.match(html, /id="map-src" href="map\.[0-9a-f]{10}\.js"/);
  assert.doesNotMatch(html, /<script[^>]+src="data\/feed\.js"/);
  assert.doesNotMatch(html, /<script[^>]+src="data\/challenges\.js"/);
  assert.doesNotMatch(html, /<script[^>]+src="data\/map\.js"/);
  assert.match(mapJs, /LEONIDA_PINS/);
  assert.match(mapJs, /loadDetails\(/);
  assert.match(mapJs, /data\/feed\.js/);
  assert.match(mapJs, /data\/challenges\.js/);
  assert.match(mapJs, /mapped: 'exact spot'/);
  assert.match(mapJs, /STRETCH_IN = 1\.28/);
  assert.match(mapJs, /MOVE_WALLS = 1600/);
  assert.match(mapJs, /FULL_BUDGET = 2600/);
  const toml = readFileSync(join(root, 'netlify.toml'), 'utf8');
  assert.match(toml, /for = "\/data\/pins\.\*\.js"[\s\S]*max-age=31536000, immutable/);
  assert.match(toml, /for = "\/map\.\*\.js"[\s\S]*max-age=31536000, immutable/);
  assert.match(toml, /for = "\/data\/details\.\*\.js"[\s\S]*max-age=31536000, immutable/);
  const pinsFile = html.match(/data\/pins\.[0-9a-f]{10}\.js/)[0];
  const detailsFile = html.match(/data\/details\.[0-9a-f]{10}\.js/)[0];
  const rendererFile = html.match(/map\.[0-9a-f]{10}\.js/)[0];
  assert.equal(existsSync(join(root, 'dist', pinsFile)), true);
  assert.equal(existsSync(join(root, 'dist', detailsFile)), true);
  assert.equal(existsSync(join(root, 'dist', rendererFile)), true);
  assert.equal(readFileSync(join(root, 'dist', rendererFile), 'utf8'), mapJs);
  const pinsJs = readFileSync(join(root, 'dist', pinsFile), 'utf8');
  assert.match(pinsJs, /window\.LEONIDA_PINS = /);
  assert.doesNotMatch(pinsJs, /"summary":/);
  const list = readFileSync(join(root, 'dist/spots.html'), 'utf8');
  assert.match(list, /src="data\/map\.js"/);
  assert.match(readFileSync(join(root, 'dist/data/map.js'), 'utf8'), /window\.LEONIDA_MAP = /);
});

test('the phone map is a content-hashed raster tile pyramid', () => {
  const html = readFileSync(join(root, 'dist/map.html'), 'utf8');
  const mapJs = readFileSync(join(root, 'dist/map.js'), 'utf8');
  assert.match(html, /src="tiles\/manifest\.js"/);
  assert.match(html, /<!-- tile-preload:[\s\S]*tiles\/[0-9a-f]{10}\/0\/0\/0\.webp[\s\S]*<!-- \/tile-preload -->/);
  assert.match(mapJs, /TILE_CAP = 48/);
  assert.match(mapJs, /drawRasterTiles/);
  assert.match(mapJs, /contextlost/);
  const manifest = readFileSync(join(root, 'dist/tiles/manifest.js'), 'utf8');
  const meta = JSON.parse(manifest.replace(/^[\s\S]*?window\.LEONIDA_TILES\s*=\s*/, '').replace(/;\s*$/, ''));
  assert.equal(meta.tile, 512);
  assert.equal(meta.maxZ, 4);
  assert.equal(meta.span, 18.4);
  let expect = 0;
  for (let z = 0; z <= meta.maxZ; z++) expect += 4 ** z;
  let found = 0;
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (name.endsWith('.webp')) found += 1;
      else if (readdirSync(p).length >= 0 && !name.endsWith('.js')) {
        try { walk(p); } catch (e) { /* a file */ }
      }
    }
  };
  walk(join(root, 'dist/tiles', meta.v));
  assert.equal(found, expect);
  assert.match(readFileSync(join(root, 'netlify.toml'), 'utf8'), /for = "\/tiles\/\*"[\s\S]*max-age=31536000, immutable/);
  const sw = readFileSync(join(root, 'tools/pwa/sw.js'), 'utf8');
  assert.match(sw, /TILE_CAP_BYTES/);
  assert.match(sw, /kind === 'tile'/);
});

test('a place link still parses, and filters, camera and found-progress round-trip', () => {
  const { parseMapHash, formatMapHash, encodeFound, decodeFound, MAP_CATS } = loadMapState();
  const regions = ['vice-city', 'leonida-keys'];
  assert.equal(parseMapHash('#p=vapid-stainer-55', { regions }).p, 'vapid-stainer-55');
  assert.equal(parseMapHash('#p=vapid-stainer-55', { regions }).cats, null);
  assert.equal(parseMapHash('p=vapid-stainer-55', { regions }).p, 'vapid-stainer-55');
  const parsed = parseMapHash('#p=vapid-stainer-55&cats=weapon,vehicle&region=vice-city&q=tank%20jet&hf=1&v=2d&x=1.5&y=-0.25&z=1.2&yaw=-0.18&pitch=0.92', { regions });
  assert.equal(parsed.p, 'vapid-stainer-55');
  // The parser runs in its own context, so copy arrays out before comparing.
  assert.deepEqual([...parsed.cats], ['weapon', 'vehicle']);
  assert.equal(parsed.region, 'vice-city');
  assert.equal(parsed.q, 'tank jet');
  assert.equal(parsed.hf, true);
  assert.equal(parsed.v, '2d');
  assert.equal(parsed.cam.dist, 1.2);
  assert.equal(parsed.cam.pitch, 0.92);
  const bad = parseMapHash('#p=Not_A_Place&cats=weapon,nope&region=liberty&z=0&pitch=4', { regions });
  assert.equal(bad.p, '');
  assert.deepEqual([...bad.cats], ['weapon']);
  assert.equal(bad.region, '');
  assert.equal(bad.cam, null);
  const hash = formatMapHash({
    p: 'vapid-stainer-55', cats: new Set(['vehicle', 'weapon']), region: 'vice-city', q: 'tank jet', hf: true, v: '2d',
    cam: { x: 1.5, y: -0.25, dist: 1.2, yaw: -0.18, pitch: 0.92 },
  });
  const again = parseMapHash(hash, { regions });
  assert.equal(again.p, 'vapid-stainer-55');
  assert.deepEqual([...again.cats], ['weapon', 'vehicle']);
  assert.equal(again.q, 'tank jet');
  assert.ok(Math.abs(again.cam.x - 1.5) < 1e-9);
  assert.equal(formatMapHash({ p: 'vapid-stainer-55', cats: new Set(MAP_CATS) }).includes('cats='), false);
  assert.equal(formatMapHash({}).includes('#'), false);
  const ids = ['skunk-ape', 'vapid-stainer-55', 'bayside-apartment-safehouse'];
  const code = encodeFound(ids);
  assert.match(code, /^L1\./);
  assert.deepEqual([...decodeFound(code)], [...ids].sort());
  assert.deepEqual([...decodeFound('L1.')], []);
  assert.equal(decodeFound('nope'), null);
  assert.equal(decodeFound(''), null);
  assert.equal(decodeFound('L1.!!!'), null);
});

test('exploration challenges are sourced, on the map, and carry no scraped shots', () => {
  const files = loadChallenges(root);
  assert.deepEqual(validateChallenges(files, root), []);
  const challenges = files.flatMap((d) => d.challenges);
  assert.equal(challenges.length, 10);
  assert.ok(challenges.every((c) => c.category === 'exploration'));
  assert.ok(challenges.every((c) => c.image === ''));
  const locs = challenges.flatMap((c) => c.locations);
  assert.equal(locs.length, 123);
  assert.ok(locs.every((l) => l.image === '' && l.mapRef.id && l.sources.length));
  const ids = new Set(locs.map((l) => l.id));
  assert.equal(ids.size, locs.length);
  const { parseMapHash, formatMapHash, MAP_CATS } = loadMapState();
  assert.equal(parseMapHash('#c=uw-underwater-001').c, 'uw-underwater-001');
  assert.equal(parseMapHash('#c=uw-underwater-001').cl, true);
  assert.equal(parseMapHash('#cl=0').cl, false);
  assert.equal(parseMapHash('#p=vapid-stainer-55').c, '');
  const hash = formatMapHash({ c: 'uw-underwater-001', cl: false });
  assert.match(hash, /c=uw-underwater-001/);
  assert.match(hash, /cl=0/);
  assert.equal(formatMapHash({ p: 'vapid-stainer-55', cats: new Set(MAP_CATS) }).includes('cl='), false);
  const built = spawnSync(process.execPath, ['tools/build-challenges.mjs', '--check'], { cwd: root, encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout + built.stderr);
});

test('a label note explains a label, and is plain text', () => {
  const d = base(); d.places[0] = { ...d.places[0], statusNote: '' };
  assert.match(validate(d, world).join(), /statusNote/);
  d.places[0].statusNote = 'Dexerto confirms it; <b>only</b> fan guides say where.';
  assert.equal(build(d, world).places[0].statusNote, 'Dexerto confirms it; only fan guides say where.');
});

test('a map card names its area once when the area is the region itself, and keeps real nesting', () => {
  const regions = Object.fromEntries(real.regions.map((r) => [r.id, r]));
  for (const file of ['map-gl.js', 'map.js']) {
    const src = readFileSync(join(root, 'dist', file), 'utf8');
    // Run the card's own two lines on sample places, so the test checks the shipped code.
    const m = src.match(/const where = (\[p\.area[^\n]*\]\.filter\(Boolean\));\r?\n\s*el\('card-where'\)\.textContent = (where\.filter[^\n]*);/);
    assert.ok(m, `${file}: the card-where lines are where the test expects them`);
    const label = new vm.Script(`(p) => { const where = ${m[1]}; return ${m[2]}; }`).runInNewContext({ REG: regions });
    assert.equal(label({ area: 'Vice City', region: 'vice-city' }), 'Vice City', `${file}: Vice City is not repeated`);
    assert.equal(label({ area: 'vice city', region: 'vice-city' }), 'vice city', `${file}: a repeat in other letter case is dropped too`);
    assert.equal(label({ area: 'Permit Keys', region: 'leonida-keys' }), 'Permit Keys · Leonida Keys', `${file}: a real area inside a region keeps both`);
    assert.equal(label({ area: '', region: null }), 'region not confirmed', `${file}: an unplaced spot still says so`);
  }
});
