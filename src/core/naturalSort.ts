// Natural_Sort: alphabetic prefix first, then integer suffix numerically.
// Deterministic: uses code-unit comparison, never locale-dependent.

interface Parts {
  prefix: string;
  num: number | null;
  rest: string;
}

function split(s: string): Parts {
  const m = /^(\D*)(\d+)(.*)$/s.exec(s);
  if (!m) return { prefix: s, num: null, rest: '' };
  return { prefix: m[1] ?? '', num: Number(m[2]), rest: m[3] ?? '' };
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function naturalCompare(a: string, b: string): number {
  const pa = split(a);
  const pb = split(b);
  const byPrefix = cmpStr(pa.prefix, pb.prefix);
  if (byPrefix !== 0) return byPrefix;
  if (pa.num !== null && pb.num !== null) {
    if (pa.num !== pb.num) return pa.num < pb.num ? -1 : 1;
    const byRest = naturalCompare(pa.rest, pb.rest);
    if (byRest !== 0) return byRest;
  } else if (pa.num === null && pb.num !== null) {
    return -1;
  } else if (pa.num !== null && pb.num === null) {
    return 1;
  }
  // Total order fallback (e.g. "R01" vs "R1").
  return cmpStr(a, b);
}

/** Returns a new sorted array; the input is not mutated. */
export function naturalSort(items: readonly string[]): string[] {
  return [...items].sort(naturalCompare);
}
