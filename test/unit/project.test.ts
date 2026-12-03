import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chipName, identifyProject, matchProjects, sourceStem } from '../../src/core/project';
import { parseNetlist } from '../../src/core/index';
import type { Component, NetlistModel } from '../../src/core/index';

function sample(name: string): NetlistModel {
  const text = readFileSync(join(__dirname, '..', '..', 'samples', name), 'utf8');
  const r = parseNetlist(text, name);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function comp(designator: string, name: string, extra: Record<string, string> = {}): Component {
  return { designator, partType: name, footprint: 'FP', value: name, properties: { Name: name, ...extra } };
}

function model(components: Component[], sourceName = 'x.net'): NetlistModel {
  const nets = components.map((c, i) => ({
    name: `N${i}`,
    pins: [
      { designator: c.designator, pinId: '1' },
      { designator: c.designator, pinId: '2' },
    ],
  }));
  return { sourceName, format: 'protel', components, nets };
}

describe('identifyProject on the samples', () => {
  it('finds the MCU as the main chip and the other chips as secondary', () => {
    const id = identifyProject(sample('versionA.net'));
    expect(id.primaryKey).toBe('RP2354A');
    expect(id.primaryName).toBe('RP2354A');
    expect(id.primaryIsChip).toBe(true);
    expect(id.secondaryKeys).toEqual(expect.arrayContaining(['AXP173', 'QMI8658A', 'QMC5883L']));
  });
  it('does not treat the U5 crystal as an identifying chip', () => {
    const id = identifyProject(sample('versionA.net'));
    expect(id.secondaryKeys.some((k) => k.startsWith('ABM8'))).toBe(false);
  });
  it('strips the LCSC suffix from part names', () => {
    expect(chipName(comp('U3', 'AXP173_C3345106', { Name: 'AXP173_C3345106' }))).toBe('AXP173');
  });
  it('versions A, B and C of the same board are the same project', () => {
    const a = identifyProject(sample('versionA.net'));
    const b = identifyProject(sample('versionB.net'));
    const c = identifyProject(sample('versionC.net'));
    expect(matchProjects(a, b).same).toBe(true);
    expect(matchProjects(b, c).same).toBe(true);
    expect(matchProjects(a, c).same).toBe(true);
  });
});

describe('matchProjects', () => {
  const board1 = model([comp('U1', 'RP2040', { 'LCSC Part Name': '微控制器' }), comp('U2', 'AXP173'), comp('U3', 'QMI8658A'), comp('J1', 'TYPE-C')]);
  const board2 = model([comp('U1', 'RP2040', { 'LCSC Part Name': '微控制器' }), comp('U2', 'W25Q128'), comp('U3', 'LM75'), comp('J1', 'HDR-2x5')]);
  const swapped = model([comp('U1', 'STM32F103', { 'LCSC Part Name': '微控制器' }), comp('U2', 'AXP173'), comp('U3', 'QMI8658A'), comp('J1', 'TYPE-C')]);

  it('a board matches itself', () => {
    const i = identifyProject(board1);
    expect(matchProjects(i, i)).toEqual({ score: 1, same: true });
  });
  it('same main chip on a different board is a different project', () => {
    expect(matchProjects(identifyProject(board1), identifyProject(board2)).same).toBe(false);
  });
  it('a different main chip never matches, even when everything else is identical', () => {
    const m = matchProjects(identifyProject(board1), identifyProject(swapped));
    expect(m.same).toBe(false);
    expect(m.score).toBeLessThan(0.6);
  });
  it('part renumbering does not change the identity', () => {
    const renumbered = model([comp('U9', 'RP2040', { 'LCSC Part Name': '微控制器' }), comp('U7', 'AXP173'), comp('U8', 'QMI8658A'), comp('J4', 'TYPE-C')]);
    expect(matchProjects(identifyProject(board1), identifyProject(renumbered)).same).toBe(true);
  });
  it('picks the chip with the most pins when there is no MCU', () => {
    const analog = model([comp('U1', 'LM358'), comp('U2', 'BIGCHIP')]);
    analog.nets.push({ name: 'X', pins: ['3', '4', '5'].map((p) => ({ designator: 'U2', pinId: p })) });
    expect(identifyProject(analog).primaryKey).toBe('BIGCHIP');
  });
});

describe('file-name fallback', () => {
  it('uses the file stem when the netlist has no chip, and matches renamed copies', () => {
    const a = identifyProject(model([comp('R1', '10k')], 'Netlist_Schematic1_2026-12-03.net'));
    const b = identifyProject(model([comp('R1', '10k')], 'Netlist_Schematic1_2026-12-04（1）.net'));
    expect(a.primaryIsChip).toBe(false);
    expect(a.primaryKey).toBe('FILE:NETLIST_SCHEMATIC1');
    expect(matchProjects(a, b).same).toBe(true);
    const other = identifyProject(model([comp('R1', '10k')], 'Other_Board.net'));
    expect(matchProjects(a, other).same).toBe(false);
  });
  it('sourceStem removes dates, copy suffixes and version tags', () => {
    expect(sourceStem('Netlist_Schematic1_2026-12-03（1）.net')).toBe('Netlist_Schematic1');
    expect(sourceStem('board_v2.net')).toBe('board');
    expect(sourceStem('device3.net')).toBe('device3');
  });
});

describe('robustness', () => {
  it('never throws on empty models', () => {
    const empty: NetlistModel = { sourceName: '', format: 'protel', components: [], nets: [] };
    expect(() => identifyProject(empty)).not.toThrow();
    expect(identifyProject(empty).primaryIsChip).toBe(false);
  });
});