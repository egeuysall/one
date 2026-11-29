/** Lexeme-level diffing and the strong search-and-replace baseline used by B0 and Gate B. */
import { countTokens } from "gpt-tokenizer/encoding/o200k_base";

const MIN_GAP = 4;

export type Region = { start: number; end: number; text: string };
export const lex = (s: string) => s.match(/\s+|[\p{L}\p{N}_$]+|[^\s]/gu) ?? [];
export const lines = (s: string) => (s === "" ? [] : s.split(/(?<=\n)/));
export const applyRegions = (text: string, regions: Region[]) =>
  [...regions].sort((a, b) => b.start - a.start || b.end - a.end).reduce((t, r) => t.slice(0, r.start) + r.text + t.slice(r.end), text);

/** Changed lexeme regions between two hunk texts, as offsets into the old file. */
export function lexemeRegions(a: string, b: string, offset: number): Region[] {
  const x = lex(a), y = lex(b);
  if (x.length * y.length > 40_000_000) return [{ start: offset, end: offset + a.length, text: b }];
  const w = y.length + 1;
  const lcs = new Uint32Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      lcs[i * w + j] = x[i] === y[j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
  const matches: [number, number][] = [];
  for (let i = 0, j = 0; i < x.length && j < y.length; ) {
    if (x[i] === y[j]) matches.push([i++, j++]);
    else if (lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!) i++;
    else j++;
  }
  matches.push([x.length, y.length]);
  const raw: { i0: number; i1: number; j0: number; j1: number }[] = [];
  let pi = 0, pj = 0;
  for (const [i, j] of matches) {
    if (i > pi || j > pj) {
      const last = raw.at(-1);
      if (last && pi - last.i1 < MIN_GAP) Object.assign(last, { i1: i, j1: j });
      else raw.push({ i0: pi, i1: i, j0: pj, j1: j });
    }
    pi = i + 1;
    pj = j + 1;
  }
  const len = (t: string[], n: number) => t.slice(0, n).join("").length;
  return raw.map((r) => ({ start: offset + len(x, r.i0), end: offset + len(x, r.i1), text: y.slice(r.j0, r.j1).join("") }));
}

export const unique = (text: string, needle: string) => needle !== "" && text.indexOf(needle) === text.lastIndexOf(needle);

/** Cheapest unique window around each region on lexeme boundaries, with overlaps merged. */
export function searchReplaceWindows(text: string, regions: Region[]): { start: number; end: number }[] {
  const bounds = [0];
  for (const t of lex(text)) bounds.push(bounds.at(-1)! + t.length);
  if (bounds.at(-1) !== text.length) throw new Error("lexer dropped characters");
  const windows = regions.map((r) => {
    let lo = bounds.findLastIndex((b) => b <= r.start);
    const hi = bounds.findIndex((b) => b >= r.end);
    let best: { start: number; end: number } | undefined;
    for (let left = 0; left <= lo && left <= 400; left++) {
      const start = bounds[lo - left]!;
      if (best && r.start - start >= best.end - best.start) break;
      for (let k = hi; k < bounds.length; k++) {
        const end = bounds[k]!;
        if (best && end - start >= best.end - best.start) break;
        if (unique(text, text.slice(start, end))) { best = { start, end }; break; }
      }
    }
    return best ?? { start: 0, end: text.length };
  });
  windows.sort((a, b) => a.start - b.start);
  return windows.reduce<{ start: number; end: number }[]>((out, w) => {
    const last = out.at(-1);
    if (last && w.start <= last.end) last.end = Math.max(last.end, w.end);
    else out.push({ ...w });
    return out;
  }, []);
}

/** `@@` hunks of two texts as old-file offsets, from git. */
export function hunkRegions(before: string, after: string, patch: string): { line: Region[]; lexeme: Region[] } {
  const a = lines(before), b = lines(after);
  const offsets = [0];
  for (const l of a) offsets.push(offsets.at(-1)! + l.length);
  const line: Region[] = [], lexeme: Region[] = [];
  for (const m of patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const [os, oc, ns, nc] = [Number(m[1]), Number(m[2] ?? 1), Number(m[3]), Number(m[4] ?? 1)];
    const i = oc === 0 ? os : os - 1;
    const j = nc === 0 ? ns : ns - 1;
    const oldText = a.slice(i, i + oc).join(""), newText = b.slice(j, j + nc).join("");
    line.push({ start: offsets[i]!, end: offsets[i]! + oldText.length, text: newText });
    lexeme.push(...lexemeRegions(oldText, newText, offsets[i]!));
  }
  return { line, lexeme };
}

const trimEnd = (s: string) => s.replace(/\n$/, "");
export const srBlock = (e: { old: string; new: string }) => `<<<<\n${trimEnd(e.old)}\n====\n${trimEnd(e.new)}\n>>>>\n`;

/** Atomic multi-edit search-and-replace with the shortest unique anchors, merged when cheaper. Verified to reproduce `after`. */
export function strongSearchReplace(path: string, before: string, after: string, regions: Region[]): { program: string; edits: { old: string; new: string }[] } {
  const inside = (w: { start: number; end: number }) => regions.filter((r) => r.start >= w.start && r.end <= w.end).map((r) => ({ start: r.start - w.start, end: r.end - w.start, text: r.text }));
  const asEdit = (w: { start: number; end: number }) => ({ old: before.slice(w.start, w.end), new: applyRegions(before.slice(w.start, w.end), inside(w)) });
  const cost = (w: { start: number; end: number }) => countTokens(srBlock(asEdit(w)));
  const windows = searchReplaceWindows(before, regions).reduce<{ start: number; end: number }[]>((out, w) => {
    const last = out.at(-1);
    const joined = last && { start: last.start, end: w.end };
    if (last && joined && cost(joined) < cost(last) + cost(w)) out[out.length - 1] = joined;
    else out.push(w);
    return out;
  }, []);
  windows.forEach((w, i) => {
    const old = before.slice(w.start, w.end);
    if (!unique(before, old) || !before.includes(old)) throw new Error("ambiguous search text");
    if (i > 0 && w.start < windows[i - 1]!.end) throw new Error("overlapping edits");
  });
  if (applyRegions(before, windows.map((w) => ({ ...w, text: asEdit(w).new }))) !== after) throw new Error("search-and-replace does not reproduce the new file");
  const edits = windows.map(asEdit);
  return { program: `edit ${path}\n` + edits.map(srBlock).join(""), edits };
}
