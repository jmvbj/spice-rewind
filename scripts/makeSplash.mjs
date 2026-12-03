// Generates build/splash.bmp: the image the portable exe shows while it unpacks itself.
// No dependencies: a 24-bit BMP is written by hand and the text uses a small 5x7 pixel font.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'build');
const W = 600;
const H = 300;
const BG = [0x0b, 0x07, 0x02];
const AMBER = [0xff, 0xb0, 0x00];
const DIM = [0x7a, 0x53, 0x00];

const GLYPHS = {
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  I: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '#####'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'],
  N: ['#...#', '##..#', '##..#', '#.#.#', '#..##', '#..##', '#...#'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  G: ['.####', '#....', '#....', '#.###', '#...#', '#...#', '.####'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.....', '..#..'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
};

const pixels = new Uint8Array(W * H * 3); // RGB, top-down
for (let i = 0; i < W * H; i++) pixels.set(BG, i * 3);

function put(x, y, c) {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  pixels.set(c, (y * W + x) * 3);
}

function drawText(text, cell, y0, color) {
  const width = text.length * 6 * cell - cell;
  const x0 = Math.round((W - width) / 2);
  [...text].forEach((ch, gi) => {
    const g = GLYPHS[ch] ?? GLYPHS[' '];
    g.forEach((row, r) => {
      for (let c = 0; c < 5; c++) {
        if (row[c] !== '#') continue;
        for (let dy = 1; dy < cell - 1; dy++) {
          for (let dx = 1; dx < cell - 1; dx++) put(x0 + (gi * 6 + c) * cell + dx, y0 + r * cell + dy, color);
        }
      }
    });
  });
}

// Frame, title, subtitle and a static "progress" bar.
for (let x = 0; x < W; x++) for (const y of [8, 9, H - 10, H - 9]) put(x, y, DIM);
for (let y = 8; y < H - 8; y++) for (const x of [8, 9, W - 10, W - 9]) put(x, y, DIM);
drawText('SPICE REWIND', 7, 84, AMBER);
drawText('LOADING...', 4, 170, DIM);
for (let x = 150; x < W - 150; x++) for (let y = 232; y < 238; y++) put(x, y, x < 150 + (W - 300) * 0.35 ? AMBER : DIM);
// Scanlines.
for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x++) {
  const o = (y * W + x) * 3;
  pixels[o] = Math.round(pixels[o] * 0.78);
  pixels[o + 1] = Math.round(pixels[o + 1] * 0.78);
  pixels[o + 2] = Math.round(pixels[o + 2] * 0.78);
}

// 24-bit BMP: bottom-up rows, each padded to a multiple of 4 bytes, BGR order.
const rowSize = Math.ceil((W * 3) / 4) * 4;
const data = Buffer.alloc(rowSize * H);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const s = (y * W + x) * 3;
    const d = (H - 1 - y) * rowSize + x * 3;
    data[d] = pixels[s + 2];
    data[d + 1] = pixels[s + 1];
    data[d + 2] = pixels[s];
  }
}
const header = Buffer.alloc(54);
header.write('BM', 0, 'ascii');
header.writeUInt32LE(54 + data.length, 2);
header.writeUInt32LE(54, 10);
header.writeUInt32LE(40, 14);
header.writeInt32LE(W, 18);
header.writeInt32LE(H, 22);
header.writeUInt16LE(1, 26);
header.writeUInt16LE(24, 28);
header.writeUInt32LE(data.length, 34);
header.writeInt32LE(2835, 38);
header.writeInt32LE(2835, 42);
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'splash.bmp'), Buffer.concat([header, data]));
console.log(`wrote build/splash.bmp (${W}x${H})`);