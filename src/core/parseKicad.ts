// KiCad S-expression netlist parser. Pure: no Node/DOM/Electron imports.

import type {
  Component,
  ElectricalType,
  EngineError,
  Net,
  NetlistModel,
  Pin,
  Result,
  Warning,
} from './types';

interface Atom {
  kind: 'atom';
  value: string;
  line: number;
}

interface SList {
  kind: 'list';
  items: SNode[];
  line: number;
}

type SNode = Atom | SList;

class SexprError extends Error {
  readonly engine: EngineError;
  constructor(engine: EngineError) {
    super(engine.message);
    this.engine = engine;
  }
}

/** Reads the first S-expression of the input into a node tree (iterative, no recursion). */
function readSexpr(text: string): SList {
  const root: SList = { kind: 'list', items: [], line: 1 };
  const stack: SList[] = [root];
  const top = (): SList => stack[stack.length - 1] ?? root;
  let line = 1;
  let i = 0;
  const n = text.length;

  while (i < n) {
    const ch = text[i];
    if (ch === '\n') {
      line++;
      i++;
    } else if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f') {
      i++;
    } else if (ch === '(') {
      const list: SList = { kind: 'list', items: [], line };
      top().items.push(list);
      stack.push(list);
      i++;
    } else if (ch === ')') {
      if (stack.length === 1) {
        throw new SexprError({
          code: 'UNBALANCED_PARENS',
          message: `Unbalanced parentheses: unexpected ')' at line ${line}`,
          line,
        });
      }
      stack.pop();
      i++;
    } else if (ch === '"') {
      const startLine = line;
      let value = '';
      i++;
      let closed = false;
      while (i < n) {
        const c = text[i];
        if (c === '\\' && i + 1 < n) {
          const next = text[i + 1];
          if (next === 'n') value += '\n';
          else if (next === 't') value += '\t';
          else if (next === 'r') value += '\r';
          else {
            value += next;
            if (next === '\n') line++;
          }
          i += 2;
        } else if (c === '"') {
          closed = true;
          i++;
          break;
        } else {
          if (c === '\n') line++;
          value += c;
          i++;
        }
      }
      if (!closed) {
        throw new SexprError({
          code: 'PARSE',
          message: `Unterminated string starting at line ${startLine}`,
          line: startLine,
        });
      }
      top().items.push({ kind: 'atom', value, line: startLine });
    } else {
      const start = i;
      while (i < n) {
        const c = text[i];
        if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '\f' || c === '(' || c === ')' || c === '"') break;
        i++;
      }
      top().items.push({ kind: 'atom', value: text.slice(start, i), line });
    }
  }

  if (stack.length > 1) {
    const open = top();
    throw new SexprError({
      code: 'UNBALANCED_PARENS',
      message: `Unbalanced parentheses: '(' opened at line ${open.line} is never closed`,
      line: open.line,
    });
  }
  return root;
}

function head(node: SNode): string | undefined {
  if (node.kind !== 'list') return undefined;
  const first = node.items[0];
  return first && first.kind === 'atom' ? first.value : undefined;
}

function children(list: SList, name: string): SList[] {
  const out: SList[] = [];
  for (let k = 1; k < list.items.length; k++) {
    const it = list.items[k];
    if (it !== undefined && it.kind === 'list' && head(it) === name) out.push(it);
  }
  return out;
}

/** First atom argument of child `(name arg ...)`, or undefined. */
function field(list: SList, name: string): string | undefined {
  const c = children(list, name)[0];
  if (!c) return undefined;
  const a = c.items[1];
  return a && a.kind === 'atom' ? a.value : undefined;
}

function mapPinType(raw: string | undefined): ElectricalType | undefined {
  if (raw === undefined) return undefined;
  switch (raw.toLowerCase()) {
    case 'passive':
      return 'Passive';
    case 'input':
      return 'Input';
    case 'output':
      return 'Output';
    case 'bidirectional':
      return 'Bidirectional';
    case 'power_in':
    case 'power_out':
      return 'Power';
    case 'open_collector':
    case 'open_emitter':
      return 'Open';
    default:
      return 'Unknown';
  }
}

function fail(error: EngineError, warnings: Warning[] = []): Result<NetlistModel> {
  return { ok: false, error, warnings };
}

export function parseKicad(input: string, sourceName: string): Result<NetlistModel> {
  const warnings: Warning[] = [];
  try {
    if (typeof input !== 'string' || input.trim() === '') {
      return fail({ code: 'EMPTY', message: 'Netlist is empty' });
    }
    const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
    const root = readSexpr(text);

    const exportNode = root.items.find((it): it is SList => it.kind === 'list' && head(it) === 'export');
    if (!exportNode) {
      return fail({ code: 'PARSE', message: 'No (export ...) S-expression found', line: 1 });
    }

    const components: Component[] = [];
    const seen = new Set<string>();
    for (const section of children(exportNode, 'components')) {
      for (const comp of children(section, 'comp')) {
        const ref = field(comp, 'ref');
        if (ref === undefined) {
          warnings.push({ code: 'COMP_NO_REF', message: `Component at line ${comp.line} has no (ref) and was skipped` });
          continue;
        }
        if (seen.has(ref)) {
          warnings.push({ code: 'DUPLICATE_REF', message: `Duplicate component reference ${ref} at line ${comp.line}` });
        }
        seen.add(ref);

        const value = field(comp, 'value');
        const footprint = field(comp, 'footprint') ?? '';
        const libsource = children(comp, 'libsource')[0];
        const lib = libsource ? field(libsource, 'lib') : undefined;
        const part = libsource ? field(libsource, 'part') : undefined;
        const partType = lib && part ? `${lib}:${part}` : (part ?? lib ?? '');

        const properties: Record<string, string> = { ref };
        if (value !== undefined) properties.value = value;
        properties.footprint = footprint;
        if (lib !== undefined) properties.lib = lib;
        if (part !== undefined) properties.part = part;
        const description = libsource ? field(libsource, 'description') : undefined;
        if (description !== undefined) properties.description = description;
        for (const f of children(comp, 'fields')) {
          for (const fl of children(f, 'field')) {
            const nameNode = children(fl, 'name')[0];
            const key = nameNode && nameNode.items[1]?.kind === 'atom' ? (nameNode.items[1] as Atom).value : undefined;
            const val = fl.items.find((x): x is Atom => x.kind === 'atom' && x !== fl.items[0]);
            if (key !== undefined) properties[key] = val ? val.value : '';
          }
        }
        for (const pr of children(comp, 'property')) {
          const k = field(pr, 'name');
          const v = field(pr, 'value');
          if (k !== undefined) properties[k] = v ?? '';
        }

        const c: Component = { designator: ref, partType, footprint, properties };
        if (value !== undefined) c.value = value;
        components.push(c);
      }
    }

    const nets: Net[] = [];
    for (const section of children(exportNode, 'nets')) {
      for (const net of children(section, 'net')) {
        const name = field(net, 'name');
        if (name === undefined) {
          warnings.push({ code: 'NET_NO_NAME', message: `Net at line ${net.line} has no (name) and was skipped` });
          continue;
        }
        const pins: Pin[] = [];
        for (const node of children(net, 'node')) {
          const ref = field(node, 'ref');
          const pinId = field(node, 'pin');
          if (ref === undefined || pinId === undefined) {
            warnings.push({ code: 'NODE_INCOMPLETE', message: `Node at line ${node.line} in net ${name} lacks ref or pin and was skipped` });
            continue;
          }
          if (!seen.has(ref)) {
            warnings.push({ code: 'DANGLING_PIN', message: `Net ${name} references unknown component ${ref}` });
          }
          const pin: Pin = { designator: ref, pinId };
          const pf = field(node, 'pinfunction');
          if (pf !== undefined) pin.partPinName = pf;
          const et = mapPinType(field(node, 'pintype'));
          if (et !== undefined) pin.electricalType = et;
          pins.push(pin);
        }
        nets.push({ name, pins });
      }
    }

    return { ok: true, value: { sourceName, format: 'kicad', components, nets }, warnings };
  } catch (e) {
    if (e instanceof SexprError) return fail(e.engine, warnings);
    const message = e instanceof Error ? e.message : String(e);
    return fail({ code: 'PARSE', message: `KiCad parse failed: ${message}` }, warnings);
  }
}
