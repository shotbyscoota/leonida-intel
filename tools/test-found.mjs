// Shared found list: one localStorage array for the map and the guide pages.
//   node --test tools/test-found.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildModel, readJSON, P } from './intel/lib.mjs';
import {
  KEY, PLACE_ID, CAT_NOUN, foundSentence, parseFound, toggleId, replaceKnown,
  countIn, writeFound, foundFromStorageEvent,
} from './lib/found.mjs';

const places = readJSON(P('content/map/places.json')).places;
const byCat = {};
const placeIds = new Set();
for (const p of places) {
  placeIds.add(p.id);
  (byCat[p.cat] ||= []).push(p.id);
}
const watchTotal = byCat.watch.length;

function walkHtml(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walkHtml(f, out);
    else if (e.name.endsWith('.html')) out.push(f);
  }
  return out;
}

function memStorage(seed) {
  const disk = new Map(seed ? Object.entries(seed) : []);
  return {
    disk,
    getItem(k) { return disk.has(k) ? disk.get(k) : null; },
    setItem(k, v) { disk.set(k, String(v)); },
  };
}

test('the stored list stays a sorted JSON array under leonida-found-v1', () => {
  assert.equal(KEY, 'leonida-found-v1');
  const existing = JSON.stringify(['skunk-ape', 'watch-southside-trap-house-ashore'].sort());
  assert.deepEqual(parseFound(existing), ['skunk-ape', 'watch-southside-trap-house-ashore'].sort());
  const store = memStorage();
  const written = writeFound(store, parseFound(existing));
  assert.equal(store.getItem(KEY), JSON.stringify(written));
  assert.equal(store.getItem(KEY), existing);
  assert.deepEqual(parseFound('["b-two","a-one","b-two"]'), ['a-one', 'b-two']);
  assert.deepEqual(parseFound(null), []);
  assert.deepEqual(parseFound(''), []);
  assert.deepEqual(parseFound('nope'), []);
  assert.deepEqual(parseFound('{"a":1}'), []);
  assert.deepEqual(parseFound('[1,null,"OK","good-id","good-id"]'), ['good-id']);
  assert.equal(PLACE_ID.test('watch-southside-trap-house-ashore'), true);
  assert.equal(places.every((p) => PLACE_ID.test(p.id)), true);
});

test('a guide toggle keeps every other id, and a map save keeps ids it does not list', () => {
  const store = memStorage();
  store.setItem(KEY, JSON.stringify(['skunk-ape', 'watch-southside-trap-house-ashore']));
  const added = toggleId(parseFound(store.getItem(KEY)), 'watch-capri-bedroom-side-table');
  writeFound(store, added);
  const raw = store.getItem(KEY);
  const parsed = JSON.parse(raw);
  assert.ok(Array.isArray(parsed));
  assert.deepEqual(parsed, [...parsed].sort());
  for (const id of ['skunk-ape', 'watch-southside-trap-house-ashore', 'watch-capri-bedroom-side-table']) {
    assert.equal(parsed.includes(id), true, id);
  }
  assert.equal(foundFromStorageEvent('intel:done', raw), null);
  assert.deepEqual(foundFromStorageEvent(KEY, raw), parsed);
  assert.deepEqual(foundFromStorageEvent(null, null), []);
  const off = toggleId(parsed, 'watch-southside-trap-house-ashore');
  assert.equal(off.includes('watch-southside-trap-house-ashore'), false);
  assert.equal(off.includes('skunk-ape'), true);
  assert.equal(countIn(off, byCat.watch), 1);
  assert.equal(foundSentence(1, watchTotal, 'watches'), `1 of ${watchTotal} watches found`);
  const known = ['skunk-ape', 'watch-southside-trap-house-ashore', 'watch-capri-bedroom-side-table'];
  const kept = replaceKnown(['legacy-pin', ...parsed], known, off);
  assert.equal(kept.includes('legacy-pin'), true);
  assert.equal(kept.includes('watch-capri-bedroom-side-table'), true);
  assert.equal(kept.includes('watch-southside-trap-house-ashore'), false);
  assert.deepEqual(toggleId(['a-one'], 'Not_Valid'), ['a-one']);
  assert.equal(countIn(new Set(['a']), ['a', 'b']), 1);
});

test('place pages carry the pin id the map already stores', () => {
  const m = buildModel();
  const w = m.guides.find((g) => g.id === 'watch-southside-trap-house-ashore');
  assert.equal(w.location.placeId, 'watch-southside-trap-house-ashore');
  assert.equal(w.location.placeCat, 'watch');
  assert.equal(w.mapLink, '/map#p=watch-southside-trap-house-ashore');
  const hub = m.guides.find((g) => g.id === 'gta-6-luxury-watches-all-locations');
  assert.equal(hub.location, null);
});

test('the map and the guide pages share one parser and listen for other tabs', () => {
  const map = fs.readFileSync(P('dist/map.js'), 'utf8');
  const html = fs.readFileSync(P('dist/map.html'), 'utf8');
  assert.match(map, /leonida-found-v1/);
  assert.match(map, /window\.LeonidaFound/);
  assert.match(map, /LF\.parseFound/);
  assert.match(map, /LF\.writeFound/);
  assert.match(map, /LF\.replaceKnown/);
  assert.match(map, /addEventListener\('storage'/);
  assert.ok(html.indexOf('src="/found.mjs"') < html.indexOf('id="map-src"'), 'found.mjs runs before the map renderer');
  // the canvas renderer is a link the page turns into a script only without WebGL2; the GPU map is a module after found.mjs
  assert.match(html, /id="map-src" href="map\.[0-9a-f]{10}\.js"/);
  assert.ok(html.indexOf('src="/found.mjs"') < html.indexOf('id="map-gl-src"'), 'found.mjs runs before the GPU map');
  const gl = fs.readFileSync(P('dist/map-gl.js'), 'utf8');
  for (const re of [/leonida-found-v1/, /window\.LeonidaFound/, /LF\.parseFound/, /LF\.writeFound/, /LF\.replaceKnown/, /addEventListener\('storage'/]) assert.match(gl, re, 'the GPU map keeps found ticks the same way');
  const intel = fs.readFileSync(P('dist/intel/intel.js'), 'utf8');
  assert.match(intel, /import\('\/found\.mjs'\)/);
  assert.match(intel, /foundFromStorageEvent/);
  assert.match(intel, /data-found-toggle/);
  assert.match(intel, /Array\.isArray\(v\)/, 'category totals are the id arrays in found-sets.js');
  assert.equal(fs.readFileSync(P('dist/found.mjs'), 'utf8'), fs.readFileSync(P('tools/lib/found.mjs'), 'utf8'));
});

test('generated checklist markup uses places.json totals and real pin ids', () => {
  const setsSrc = fs.readFileSync(P('dist/data/found-sets.js'), 'utf8');
  const sets = JSON.parse(setsSrc.replace(/^[\s\S]*?window\.LEONIDA_FOUND_SETS=/, '').replace(/;\s*$/, ''));
  assert.equal(sets.v, 1);
  assert.deepEqual(sets.cats.watch, [...byCat.watch].sort());
  assert.equal(sets.cats.watch.length, watchTotal);
  for (const [cat, ids] of Object.entries(sets.cats)) {
    assert.deepEqual(ids, [...(byCat[cat] || [])].sort(), cat);
    assert.ok(CAT_NOUN[cat], `noun for ${cat}`);
  }

  const page = fs.readFileSync(P('dist/intel/collectibles/watch-southside-trap-house-ashore/index.html'), 'utf8');
  assert.match(page, /data-found-toggle="watch-southside-trap-house-ashore"/);
  assert.match(page, /aria-pressed="false"/);
  assert.match(page, /Mark found/);
  assert.match(page, new RegExp(`<span data-found-n>0</span> of ${watchTotal} watches found`));
  assert.match(page, /Same list as the map\. Saved in this browser\./);
  assert.match(page, /src="\/data\/found-sets\.js"/);
  assert.match(page, /href="\/found\.mjs"/);
  assert.equal([...page.matchAll(/data-found-toggle="([^"]+)"/g)].map((m) => m[1]).join(','), 'watch-southside-trap-house-ashore');
  assert.match(page, /class="st corroborated"/);
  assert.doesNotMatch(page, /Leonida Intel/);

  const hub = fs.readFileSync(P('dist/intel/collectibles/gta-6-luxury-watches-all-locations/index.html'), 'utf8');
  assert.match(hub, new RegExp(`of ${watchTotal} watches found`));
  const hubPins = [...new Set([...hub.matchAll(/\/map#p=([a-z0-9-]+)/g)].map((m) => m[1]))].sort();
  const hubToggles = [...new Set([...hub.matchAll(/data-found-toggle="([^"]+)"/g)].map((m) => m[1]))].sort();
  assert.deepEqual(hubToggles, hubPins);
  assert.equal(hubToggles.includes('watch-southside-trap-house-ashore'), true);
  assert.equal(hubToggles.includes('watch-rialto-islands-gene-haute-grandeur'), false);
  assert.ok(hubToggles.length >= 30 && hubToggles.length < watchTotal);

  const flip = fs.readFileSync(P('dist/intel/beginner-guides/flip-car/index.html'), 'utf8');
  assert.doesNotMatch(flip, /data-found-toggle|data-found-count|found-sets\.js/);

  const rare = fs.readFileSync(P('dist/intel/rare-vehicles/index.html'), 'utf8');
  assert.match(rare, new RegExp(`of ${byCat.vehicle.length} vehicles found`));

  const collectibles = fs.readFileSync(P('dist/intel/collectibles/index.html'), 'utf8');
  const colToggles = [...collectibles.matchAll(/data-found-toggle="([^"]+)"/g)].map((m) => m[1]);
  const colCats = new Set(colToggles.map((id) => places.find((p) => p.id === id)?.cat));
  assert.ok(colCats.size > 1, 'collectibles lists more than one pin category');
  assert.equal([...collectibles.matchAll(/data-found-cat="/g)].length, 0);

  const privacy = fs.readFileSync(P('dist/privacy/index.html'), 'utf8');
  assert.match(privacy, /<code>leonida-found-v1<\/code> — map pins and guide pages you mark as found/);
  assert.doesNotMatch(privacy, /map spots you tick as found/);

  for (const file of walkHtml(P('dist'))) {
    const html = fs.readFileSync(file, 'utf8');
    const rel = path.relative(P('dist'), file);
    const toggles = [...html.matchAll(/data-found-toggle="([^"]+)"/g)].map((m) => m[1]);
    for (const id of toggles) assert.ok(placeIds.has(id), `${rel} unknown pin ${id}`);
    const cats = [...new Set([...html.matchAll(/data-found-cat="([^"]+)"/g)].map((m) => m[1]))];
    for (const cat of cats) {
      assert.ok(html.includes(`of ${byCat[cat].length} ${CAT_NOUN[cat].many} found`), `${rel} ${cat}`);
    }
    const needsScript = toggles.length || html.includes('data-found-count');
    assert.equal(html.includes('src="/data/found-sets.js"'), !!needsScript, rel);
    if (!needsScript) assert.equal(html.includes('/found.mjs'), rel === 'map.html', rel);
  }
});
