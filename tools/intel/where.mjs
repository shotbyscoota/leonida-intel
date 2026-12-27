// The "Where" line on guide pages, cards and the map preview label: the area, then the region.
// Many areas already name their region ("Tequesta, Vice City", "East of Ambrosia"), so adding it
// again would read "Tequesta, Vice City, Vice City". The region is added only when the area does not
// already name it as whole words; a district inside a city ("Vice Beach", "Tequesta") still gets it.
// dist/intel/intel.js carries the same whereText for search result cards; tools/test-intel.mjs checks
// that both copies are identical.
export function placeWhere(loc) {
  return loc ? whereText(loc.area, loc.regionName) : '';
}
export function whereText(area, region) {
  area = String(area || '').trim(); region = String(region || '').trim();
  const key = (s) => s.toLowerCase().replace(/\s+/g, ' ');
  const names = (text, name) => new RegExp(`(^|[^a-z0-9])${key(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(key(text));
  // "Downtown Vice City, Vice City (Vice-Dale County)": a part the part before it already names is dropped, its brackets kept
  const parts = [];
  let depth = 0, cur = '';
  for (const ch of area) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && !depth) { parts.push(cur.trim()); cur = ''; } else cur += ch;
  }
  parts.push(cur.trim());
  const kept = [];
  for (const p of parts.filter(Boolean)) {
    const core = p.replace(/\s*\([^)]*\)\s*$/, '');
    const prev = kept[kept.length - 1];
    if (prev && core && names(prev, core)) { const tail = p.slice(core.length).trim(); if (tail) kept[kept.length - 1] = `${prev} ${tail}`; continue; }
    kept.push(p);
  }
  const place = kept.join(', ');
  if (!place || !region) return place || region;
  return names(place, region) ? place : `${place}, ${region}`;
}
