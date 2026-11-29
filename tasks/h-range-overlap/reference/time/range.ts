export type Range = { start: number; end: number };

/** Ranges are half open: [start, end). */
export function overlaps(a: Range, b: Range): boolean {
  return a.start < a.end && b.start < b.end && a.start < b.end && b.start < a.end;
}
