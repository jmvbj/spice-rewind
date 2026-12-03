// Shared CLI helpers (Node-only). Keeps stdout for result text, stderr for errors.
import { readFileSync } from 'node:fs';

/** Reads all of stdin as UTF-8 text. Rejects on stream error. */
export async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Reads a file as UTF-8 and strips a leading BOM. Throws with a readable message. */
export function readTextFile(path: string): string {
  try {
    return readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new Error(`Cannot read file "${path}": ${message}`);
  }
}

/** Returns the file argument's content, or stdin when no file (or "-") is given. */
export async function readInput(fileArg: string | undefined): Promise<{ text: string; name: string }> {
  if (fileArg === undefined || fileArg === '-') {
    return { text: (await readStdin()).replace(/^\uFEFF/, ''), name: 'stdin' };
  }
  return { text: readTextFile(fileArg), name: fileArg };
}

export function writeStdout(text: string): void {
  process.stdout.write(text);
}

export function writeStderr(text: string): void {
  process.stderr.write(text.endsWith('\n') ? text : `${text}\n`);
}

/** Runs a CLI main function; any failure goes to stderr with exit code 1. */
export function runCli(name: string, main: () => Promise<number | void>): void {
  main().then(
    (code) => {
      if (typeof code === 'number') process.exitCode = code;
    },
    (e: unknown) => {
      const message = e instanceof Error ? e.message : String(e);
      writeStderr(`${name}: ${message}`);
      process.exitCode = 1;
    },
  );
}
