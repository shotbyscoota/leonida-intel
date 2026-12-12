// Shared "found" list for the map and the guide pages.
// One localStorage key, one JSON array of place ids, sorted. The map has used this
// shape since the checklist first shipped, so an existing list still loads.
// Nothing here touches the network. The browser copy is dist/found.mjs (the build
// copies this file). Guide pages and the map both call these functions.

export const KEY = 'leonida-found-v1';
export const PLACE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// Nouns for the live "x of y" line. Totals come from content/map/places.json;
// these words are only the map's own category names, pluralised.
export const CAT_NOUN = {
  weapon: { one: 'weapon', many: 'weapons' },
  vehicle: { one: 'vehicle', many: 'vehicles' },
  secret: { one: 'secret', many: 'secrets' },
  meditation: { one: 'meditation spot', many: 'meditation spots' },
  money: { one: 'money spot', many: 'money spots' },
  mission: { one: 'mission', many: 'missions' },
  landmark: { one: 'landmark', many: 'landmarks' },
  service: { one: 'shop', many: 'shops' },
  watch: { one: 'watch', many: 'watches' },
};

export function foundSentence(n, total, many) {
  return `${n} of ${total} ${many} found`;
}

/** Parse a stored value. Bad JSON, a non-array, or junk entries become a sorted id list. */
export function parseFound(raw) {
  if (raw == null || raw === '') return [];
  let data;
  try { data = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(data)) return [];
  const seen = new Set();
  const out = [];
  for (const id of data) {
    if (typeof id !== 'string' || !PLACE_ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  out.sort();
  return out;
}

/** Add id if missing, remove it if present. Other ids stay, including ones this page does not show. */
export function toggleId(ids, id) {
  const cur = [...ids];
  if (typeof id !== 'string' || !PLACE_ID.test(id)) return cur.sort();
  const set = new Set(cur);
  if (set.has(id)) set.delete(id);
  else set.add(id);
  return [...set].sort();
}

/**
 * Replace the on/off state of ids this surface knows about.
 * Ids that are not in knownIds stay in the list, so a newer guide page and an
 * older map do not wipe each other's ticks.
 * onIds may be an array or a Set.
 */
export function replaceKnown(previous, knownIds, onIds) {
  const known = knownIds instanceof Set ? knownIds : new Set(knownIds);
  const on = onIds instanceof Set ? onIds : new Set(onIds);
  const next = [];
  const seen = new Set();
  for (const id of previous) {
    if (typeof id !== 'string' || !PLACE_ID.test(id) || known.has(id) || seen.has(id)) continue;
    seen.add(id);
    next.push(id);
  }
  for (const id of on) {
    if (typeof id !== 'string' || !PLACE_ID.test(id) || !known.has(id) || seen.has(id)) continue;
    seen.add(id);
    next.push(id);
  }
  next.sort();
  return next;
}

export function countIn(ids, members) {
  const have = ids instanceof Set ? ids : new Set(ids);
  let n = 0;
  for (const id of members || []) if (have.has(id)) n++;
  return n;
}

/** Write the canonical JSON array. Returns the ids that were stored. */
export function writeFound(storage, ids) {
  const next = parseFound(JSON.stringify([...ids]));
  storage.setItem(KEY, JSON.stringify(next));
  return next;
}

/**
 * Value for a `storage` event. null means "not our key" (leave the page alone).
 * An array means the other tab changed the list, or cleared storage.
 */
export function foundFromStorageEvent(key, newValue) {
  if (key == null) return [];
  if (key !== KEY) return null;
  return parseFound(newValue);
}

const api = { KEY, PLACE_ID, CAT_NOUN, foundSentence, parseFound, toggleId, replaceKnown, countIn, writeFound, foundFromStorageEvent };
if (typeof globalThis.window !== 'undefined') globalThis.window.LeonidaFound = api;
