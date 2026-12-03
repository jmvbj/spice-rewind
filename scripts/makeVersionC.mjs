// Generates samples/versionC.net (and src/web/samples/versionC.net) from samples/versionB.net.
// Rev C is a pure re-annotation of rev B: several resistors and capacitors are renumbered, nothing else changes.
// Usage: node scripts/makeVersionC.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(root, 'samples', 'versionB.net');
const OUTS = [join(root, 'samples', 'versionC.net'), join(root, 'src', 'web', 'samples', 'versionC.net')];

/** old designator -> new designator */
const RENAMES = new Map([
  ['R1', 'R101'], ['R2', 'R102'], ['R3', 'R103'], ['R5', 'R105'], ['R6', 'R106'], ['R7', 'R107'],
  ['C1', 'C101'], ['C2', 'C102'], ['C3', 'C103'], ['C4', 'C104'], ['C5', 'C105'], ['C6', 'C106'],
]);

// latin1 round-trip keeps every byte (UTF-8 CJK text, CRLF, BOM) untouched outside the replaced tokens.
const text = readFileSync(SRC, 'latin1');
const lines = text.split('\r\n');

const existing = new Set();
for (let i = 0; i < lines.length - 1; i++) {
  if (lines[i] === 'DESIGNATOR') existing.add(lines[i + 1]);
}
for (const [from, to] of RENAMES) {
  if (!existing.has(from)) throw new Error(`rename source ${from} not present in versionB.net`);
  if (existing.has(to)) throw new Error(`rename target ${to} already exists in versionB.net`);
}

const counts = { header: 0, field: 0, pin: 0 };
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  const prev = i > 0 ? lines[i - 1] : '';
  // Component block: "DESIGNATOR\r\nR1" and "Designator\r\nR1".
  if ((prev === 'DESIGNATOR' || prev === 'Designator') && RENAMES.has(line)) {
    lines[i] = RENAMES.get(line);
    counts[prev === 'DESIGNATOR' ? 'header' : 'field']++;
    continue;
  }
  // Net block pin line: "R6-1 Res_0603-1 Input   " (designator is the token before the first '-').
  const m = /^([A-Za-z]+\d+)-(\S+ .*)$/.exec(line);
  if (m && RENAMES.has(m[1])) {
    lines[i] = `${RENAMES.get(m[1])}-${m[2]}`;
    counts.pin++;
  }
}

const out = lines.join('\r\n');
for (const f of OUTS) writeFileSync(f, out, 'latin1');
console.log(`versionC.net written (${out.length} bytes); replaced`, counts);
