// spiceaudit: Canonical_SPICE or raw EDA netlist (file argument or stdin) -> audit findings on stdout.
// Exit codes: 0 no error-level finding, 2 at least one error-level finding, 1 input/parse error.
import { audit, formatAuditFindings, parseNetlist } from '../core/index';
import { parseSpice } from '../core/parseSpice';
import { DEFAULT_RULES } from '../core/rules';
import { readInput, runCli, writeStderr, writeStdout } from './io';

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  if (args.includes('-h') || args.includes('--help')) {
    writeStdout('Usage: spiceaudit [file]\nAccepts Canonical_SPICE or an EDA netlist; reads stdin when no file is given.\nExit code 2 when any error-level finding exists.\n');
    return 0;
  }
  if (args.length > 1) {
    writeStderr('spiceaudit: expected at most one file argument');
    return 1;
  }
  const { text, name } = await readInput(args[0]);
  const isSpice = text.replace(/^\s+/, '').startsWith('*');
  const result = isSpice ? parseSpice(text) : parseNetlist(text, name);
  for (const w of result.warnings) writeStderr(`spiceaudit: warning ${w.code}: ${w.message}`);
  if (!result.ok) {
    writeStderr(`spiceaudit: ${result.error.code}: ${result.error.message}`);
    return 1;
  }
  const findings = audit(result.value, DEFAULT_RULES);
  writeStdout(`${formatAuditFindings(findings)}\n`);
  return findings.some((f) => f.severity === 'error') ? 2 : 0;
}

runCli('spiceaudit', main);
