/**
 * Generates the PNG app icons from the same geometry as public/icon.svg.
 * Kept in the repo so the binary assets can be reproduced without a design tool.
 *
 *   node scripts/make-icons.mjs
 */

import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = join(root, 'public');

/* ---------- PNG encoding ---------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function encodePng(width, height, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------- geometry ---------- */

const ACCENT = [0x2e, 0xe6, 0xa8];

function mix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function distanceToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lengthSq));
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function distanceToLowerArc(px, py, cx, cy, radius) {
  const angle = Math.atan2(py - cy, px - cx);
  if (angle >= 0 && angle <= Math.PI) return Math.abs(Math.hypot(px - cx, py - cy) - radius);
  return Math.min(Math.hypot(px - (cx - radius), py - cy), Math.hypot(px - (cx + radius), py - cy));
}

function roundedRectInside(px, py, size, radius) {
  const half = size / 2;
  const qx = Math.abs(px - half) - (half - radius);
  const qy = Math.abs(py - half) - (half - radius);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside <= 0;
}

/**
 * Draws the fork in a 512-unit space scaled into the icon.
 * `scale` shrinks the glyph for the maskable variant.
 */
function draw(size, { rounded, scale }) {
  const rgba = Buffer.alloc(size * size * 4);
  const unit = size / 512;
  const centre = size / 2;
  const strokeHalf = 13 * unit * scale;

  const glyph = (x, y) => {
    // Map into the 512-unit design space, centred on the icon.
    const ux = (x - centre) / (unit * scale) + 256;
    const uy = (y - centre) / (unit * scale) + 256;

    let d = Infinity;
    // Two prongs.
    d = Math.min(d, distanceToSegment(ux, uy, 176, 132, 176, 236));
    d = Math.min(d, distanceToSegment(ux, uy, 336, 132, 336, 236));
    // The U that joins them.
    d = Math.min(d, distanceToLowerArc(ux, uy, 256, 236, 80));
    // The stem.
    d = Math.min(d, distanceToSegment(ux, uy, 256, 316, 256, 380));
    if (d <= strokeHalf) return 'stroke';

    const dot = Math.hypot(ux - 256, uy - 316);
    if (dot <= 17 + strokeHalf * 0.4) return 'dot';
    return null;
  };

  const samples = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let inside = 0;
      let stroke = 0;
      let dot = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const px = x + (sx + 0.5) / samples;
          const py = y + (sy + 0.5) / samples;
          if (rounded && !roundedRectInside(px, py, size, (112 / 512) * size)) continue;
          inside++;
          const hit = glyph(px, py);
          if (hit === 'stroke') stroke++;
          else if (hit === 'dot') dot++;
        }
      }

      const total = samples * samples;
      const offset = (y * size + x) * 4;

      if (inside === 0) {
        rgba[offset + 3] = 0;
        continue;
      }

      const background = mix([0x1b, 0x23, 0x2c], [0x0a, 0x0c, 0x0f], y / size);
      let colour = background;

      const strokeCoverage = stroke / total;
      if (strokeCoverage > 0) colour = mix(colour, ACCENT, strokeCoverage);

      const dotCoverage = dot / total;
      if (dotCoverage > 0) colour = mix(colour, ACCENT, dotCoverage);

      rgba[offset] = colour[0];
      rgba[offset + 1] = colour[1];
      rgba[offset + 2] = colour[2];
      rgba[offset + 3] = Math.round((inside / total) * 255);
    }
  }
  return encodePng(size, size, rgba);
}

mkdirSync(publicDir, { recursive: true });
writeFileSync(join(publicDir, 'icon-192.png'), draw(192, { rounded: true, scale: 1 }));
writeFileSync(join(publicDir, 'icon-512.png'), draw(512, { rounded: true, scale: 1 }));
writeFileSync(join(publicDir, 'icon-maskable-512.png'), draw(512, { rounded: false, scale: 0.78 }));
console.log('icons written to public/');
