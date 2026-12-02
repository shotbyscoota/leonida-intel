/* Leonida Intel · World decode.
   The page fetches data/leonida.<hash>.js once and hands this worker the bytes. Decoding happens
   here, off the main thread, and the typed arrays are transferred back. The page draws the light
   outline and the pins first; the buildings fade in when this finishes. Keep the maths in step
   with decodeLine / decodeWorld in map.js (the fallback when a worker is not available). */
'use strict';
const U = 0.032, MX0 = 400, MY0 = 488;

function decodeLine(a, QK) {
  const n = a.length >> 1, o = new Float32Array(n * 2);
  let X = 0, Y = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    X += a[2 * i]; Y += a[2 * i + 1];
    const x = (X * QK - MX0) * U, y = (MY0 - Y * QK) * U;
    o[2 * i] = x; o[2 * i + 1] = y;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  o.bb = [x0, y0, x1, y1];
  return o;
}
function decodePolys(list, QK) {
  return (list || []).map((poly) => {
    const rings = poly.map((ring) => decodeLine(ring, QK));
    rings.bb = rings[0].bb;
    return rings;
  });
}
function decodeWorld(c) {
  const QK = 1 / (c.q || 20);
  const L = (list) => (list || []).map((a) => decodeLine(a, QK));
  const bld = [];
  for (const list of [c.bld, c.blk]) for (const [hm, a] of list || []) {
    let pts = decodeLine(a, QK); const n = pts.length >> 1;
    if (n < 3) continue;
    let ar = 0, cx = 0, cy = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      ar += pts[2 * i] * pts[2 * j + 1] - pts[2 * j] * pts[2 * i + 1];
      cx += pts[2 * i]; cy += pts[2 * i + 1];
    }
    if (ar < 0) {
      const r = new Float32Array(pts.length);
      for (let i = 0; i < n; i++) { r[2 * i] = pts[2 * (n - 1 - i)]; r[2 * i + 1] = pts[2 * (n - 1 - i) + 1]; }
      r.bb = pts.bb; pts = r;
    }
    cx /= n; cy /= n; let rad = 0;
    for (let i = 0; i < n; i++) rad = Math.max(rad, Math.hypot(pts[2 * i] - cx, pts[2 * i + 1] - cy));
    bld.push({ h: hm / 1000, pts, n, cx, cy, rad, cls: hm >= 120 ? 2 : hm >= 40 ? 1 : 0 });
  }
  const R = c.roads || {};
  return {
    land: decodePolys(c.land, QK), shallow: decodePolys(c.shallow, QK), park: decodePolys(c.park, QK),
    sand: decodePolys(c.sand, QK), urban: decodePolys(c.urban, QK), paved: decodePolys(c.paved, QK),
    hw: L(R.highway), main: L(R.main), st: L(R.street), minor: L(R.minor),
    rail: L(c.rail), road: decodePolys(c.road, QK), bld,
  };
}
function packLines(list) {
  let nPts = 0;
  for (const a of list) nPts += a.length;
  const pts = new Float32Array(nPts), bb = new Float32Array(list.length * 4), off = new Uint32Array(list.length);
  let p = 0;
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    off[i] = a.length; pts.set(a, p); p += a.length;
    const b = a.bb; bb[i * 4] = b[0]; bb[i * 4 + 1] = b[1]; bb[i * 4 + 2] = b[2]; bb[i * 4 + 3] = b[3];
  }
  return { pts, bb, off };
}
function packPolys(list) {
  let nRings = 0, nPts = 0;
  for (const poly of list) { nRings += poly.length; for (const a of poly) nPts += a.length; }
  const pts = new Float32Array(nPts), bb = new Float32Array(nRings * 4), off = new Uint32Array(nRings), rings = new Uint16Array(list.length);
  let p = 0, ri = 0;
  for (let i = 0; i < list.length; i++) {
    rings[i] = list[i].length;
    for (const a of list[i]) {
      off[ri] = a.length; pts.set(a, p); p += a.length;
      const b = a.bb; bb[ri * 4] = b[0]; bb[ri * 4 + 1] = b[1]; bb[ri * 4 + 2] = b[2]; bb[ri * 4 + 3] = b[3];
      ri++;
    }
  }
  return { pts, bb, off, rings };
}
function packBld(list) {
  let nPts = 0;
  for (const b of list) nPts += b.pts.length;
  const pts = new Float32Array(nPts), bb = new Float32Array(list.length * 4), off = new Uint32Array(list.length);
  const h = new Float32Array(list.length), cx = new Float32Array(list.length), cy = new Float32Array(list.length), r = new Float32Array(list.length), cls = new Uint8Array(list.length);
  let p = 0;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    off[i] = b.pts.length; pts.set(b.pts, p); p += b.pts.length;
    const box = b.pts.bb; bb[i * 4] = box[0]; bb[i * 4 + 1] = box[1]; bb[i * 4 + 2] = box[2]; bb[i * 4 + 3] = box[3];
    h[i] = b.h; cx[i] = b.cx; cy[i] = b.cy; r[i] = b.rad; cls[i] = b.cls;
  }
  return { pts, bb, off, h, cx, cy, r, cls };
}
function buffersOf(obj, out) {
  for (const v of Object.values(obj)) {
    if (ArrayBuffer.isView(v)) out.push(v.buffer);
    else if (v && typeof v === 'object') buffersOf(v, out);
  }
  return out;
}

self.onmessage = async (e) => {
  try {
    // Low priority so the place list and the renderer use the connection first. One request only:
    // a preload of the same file does not reach a worker, so the page must not fetch it as well.
    const res = await fetch(new URL(e.data, self.location.href), { priority: 'low' });
    if (!res.ok) throw new Error('world ' + res.status);
    const text = new TextDecoder().decode(await res.arrayBuffer());
    const mark = 'window.LEONIDA_WORLD = ';
    const at = text.indexOf(mark);
    if (at < 0) throw new Error('world file');
    const src = JSON.parse(text.slice(at + mark.length).trim().replace(/;\s*$/, ''));
    const world = decodeWorld(src);
    const packed = { ok: true, polys: {}, lines: {}, bld: packBld(world.bld) };
    for (const k of ['land', 'shallow', 'park', 'sand', 'urban', 'paved', 'road']) packed.polys[k] = packPolys(world[k]);
    for (const k of ['hw', 'main', 'st', 'minor', 'rail']) packed.lines[k] = packLines(world[k]);
    const bufs = [...new Set(buffersOf(packed, []))];
    self.postMessage(packed, bufs);
  } catch (err) {
    self.postMessage({ ok: false, error: String(err && err.message || err) });
  }
};
