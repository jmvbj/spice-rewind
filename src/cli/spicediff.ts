// spicediff: two Netlist_Files or Canonical_SPICE files -> Diff_Report on stdout.
import { diffModels, formatDiffReport, identifyProject, matchProjects, parseNetlist } from '../core/index';
import type { DiffMode, NetlistModel } from '../core/index';
import { parseSpice } from '../core/parseSpice';
import { readTextFile, runCli, writeStderr, writeStdout } from './io';

const USAGE = 'Usage: spicediff [--mode designator|topology] <fileA> <fileB>\n';

function loadModel(path: string): NetlistModel {
  const text = readTextFile(path);
  const isSpice = text.trimStart().startsWith('*');
  const result = isSpice ? parseSpice(text) : parseNetlist(text, path);
  for (const w of result.warnings) writeStderr(`spicediff: warning ${path}: ${w.code}: ${w.message}`);
  if (!result.ok) throw new Error(`${path}: ${result.error.code}: ${result.error.message}`);
  return result.value;
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  if (args.includes('-h') || args.includes('--help')) {
    writeStdout(USAGE);
    return 0;
  }
  let mode: DiffMode = 'designator';
  const files: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    let value: string | undefined;
    if (a === '--mode') {
      value = args[++i];
    } else if (a.startsWith('--mode=')) {
      value = a.slice('--mode='.length);
    } else {
      files.push(a);
      continue;
    }
    if (value !== 'designator' && value !== 'topology') {
      writeStderr('spicediff: --mode must be "designator" or "topology"');
      return 1;
    }
    mode = value;
  }
  if (files.length !== 2) {
    writeStderr(`spicediff: expected exactly two file arguments\n${USAGE}`);
    return 1;
  }
  const a = loadModel(files[0] as string);
  const b = loadModel(files[1] as string);
  const ia = identifyProject(a);
  const ib = identifyProject(b);
  if (!matchProjects(ia, ib).same) {
    writeStderr(`spicediff: the two files belong to different projects (${ia.primaryName} vs ${ib.primaryName}); refusing to compare them`);
    return 1;
  }
  const diff = diffModels(a, b, mode);
  if (!diff.ok) {
    writeStderr(`spicediff: ${diff.error.code}: ${diff.error.message}`);
    return 1;
  }
  const text = formatDiffReport(diff.value);
  writeStdout(text.endsWith('\n') ? text : `${text}\n`);
  return 0;
}

runCli('spicediff', main);
