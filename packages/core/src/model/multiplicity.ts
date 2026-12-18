/** Multiplicity text ("0..*", "1", "*") ↔ UML lower/upper bounds (upper -1 = unlimited). */

const MULTIPLICITY = /^\s*(\d+|\*)\s*(?:\.\.\s*(\d+|\*)\s*)?$/;

export function parseMultiplicity(text: string): { lower: number; upper: number } | null {
  const match = MULTIPLICITY.exec(text);
  if (!match) return null;
  const bound = (s: string) => (s === "*" ? -1 : Number(s));
  if (match[2] === undefined) return match[1] === "*" ? { lower: 0, upper: -1 } : { lower: bound(match[1]!), upper: bound(match[1]!) };
  const lower = bound(match[1]!);
  return lower < 0 ? null : { lower, upper: bound(match[2]) };
}

export function formatMultiplicity(lower: number | undefined, upper: number | undefined): string | undefined {
  if (lower === undefined && upper === undefined) return undefined;
  const lo = lower ?? 1;
  const up = upper ?? lo;
  if (lo === up) return String(lo);
  return `${lo}..${up < 0 ? "*" : up}`;
}
