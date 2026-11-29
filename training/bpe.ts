// Byte-level BPE written for this project. Ids: 0-255 bytes, then merges, then the end-of-file id.
import { readFileSync, writeFileSync } from "node:fs";

export const VOCAB = { size: 8192, end: 8191 } as const;
const SPLIT = /[A-Z]?[a-z]+|[A-Z]+|[0-9]+| +(?=[^ ])|\r?\n[ \t]*|\s+|[^A-Za-z0-9\s]+/g;
const enc = new TextEncoder();
const pieces = (text: string) => {
  // A single space is glued to the following piece.
  const raw = text.match(SPLIT) ?? [];
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) { if (raw[i] === " " && i + 1 < raw.length) { out.push(" " + raw[i + 1]); i++; } else out.push(raw[i]!); }
  return out;
};
const KEY = 8192;

export function trainBpe(texts: string[]): [number, number][] {
  const freq = new Map<string, number>();
  for (const t of texts) for (const p of pieces(t)) freq.set(p, (freq.get(p) ?? 0) + 1);
  const words = [...freq].map(([w, n]) => ({ ids: [...enc.encode(w)] as number[], n }));
  const count = new Map<number, number>(), where = new Map<number, Set<number>>();
  const add = (w: number, sign: 1 | -1) => {
    const { ids, n } = words[w]!;
    for (let i = 0; i + 1 < ids.length; i++) {
      const k = ids[i]! * KEY + ids[i + 1]!;
      count.set(k, (count.get(k) ?? 0) + sign * n);
      if (sign > 0) { let s = where.get(k); if (!s) where.set(k, (s = new Set())); s.add(w); }
    }
  };
  words.forEach((_, i) => add(i, 1));
  const merges: [number, number][] = [];
  while (merges.length < VOCAB.size - 256 - 1) {
    let best = -1, bestN = 1;
    for (const [k, n] of count) if (n > bestN || (n === bestN && k < best)) { best = k; bestN = n; }
    if (best < 0) break;
    const a = Math.floor(best / KEY), b = best % KEY, id = 256 + merges.length;
    merges.push([a, b]);
    for (const w of [...(where.get(best) ?? [])]) {
      const ids = words[w]!.ids;
      const next: number[] = [];
      for (let i = 0; i < ids.length; i++) { if (ids[i] === a && ids[i + 1] === b) { next.push(id); i++; } else next.push(ids[i]!); }
      if (next.length === ids.length) continue;
      add(w, -1);
      words[w]!.ids = next;
      add(w, 1);
    }
    count.delete(best);
    where.delete(best);
  }
  return merges;
}

export class Bpe {
  private ranks = new Map<number, number>();
  private bytes: number[][] = [];
  private cache = new Map<string, number[]>();
  constructor(readonly merges: [number, number][]) {
    for (let i = 0; i < 256; i++) this.bytes.push([i]);
    merges.forEach(([a, b], i) => { this.ranks.set(a * KEY + b, i); this.bytes.push([...this.bytes[a]!, ...this.bytes[b]!]); });
  }
  static load(file: string) { return new Bpe(JSON.parse(readFileSync(file, "utf8")) as [number, number][]); }
  save(file: string) { writeFileSync(file, JSON.stringify(this.merges)); }
  private word(piece: string): number[] {
    const hit = this.cache.get(piece);
    if (hit) return hit;
    const ids: number[] = [...enc.encode(piece)];
    for (;;) {
      let rank = Infinity, at = -1;
      for (let i = 0; i + 1 < ids.length; i++) { const r = this.ranks.get(ids[i]! * KEY + ids[i + 1]!); if (r !== undefined && r < rank) { rank = r; at = i; } }
      if (at < 0) break;
      ids.splice(at, 2, 256 + rank);
    }
    if (piece.length <= 40 && this.cache.size < 500_000) this.cache.set(piece, ids);
    return ids;
  }
  encode(text: string): number[] {
    const out: number[] = [];
    for (const p of pieces(text)) for (const id of this.word(p)) out.push(id);
    return out;
  }
  decode(ids: Iterable<number>): string {
    const out: number[] = [];
    for (const id of ids) for (const b of this.bytes[id] ?? []) out.push(b);
    return new TextDecoder().decode(Uint8Array.from(out));
  }
}
