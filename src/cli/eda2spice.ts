// eda2spice: Netlist_File (file argument or stdin) -> Canonical_SPICE on stdout.
import { generateSpice, parseNetlist } from '../core/index';
import { readInput, runCli, writeStderr, writeStdout } from './io';

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  if (args.includes('-h') || args.includes('--help')) {
    writeStdout('Usage: eda2spice [netlist-file]\nReads stdin when no file is given.\n');
    return 0;
  }
  if (args.length > 1) {
    writeStderr('eda2spice: expected at most one file argument');
    return 1;
  }
  const { text, name } = await readInput(args[0]);
  const result = parseNetlist(text, name);
  for (const w of result.warnings) writeStderr(`eda2spice: warning ${w.code}: ${w.message}`);
  if (!result.ok) {
    writeStderr(`eda2spice: ${result.error.code}: ${result.error.message}`);
    return 1;
  }
  writeStdout(generateSpice(result.value));
  return 0;
}

runCli('eda2spice', main);
