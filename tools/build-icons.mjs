#!/usr/bin/env node
// Rasterise dist/favicon.svg into the PNG icons the manifest and Apple need.
// The mark is the favicon itself (dark square, bone ring, gold line, pink dot).
// Nothing here invents a new logo. Maskable art is the same mark, scaled to 80%
// so the ring and the line stay inside the centre safe zone; the field is the
// favicon's own background, edge to edge.
//   node tools/build-icons.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BG = [0x07, 0x07, 0x0a, 255];
const RING = [0xf3, 0xef, 0xe6, 255];
const LINE = [0xff, 0xae, 0x42, 255];
const DOT = [0xff, 0x4d, 0x8d, 255];

// Shapes from dist/favicon.svg, in paint order. A straight path has no fill.
function sample(x, y) {
  if (x < 0 || y < 0 || x > 32 || y > 32) return BG;
  let c = BG;
  const d = Math.hypot(x - 16, y - 16);
  if (d >= 11 && d <= 13) c = RING;
  if (x >= 14.5 && x <= 17.5 && y >= 3 && y <= 29) c = LINE;
  if (Math.hypot(x - 22, y - 16) <= 3.2) c = DOT;
  return c;
}

function render(size, maskable) {
  const k = maskable ? 0.8 : 1;
  const unit = (size * k) / 32;
  const n = 4;
  const data = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const x = (px + (i + 0.5) / n - size / 2) / unit + 16;
          const y = (py + (j + 0.5) / n - size / 2) / unit + 16;
          const c = sample(x, y);
          r += c[0]; g += c[1]; b += c[2]; a += c[3];
        }
      }
      const o = (py * size + px) * 4;
      const d = n * n;
      data[o] = Math.round(r / d);
      data[o + 1] = Math.round(g / d);
      data[o + 2] = Math.round(b / d);
      data[o + 3] = Math.round(a / d);
    }
  }
  return data;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, sum]);
}

function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    rgba.copy(raw, row + 1, y * size * 4, (y + 1) * size * 4);
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function pixel(rgba, size, x, y) {
  const o = (y * size + x) * 4;
  return [rgba[o], rgba[o + 1], rgba[o + 2], rgba[o + 3]];
}

const near = (got, want, slack = 2) => got.every((v, i) => Math.abs(v - want[i]) <= slack);

const jobs = [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['icon-512-maskable.png', 512, true],
  ['apple-touch-icon.png', 180, false],
];

for (const [name, size, maskable] of jobs) {
  const rgba = render(size, maskable);
  const k = maskable ? 0.8 : 1;
  const unit = (size * k) / 32;
  const at = (sx, sy) => [Math.round((sx - 16) * unit + size / 2), Math.round((sy - 16) * unit + size / 2)];
  const [dx, dy] = at(22, 16);
  const [lx, ly] = at(16, 16);
  const [bx, by] = [2, 2];
  if (!near(pixel(rgba, size, dx, dy), DOT)) throw new Error(name + ' lost the pink dot');
  if (!near(pixel(rgba, size, lx, ly), LINE)) throw new Error(name + ' lost the gold line');
  if (!near(pixel(rgba, size, bx, by), BG)) throw new Error(name + ' lost the background');
  const file = join(root, 'dist', name);
  writeFileSync(file, png(size, rgba));
  console.log('wrote dist/' + name + ' (' + size + 'px' + (maskable ? ', maskable' : '') + ')');
}
