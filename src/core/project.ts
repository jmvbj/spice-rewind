// Project identity: which design a netlist belongs to. Pure: no Node/DOM imports. Never throws.
//
// A project is identified mainly by its main chip (MCU, else the chip with the most pins).
// The other identifying chips and the overlap of significant parts are secondary evidence.
// The main chip carries most of the weight: two netlists with different main chips never match.

import { naturalCompare } from './naturalSort';
import type { Component, NetlistModel } from './types';

export interface ProjectIdentity {
  /** Normalized main-chip key (upper-case, no spaces), or `FILE:<stem>` when the netlist has no chip. */
  primaryKey: string;
  /** Main-chip name for display, or the file stem when there is no chip. */
  primaryName: string;
  /** False when the identity falls back to the source file name. */
  primaryIsChip: boolean;
  /** Keys of the other identifying chips, sorted and unique. */
  secondaryKeys: string[];
  /** Keys of all significant parts (chips, transistors, connectors, crystals), sorted and unique. */
  signature: string[];
}

export interface ProjectMatch {
  /** 0 to 1. */
  score: number;
  same: boolean;
}

/** Weight of the chip evidence (main chip + other chips) versus the part overlap. */
export const KEY_WEIGHT = 0.6;
export const OVERLAP_WEIGHT = 0.4;
/** Inside the chip evidence the main chip counts this much; the other chips share the rest. */
export const PRIMARY_SHARE = 0.7;
export const MATCH_THRESHOLD = 0.6;

const CHIP_PREFIXES = new Set(['U', 'IC', 'MOD', 'MCU']);
const SIGNATURE_PREFIXES = new Set(['U', 'IC', 'MOD', 'MCU', 'Q', 'J', 'CN', 'P', 'Y', 'X', 'USB']);

const MCU_RE =
  /微控制器|单片机|\bmcu\b|microcontroller|\brp20\d\d|\brp23\d\d|\bstm32|\bstm8|\bgd32|\bch32|\bch5\d\d|\besp32|\besp8266|\bnrf5\d|\batmega|\battiny|\batsam|\bsamd|\bpic1|\bmsp4\d\d|\blpc\d|\bhc32|\bat32|\bmm32|\bapm32|\bn32|\bcw32|\bw80\d|\bw60\d|\bbl[67]\d\d|\bcc[12]\d\d\d|\bxmc\d|\bimxrt/i;
// Crystals, oscillators and ESD/TVS arrays use U designators too but say nothing about the design.
const NOT_IDENTIFYING_RE = /crystal|xtal|oscillator|resonator|晶振|晶体|谐振|\babm\d|\besd\b|\btvs\b|usblc|防静电|瞬态抑制/i;

function prefixOf(designator: string): string {
  const m = /^[A-Za-z]+/.exec(designator ?? '');
  return m ? m[0].toUpperCase() : '';
}

function cleanName(raw: string): string {
  let s = raw.trim();
  const colon = s.lastIndexOf(':'); // KiCad "lib:part"
  if (colon >= 0) s = s.slice(colon + 1);
  s = s.replace(/_C\d{4,}$/i, ''); // JLC/LCSC part-number suffix, e.g. AXP173_C3345106
  return s.trim();
}

/** Best human-readable part name of a component (manufacturer part, name, value, library part, part type). */
export function chipName(c: Component): string {
  const p = c.properties ?? {};
  for (const raw of [p['Manufacturer Part'], p['Name'], c.value, p['part'], c.partType]) {
    if (typeof raw === 'string') {
      const s = cleanName(raw);
      if (s !== '') return s;
    }
  }
  return c.designator ?? '';
}

function keyOf(name: string): string {
  return name.toUpperCase().replace(/\s+/g, '');
}

function textOf(c: Component): string {
  const p = c.properties ?? {};
  return [c.partType, c.value, c.footprint, p['LCSC Part Name'], p['Description'], p['description'], p['Device'], p['Manufacturer']]
    .filter((x): x is string => typeof x === 'string')
    .join(' ')
    .toLowerCase();
}

/** File name without extension, copy suffix "(1)", dates and version tags: "Netlist_Schematic1_2026-12-03(1).net" -> "Netlist_Schematic1". */
export function sourceStem(sourceName: string): string {
  const base = String(sourceName ?? '').replace(/^.*[\\/]/, '');
  let s = base.replace(/\.[^.]+$/, '');
  s = s.replace(/[（(]\s*\d+\s*[)）]/g, '');
  s = s.replace(/\d{4}[-_.]?\d{2}[-_.]?\d{2}([-_.]?\d{2}[-_.]?\d{2}([-_.]?\d{2})?)?/g, '');
  s = s.replace(/(^|[-_.\s])(v|rev)\.?\s*\d+(\.\d+)*/gi, '');
  s = s.replace(/^[-_.\s]+|[-_.\s]+$/g, '');
  return s !== '' ? s : base;
}

function sortedUnique(items: Iterable<string>): string[] {
  return [...new Set(items)].sort();
}

/** Derives the project identity of a netlist. */
export function identifyProject(model: NetlistModel): ProjectIdentity {
  const pinSets = new Map<string, Set<string>>();
  for (const net of model?.nets ?? []) {
    for (const pin of net.pins ?? []) {
      let set = pinSets.get(pin.designator);
      if (!set) {
        set = new Set();
        pinSets.set(pin.designator, set);
      }
      set.add(pin.pinId);
    }
  }

  const components = model?.components ?? [];
  const chips = components
    .filter((c) => CHIP_PREFIXES.has(prefixOf(c.designator)) && !NOT_IDENTIFYING_RE.test(textOf(c)))
    .map((c) => ({
      designator: c.designator,
      name: chipName(c),
      mcu: MCU_RE.test(textOf(c)),
      pins: pinSets.get(c.designator)?.size ?? 0,
    }))
    .sort((a, b) => Number(b.mcu) - Number(a.mcu) || b.pins - a.pins || naturalCompare(a.designator, b.designator));

  const signature = sortedUnique(
    components.filter((c) => SIGNATURE_PREFIXES.has(prefixOf(c.designator))).map((c) => keyOf(chipName(c))),
  );

  const primary = chips[0];
  if (!primary) {
    const stem = sourceStem(model?.sourceName ?? '');
    return { primaryKey: `FILE:${keyOf(stem)}`, primaryName: stem, primaryIsChip: false, secondaryKeys: [], signature };
  }
  const primaryKey = keyOf(primary.name);
  const secondaryKeys = sortedUnique(chips.slice(1).map((c) => keyOf(c.name)).filter((k) => k !== primaryKey));
  return { primaryKey, primaryName: primary.name, primaryIsChip: true, secondaryKeys, signature };
}

function jaccard(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 && b.length === 0) return 0;
  const sb = new Set(b);
  let inter = 0;
  for (const x of new Set(a)) if (sb.has(x)) inter++;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 0 : inter / union;
}

/**
 * Compares two identities. The score is `KEY_WEIGHT * keyScore + OVERLAP_WEIGHT * overlap`, where keyScore is
 * `PRIMARY_SHARE` for an equal main chip plus the rest times the overlap of the other chips.
 * Different main chips can reach at most 0.58, below the threshold, so they never match.
 */
export function matchProjects(a: ProjectIdentity, b: ProjectIdentity): ProjectMatch {
  const primaryEqual = a.primaryKey === b.primaryKey;
  const bothNoChips = a.secondaryKeys.length === 0 && b.secondaryKeys.length === 0;
  const secondary = bothNoChips ? 1 : jaccard(a.secondaryKeys, b.secondaryKeys);
  const keyScore = (primaryEqual ? PRIMARY_SHARE : 0) + (1 - PRIMARY_SHARE) * secondary;
  const overlap = jaccard(a.signature, b.signature);
  const score = KEY_WEIGHT * keyScore + OVERLAP_WEIGHT * overlap;
  return { score, same: primaryEqual && score >= MATCH_THRESHOLD - 1e-9 };
}