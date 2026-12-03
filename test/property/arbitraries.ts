// Shared fast-check arbitraries and helpers for property tests.
import fc from 'fast-check';
import type { Component, Net, NetlistModel, Pin } from '../../src/core/types';

const PREFIXES = ['R', 'C', 'L', 'U', 'Q', 'D', 'J'] as const;
const PART_TYPES = ['Res_0603', 'Cap_0402', 'Ind_0805', 'IC_QFN', 'NPN_SOT23', 'LED_0603', 'Conn_2P'];
const FOOTPRINTS = ['R0603', 'C0402', 'L0805', 'QFN-60', 'SOT-23', 'LED0603', 'HDR-1X2'];
const VALUES = ['4.7k', '10k', '100nF', '1uF', '22uH', '3.3V', 'RP2354A', 'my value', '0R'];

export const GROUND_NAMES = ['GND', 'AGND', 'PGND', 'DGND', '0'];
export const POWER_NAMES = ['+3.3V', '+5V', 'VBUS', 'VCC', '+1.1V', 'VDD'];
export const NAMED_NETS = ['SDA', 'SCL', 'IO1', 'IO2', 'MOSI', 'MISO', 'CLK', 'RESET', 'TX', 'RX'];

export const designatorArb = (): fc.Arbitrary<string> =>
  fc.tuple(fc.constantFrom(...PREFIXES), fc.integer({ min: 1, max: 200 })).map(([p, n]) => `${p}${n}`);

export const componentArb = (designator: string): fc.Arbitrary<Component> =>
  fc
    .record({
      partType: fc.constantFrom(...PART_TYPES),
      footprint: fc.constantFrom(...FOOTPRINTS),
      value: fc.option(fc.constantFrom(...VALUES), { nil: undefined }),
    })
    .map(({ partType, footprint, value }) => {
      const properties: Record<string, string> = {};
      if (value !== undefined) properties['Value'] = value;
      const c: Component = { designator, partType, footprint, properties };
      if (value !== undefined) c.value = value;
      return c;
    });

/** Net name arbitrary: ground, power, auto ($1N123, Net-(R1-Pad2)) or named. */
export const netNameArb = (): fc.Arbitrary<string> =>
  fc.oneof(
    fc.constantFrom(...GROUND_NAMES),
    fc.constantFrom(...POWER_NAMES),
    fc.integer({ min: 1, max: 999 }).map((n) => `$1N${n}`),
    fc
      .tuple(fc.integer({ min: 1, max: 50 }), fc.integer({ min: 1, max: 8 }))
      .map(([r, p]) => `Net-(R${r}-Pad${p})`),
    fc.constantFrom(...NAMED_NETS),
  );

/**
 * Valid NetlistModel: unique designators, unique net names, every pin references an
 * existing component, each (designator, pinId) appears on at most one net.
 */
export const netlistModelArb = (
  opts: { maxComponents?: number; maxPinsPerComponent?: number } = {},
): fc.Arbitrary<NetlistModel> => {
  const maxC = opts.maxComponents ?? 8;
  const maxP = opts.maxPinsPerComponent ?? 4;
  return fc
    .uniqueArray(designatorArb(), { minLength: 1, maxLength: maxC })
    .chain((designators) =>
      fc.tuple(
        fc.tuple(...designators.map((d) => componentArb(d))),
        fc.tuple(...designators.map(() => fc.integer({ min: 1, max: maxP }))),
        fc.constantFrom<'protel' | 'kicad'>('protel', 'kicad'),
        fc.uniqueArray(netNameArb(), { minLength: 1, maxLength: 10 }),
      ),
    )
    .chain(([components, pinCounts, format, netNames]) => {
      const allPins: Pin[] = [];
      components.forEach((c, i) => {
        for (let p = 1; p <= pinCounts[i]!; p++) allPins.push({ designator: c.designator, pinId: String(p) });
      });
      // assign each pin to a net index, or -1 for unconnected
      return fc
        .tuple(...allPins.map(() => fc.integer({ min: -1, max: netNames.length - 1 })))
        .map((assign): NetlistModel => {
          const buckets: Pin[][] = netNames.map(() => []);
          allPins.forEach((pin, i) => {
            const a = assign[i]!;
            if (a >= 0) buckets[a]!.push({ ...pin });
          });
          const nets: Net[] = netNames
            .map((name, i) => ({ name, pins: buckets[i]! }))
            .filter((n) => n.pins.length > 0);
          return { sourceName: 'gen.net', format, components, nets };
        });
    });
};

/** Deterministic permutation driven by a seed array of ints (fast-check friendly). */
export function permute<T>(items: readonly T[], seed: readonly number[]): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.abs(seed[i % Math.max(seed.length, 1)] ?? 0) % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Shuffle components, nets and pins within nets. Content is unchanged. */
export function shuffleModel(model: NetlistModel, seed: readonly number[]): NetlistModel {
  return {
    ...model,
    components: permute(model.components, seed),
    nets: permute(model.nets, seed.map((s) => s + 1)).map((n) => ({
      ...n,
      pins: permute(n.pins, seed.map((s) => s + 2)),
    })),
  };
}

export const shuffleSeedArb = (): fc.Arbitrary<number[]> =>
  fc.array(fc.integer({ min: 0, max: 1_000_000 }), { minLength: 1, maxLength: 32 });

/** Apply an injective designator renaming (same prefix, new number) to the whole model. */
export function renameDesignators(model: NetlistModel, offset: number): { model: NetlistModel; map: Map<string, string> } {
  const map = new Map<string, string>();
  for (const c of model.components) {
    const m = /^([A-Za-z]+)(\d+)$/.exec(c.designator);
    map.set(c.designator, m ? `${m[1]}${Number(m[2]) + offset}` : `${c.designator}_${offset}`);
  }
  const r = (d: string): string => map.get(d) ?? d;
  return {
    map,
    model: {
      ...model,
      components: model.components.map((c) => ({ ...c, designator: r(c.designator) })),
      nets: model.nets.map((n) => ({ ...n, pins: n.pins.map((p) => ({ ...p, designator: r(p.designator) })) })),
    },
  };
}

export const pinKey = (p: Pin): string => `${p.designator}\u0000${p.pinId}`;

/**
 * A later revision of `model`: some components removed, some values changed, some pins moved to another net.
 * Deterministic for a given seed, so two revisions of one design really overlap.
 */
export function mutateModel(model: NetlistModel, seed: readonly number[]): NetlistModel {
  const at = (i: number): number => Math.abs(seed[i % Math.max(seed.length, 1)] ?? 0);
  const keep = model.components.filter((_, i) => at(i) % 5 !== 0);
  const keepSet = new Set(keep.map((c) => c.designator));
  const components = keep.map((c, i) => {
    if (at(i + 3) % 7 !== 0) return c;
    return { ...c, value: `${c.value ?? 'v'}x`, properties: { ...c.properties, Value: `${c.value ?? 'v'}x` } };
  });
  const names = model.nets.map((n) => n.name);
  const buckets = new Map<string, Pin[]>(names.map((n) => [n, []]));
  let k = 0;
  for (const n of model.nets) {
    for (const p of n.pins) {
      if (!keepSet.has(p.designator)) continue;
      const moved = at(k++) % 4 === 0;
      const target = moved ? (names[at(k) % names.length] as string) : n.name;
      buckets.get(target)?.push({ ...p });
    }
  }
  const nets = names.map((name) => ({ name, pins: buckets.get(name) ?? [] })).filter((n) => n.pins.length > 0);
  return { ...model, components, nets };
}
