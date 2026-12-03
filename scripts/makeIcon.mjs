// Generates the amber CRT app icon: build/icon.png (512x512) and build/icon.ico (16..256).
// No dependencies: PNG is written with node:zlib deflate + CRC32; ICO embeds PNG images.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'build');
const N = 512;
const BG = [0x0b, 0x07, 0x02];
const AMBER = [0xff, 0xb0, 0x00];

// ---- 5x7 blocky pixel font (only the glyphs needed) ----
const GLYPHS = {
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
};

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** Signed distance to a rounded square centred in the canvas (negative inside). */
function sdRoundRect(x, y, half, radius) {
  const qx = Math.abs(x - N / 2) - (half - radius);
  const qy = Math.abs(y - N / 2) - (half - radius);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - radius;
}

/** Separable box blur applied `passes` times (approximates a gaussian). */
function blur(src, radius, passes) {
  let a = Float32Array.from(src);
  let b = new Float32Array(src.length);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < N; y++) {
      let sum = 0;
      for (let x = -radius; x <= radius; x++) sum += a[y * N + Math.min(N - 1, Math.max(0, x))];
      for (let x = 0; x < N; x++) {
        b[y * N + x] = sum / (2 * radius + 1);
        sum += a[y * N + Math.min(N - 1, x + radius + 1)] - a[y * N + Math.max(0, x - radius)];
      }
    }
    for (let x = 0; x < N; x++) {
      let sum = 0;
      for (let y = -radius; y <= radius; y++) sum += b[Math.min(N - 1, Math.max(0, y)) * N + x];
      for (let y = 0; y < N; y++) {
        a[y * N + x] = sum / (2 * radius + 1);
        sum += b[Math.min(N - 1, y + radius + 1) * N + x] - b[Math.max(0, y - radius) * N + x];
      }
    }
  }
  return a;
}

/** Renders the 512x512 icon as straight-alpha RGBA. */
function render() {
  // Letter mask: "SR" with a thin gap between pixel cells for a CRT-dot look, plus a waveform underneath.
  const cell = 30;
  const cols = 11;
  const rows = 7;
  const x0 = Math.round((N - cols * cell) / 2);
  const y0 = 120;
  const text = new Float32Array(N * N);
  const fillCell = (cx, cy) => {
    for (let y = cy * cell + 3; y < (cy + 1) * cell - 3; y++) {
      for (let x = cx * cell + 3; x < (cx + 1) * cell - 3; x++) text[(y0 + y) * N + x0 + x] = 1;
    }
  };
  ['S', 'R'].forEach((ch, gi) => {
    GLYPHS[ch].forEach((row, r) => {
      for (let c = 0; c < 5; c++) if (row[c] === '#') fillCell(gi * 6 + c, r);
    });
  });
  // Waveform: sine-ish trace, 8 px thick, below the letters.
  const wave = new Float32Array(N * N);
  const wy = 400;
  for (let x = 96; x < N - 96; x++) {
    const t = (x - 96) / (N - 192);
    const yc = wy - Math.sin(t * Math.PI * 4) * 22 * Math.sin(t * Math.PI);
    for (let dy = -4; dy <= 4; dy++) wave[Math.round(yc + dy) * N + x] = 1;
  }
  const glyphs = new Float32Array(N * N);
  for (let i = 0; i < glyphs.length; i++) glyphs[i] = Math.max(text[i], wave[i]);
  const glowWide = blur(glyphs, 14, 3);
  const glowTight = blur(glyphs, 5, 2);

  const out = new Uint8ClampedArray(N * N * 4);
  const half = N / 2 - 6;
  const radius = 96;
  const inset = 34;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const d = sdRoundRect(px, py, half, radius);
      const cover = clamp01(0.5 - d);
      if (cover <= 0) continue;
      const ring = Math.abs(sdRoundRect(px, py, half - inset, radius - inset * 0.8));
      const ringCore = clamp01(1.5 - Math.max(0, ring - 3.5));
      const ringGlow = Math.exp(-ring / 16) * 0.55 + Math.exp(-ring / 5) * 0.35;
      const i = y * N + x;
      // Faint vignette on the CRT face.
      const vig = 1 - 0.25 * clamp01((Math.hypot(px - N / 2, py - N / 2) - 150) / 150);
      let intensity = clamp01(ringCore + ringGlow * (1 - ringCore) + glyphs[i] + glowTight[i] * 0.55 + glowWide[i] * 0.8);
      // Scanlines: dim every 4th row pair, only on lit/dark alike, but subtle.
      const scan = y % 4 < 2 ? 1 : 0.8;
      intensity = clamp01(intensity * scan);
      // Phosphor core brightens toward pale amber.
      const hot = clamp01((glyphs[i] + ringCore - 0.6) * 1.2) * 0.35;
      const o = i * 4;
      for (let k = 0; k < 3; k++) {
        const base = BG[k] * vig * (y % 4 < 2 ? 1 : 0.7);
        const lit = AMBER[k] + (255 - AMBER[k]) * hot;
        out[o + k] = base + (lit - base) * intensity;
      }
      out[o + 3] = Math.round(cover * 255);
    }
  }
  return out;
}

/** Area-resamples straight-alpha RGBA from N to `size` (premultiplied averaging, 4x4 subsamples). */
function resample(rgba, size) {
  if (size === N) return rgba;
  const out = new Uint8ClampedArray(size * size * 4);
  const s = N / size;
  const sub = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < sub; sy++) {
        for (let sx = 0; sx < sub; sx++) {
          const ix = Math.min(N - 1, Math.floor((x + (sx + 0.5) / sub) * s));
          const iy = Math.min(N - 1, Math.floor((y + (sy + 0.5) / sub) * s));
          const o = (iy * N + ix) * 4;
          const al = rgba[o + 3] / 255;
          r += rgba[o] * al; g += rgba[o + 1] * al; b += rgba[o + 2] * al; a += al;
        }
      }
      const o = (y * size + x) * 4;
      const cnt = sub * sub;
      if (a > 0) {
        out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a;
      }
      out[o + 3] = Math.round((a / cnt) * 255);
    }
  }
  return out;
}

// ---- PNG encoder ----
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(rgba, size) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, rgba.byteOffset + y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIco(images) {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const entries = images.map(({ size, png }) => {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;
    e[1] = size >= 256 ? 0 : size;
    e.writeUInt16LE(1, 4); // planes
    e.writeUInt16LE(32, 6); // bpp
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += png.length;
    return e;
  });
  return Buffer.concat([head, ...entries, ...images.map((i) => i.png)]);
}

const base = render();
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'icon.png'), encodePng(base, N));
const sizes = [16, 24, 32, 48, 64, 128, 256];
const ico = encodeIco(sizes.map((size) => ({ size, png: encodePng(resample(base, size), size) })));
writeFileSync(join(OUT, 'icon.ico'), ico);
console.log(`wrote build/icon.png (${N}x${N}) and build/icon.ico (${sizes.join(', ')})`);
