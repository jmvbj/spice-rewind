// Protel NETLIST 2.0 parser: line state machine. Pure, never throws.
import type {
  Component,
  ElectricalType,
  Net,
  NetlistModel,
  Pin,
  Result,
  Warning,
} from './types';

const HEADER_LABELS = ['DESIGNATOR', 'FOOTPRINT', 'PARTTYPE', 'DESCRIPTION'] as const;

function toElectricalType(raw: string): ElectricalType {
  switch (raw.trim().toLowerCase()) {
    case 'passive':
      return 'Passive';
    case 'input':
      return 'Input';
    case 'output':
      return 'Output';
    case 'bidirectional':
    case 'io':
      return 'Bidirectional';
    case 'power':
      return 'Power';
    case 'open':
    case 'opencollector':
    case 'open collector':
      return 'Open';
    default:
      return 'Unknown';
  }
}

/** Parse one pin line such as `U2-26 RP2354A-RUN Passive`. Returns null if malformed. */
function parsePinLine(line: string): Pin | null {
  const tokens = line.trim().split(/\s+/).filter((t) => t.length > 0);
  const first = tokens[0];
  if (first === undefined) return null;
  const dash = first.lastIndexOf('-');
  if (dash <= 0 || dash === first.length - 1) return null;
  const pin: Pin = {
    designator: first.slice(0, dash),
    pinId: first.slice(dash + 1),
  };
  if (tokens.length >= 3) {
    pin.partPinName = tokens.slice(1, -1).join(' ');
    pin.electricalType = toElectricalType(tokens[tokens.length - 1] ?? '');
  } else if (tokens.length === 2) {
    pin.partPinName = tokens[1];
  }
  return pin;
}

export function parseProtel(input: string, sourceName: string): Result<NetlistModel> {
  const warnings: Warning[] = [];
  if (input === null || input === undefined || input.trim() === '') {
    return { ok: false, error: { code: 'EMPTY', message: 'Netlist is empty' }, warnings };
  }

  let text = String(input);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const lines = text.split(/\r\n|\r|\n/);
  const n = lines.length;

  const components: Component[] = [];
  const nets: Net[] = [];

  const fail = (
    code: 'UNCLOSED_BLOCK' | 'PARSE',
    message: string,
    line: number,
  ): Result<NetlistModel> => ({ ok: false, error: { code, message, line }, warnings });

  let i = 0;
  while (i < n) {
    const line = (lines[i] ?? '').trim();

    if (line === '[') {
      const startLine = i + 1;
      i++;
      const header: string[] = [];
      for (const label of HEADER_LABELS) {
        if (i >= n) {
          return fail('UNCLOSED_BLOCK', `Unclosed component block starting at line ${startLine}`, startLine);
        }
        const got = (lines[i] ?? '').trim();
        if (got !== label) {
          return fail('PARSE', `Expected ${label} at line ${i + 1} in component block starting at line ${startLine}`, i + 1);
        }
        i++;
        if (i >= n) {
          return fail('UNCLOSED_BLOCK', `Unclosed component block starting at line ${startLine}`, startLine);
        }
        header.push((lines[i] ?? '').trim());
        i++;
      }

      const properties: Record<string, string> = {};
      let sentinel = false;
      while (i < n) {
        const keyRaw = lines[i] ?? '';
        const key = keyRaw.trim();
        if (key === '') {
          i++;
          continue;
        }
        if (key === '*') {
          sentinel = true;
          i++;
          break;
        }
        i++;
        const valRaw = i < n ? (lines[i] ?? '') : '';
        if (valRaw.trim() === '*') {
          // key with no value directly followed by the sentinel
          properties[key] = '';
          continue;
        }
        properties[key] = valRaw.trim();
        i++;
      }
      if (!sentinel) {
        return fail('UNCLOSED_BLOCK', `Unclosed component block starting at line ${startLine}`, startLine);
      }
      while (i < n && (lines[i] ?? '').trim() === '') i++;
      if (i >= n) {
        return fail('UNCLOSED_BLOCK', `Unclosed component block starting at line ${startLine}`, startLine);
      }
      if ((lines[i] ?? '').trim() !== ']') {
        return fail('PARSE', `Expected ']' at line ${i + 1} closing component block starting at line ${startLine}`, i + 1);
      }
      i++;

      const comp: Component = {
        designator: header[0] ?? '',
        footprint: header[1] ?? '',
        partType: header[2] ?? '',
        properties,
      };
      const value = properties['Value'] ?? properties['Name'];
      if (value !== undefined && value !== '') comp.value = value;
      components.push(comp);
      continue;
    }

    if (line === '(') {
      const startLine = i + 1;
      i++;
      while (i < n && (lines[i] ?? '').trim() === '') i++;
      if (i >= n) {
        return fail('UNCLOSED_BLOCK', `Unclosed net block starting at line ${startLine}`, startLine);
      }
      const name = (lines[i] ?? '').trim();
      if (name === ')') {
        return fail('PARSE', `Net block starting at line ${startLine} has no name`, startLine);
      }
      i++;
      const pins: Pin[] = [];
      let closed = false;
      while (i < n) {
        const pl = (lines[i] ?? '').trim();
        if (pl === ')') {
          closed = true;
          i++;
          break;
        }
        if (pl !== '') {
          const pin = parsePinLine(pl);
          if (pin) {
            pins.push(pin);
          } else {
            warnings.push({
              code: 'BAD_PIN_LINE',
              message: `Net ${name}: unrecognized pin line ${i + 1}: ${pl}`,
            });
          }
        }
        i++;
      }
      if (!closed) {
        return fail('UNCLOSED_BLOCK', `Unclosed net block starting at line ${startLine}`, startLine);
      }
      nets.push({ name, pins });
      continue;
    }

    i++;
  }

  const known = new Set(components.map((c) => c.designator));
  for (const net of nets) {
    for (const pin of net.pins) {
      if (!known.has(pin.designator)) {
        warnings.push({
          code: 'DANGLING_PIN',
          message: `Net ${net.name}: pin ${pin.designator}-${pin.pinId} references designator ${pin.designator} with no component block`,
        });
      }
    }
  }

  return {
    ok: true,
    value: { sourceName, format: 'protel', components, nets },
    warnings,
  };
}
