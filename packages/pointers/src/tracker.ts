/**
 * Session-scoped handles. `@n` is never reused.
 * Executor edits are mapped by offset arithmetic and re-verified against a fresh parse.
 * External changes are re-anchored only in cases defined below; anything else is `stale`.
 *
 * Identity for externally changed text can only be content based. A handle follows:
 *  1. every item, if the file is structurally unchanged (formatting only);
 *  2. an item whose enclosing top-level statement is structurally unchanged and occurs exactly once before and after;
 *  3. a top-level named declaration whose (syntax, name) occurs exactly once before and after.
 */
import { itemsOf, type Item, type Kind } from "./items.ts";

export class HandleError extends Error {
  constructor(readonly code: "unknownHandle" | "deadHandle" | "staleHandle", readonly handle: string) {
    super(`${code}: ${handle}`);
    this.name = "HandleError";
  }
}
export type Edit = { start: number; end: number; text: string };
/** Text moved or copied byte for byte: `[from.start, from.end)` of `from.file` appears at `at` inside edit number `edit`. */
export type Carry = { file: string; start: number; end: number; edit: number; offset: number };
type Record_ = { id: string; file: string; kind: Kind; syntax: string; start: number; end: number; hash: string; ancestry: string; name: string | undefined; state: "live" | "dead" | "stale" };
type FileState = { text: string; items: Item[]; fileHash: string };

const applyText = (text: string, edits: Edit[]) => [...edits].sort((a, b) => b.start - a.start || b.end - a.end).reduce((t, e) => t.slice(0, e.start) + e.text + t.slice(e.end), text);
/** Where each edit's replacement text begins in the new file. */
function newStarts(edits: Edit[]): number[] {
  const order = edits.map((_, i) => i).sort((a, b) => edits[a]!.start - edits[b]!.start || edits[a]!.end - edits[b]!.end);
  const out: number[] = [];
  let delta = 0;
  for (const i of order) { const e = edits[i]!; out[i] = e.start + delta; delta += e.text.length - (e.end - e.start); }
  return out;
}
const find = (items: Item[], start: number, end: number, syntax: string) => items.find((i) => i.start === start && i.end === end && i.syntax === syntax);

export class Tracker {
  private next = 1;
  private records = new Map<string, Record_>();
  private files = new Map<string, FileState>();

  load(file: string, text: string): FileState {
    const current = this.files.get(file);
    if (current) { if (current.text !== text) throw new Error(`file changed without notifying the tracker: ${file}`); return current; }
    const parsed = itemsOf(file, text);
    const state = { text, items: parsed.items, fileHash: parsed.fileHash };
    this.files.set(file, state);
    return state;
  }
  text(file: string) { return this.files.get(file)?.text; }
  items(file: string) { return this.files.get(file)?.items ?? []; }

  handle(file: string, item: Item): string {
    for (const r of this.records.values()) if (r.state === "live" && r.file === file && r.start === item.start && r.end === item.end && r.syntax === item.syntax) return r.id;
    const id = `@${this.next++}`;
    this.records.set(id, { id, file, kind: item.kind, syntax: item.syntax, start: item.start, end: item.end, hash: item.hash, ancestry: item.ancestry, name: item.name, state: "live" });
    return id;
  }

  resolve(id: string): { file: string; item: Item; text: string } {
    const r = this.records.get(id);
    if (!r) throw new HandleError("unknownHandle", id);
    if (r.state !== "live") throw new HandleError(r.state === "dead" ? "deadHandle" : "staleHandle", id);
    const state = this.files.get(r.file)!;
    const item = find(state.items, r.start, r.end, r.syntax);
    if (!item || item.hash !== r.hash) throw new HandleError("staleHandle", id);
    return { file: r.file, item, text: state.text.slice(item.start, item.end) };
  }

  private bind(r: Record_, file: string, item: Item) {
    Object.assign(r, { file, start: item.start, end: item.end, hash: item.hash, ancestry: item.ancestry, name: item.name, kind: item.kind, state: "live" });
  }

  /**
   * Applies this session's own edits to several files at once. `edits` per file must not overlap.
   * `targets` are handles being replaced: each survives only if its replacement is a single node of the same
   * syntax and, when it had a name, the same name.
   */
  apply(changes: Map<string, Edit[]>, options: { carries?: Map<string, Carry[]>; targets?: Map<string, number>; deleted?: Set<string>; identifiersOnly?: boolean } = {}): Map<string, string> {
    const before = new Map<string, FileState>();
    for (const [file, edits] of changes) {
      const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
      for (let i = 1; i < sorted.length; i++) if (sorted[i]!.start < sorted[i - 1]!.end) throw new Error("overlapping edits");
      before.set(file, this.files.get(file) ?? this.load(file, ""));
    }
    const after = new Map<string, FileState>();
    for (const [file, edits] of changes) {
      const text = applyText(before.get(file)!.text, edits);
      const parsed = itemsOf(file, text);
      after.set(file, { text, items: parsed.items, fileHash: parsed.fileHash });
    }
    const moved = new Map<string, { file: string; start: number }>();
    for (const [toFile, carries] of options.carries ?? []) {
      const starts = newStarts(changes.get(toFile)!);
      for (const c of carries) {
        const source = (before.get(c.file) ?? this.files.get(c.file))!.text.slice(c.start, c.end);
        const at = starts[c.edit]! + c.offset;
        if (after.get(toFile)!.text.slice(at, at + source.length) !== source) throw new Error("carried text does not match");
        for (const r of this.records.values()) if (r.state === "live" && r.file === c.file && r.start >= c.start && r.end <= c.end) moved.set(r.id, { file: toFile, start: at + (r.start - c.start) });
      }
    }
    for (const r of this.records.values()) {
      if (r.state !== "live") continue;
      const carried = moved.get(r.id);
      const edits = changes.get(r.file);
      const removedByEdit = edits?.some((e) => e.start <= r.start && r.end <= e.end && e.end > e.start) ?? false;
      if (carried && (removedByEdit || options.deleted?.has(r.file))) {
        const item = find(after.get(carried.file)!.items, carried.start, carried.start + (r.end - r.start), r.syntax);
        if (item && item.hash === r.hash) this.bind(r, carried.file, item); else r.state = "dead";
        continue;
      }
      if (options.deleted?.has(r.file)) { r.state = "dead"; continue; }
      if (!edits) continue;
      const state = after.get(r.file)!;
      if (options.identifiersOnly) {
        // A rename only swaps identifier text, so the tree shape is unchanged and position identifies each item.
        const old = before.get(r.file)!.items;
        const index = old.findIndex((i) => i.start === r.start && i.end === r.end && i.syntax === r.syntax);
        const same = old.length === state.items.length && old.every((x, i) => x.syntax === state.items[i]!.syntax);
        if (same && index >= 0) this.bind(r, r.file, state.items[index]!); else r.state = "dead";
        continue;
      }
      if (r.kind === "file") { this.bind(r, r.file, state.items[0]!); continue; }
      const target = options.targets?.get(r.id);
      if (target !== undefined) {
        const e = edits[target]!;
        const at = newStarts(edits)[target]!;
        const trimmedStart = at + (e.text.length - e.text.trimStart().length);
        const item = find(state.items, trimmedStart, trimmedStart + e.text.trim().length, r.syntax);
        if (item && (r.name === undefined || item.name === r.name)) { this.bind(r, r.file, item); continue; }
        r.state = "dead";
        continue;
      }
      let shift = 0, grow = 0, dead = false, inside = false;
      for (const e of edits) {
        const delta = e.text.length - (e.end - e.start);
        if (e.end <= r.start) shift += delta;
        else if (e.start >= r.end) continue;
        else if (e.start >= r.start && e.end <= r.end && !(e.start === r.start && e.end === r.end)) { grow += delta; inside = true; }
        else dead = true;
      }
      const item = dead ? undefined : find(state.items, r.start + shift, r.end + shift + grow, r.syntax);
      // Untouched items must be structurally identical. Enclosing items may change inside but keep name and place.
      if (item && (inside ? item.name === r.name && item.ancestry === r.ancestry : item.hash === r.hash)) this.bind(r, r.file, item);
      else r.state = "dead";
    }
    for (const [file, state] of after) if (options.deleted?.has(file)) this.files.delete(file); else this.files.set(file, state);
    return new Map([...after].map(([f, s]) => [f, s.text]));
  }

  /** A change made outside the executor (formatter, command, another writer). */
  external(file: string, text: string): void {
    const old = this.files.get(file);
    if (!old || old.text === text) return;
    const parsed = itemsOf(file, text);
    const next = { text, items: parsed.items, fileHash: parsed.fileHash };
    const sameShape = (a: Item[], b: Item[]) => a.length === b.length && a.every((x, i) => x.syntax === b[i]!.syntax && x.hash === b[i]!.hash);
    const formattingOnly = old.fileHash === next.fileHash && sameShape(old.items, next.items);
    const tops = (items: Item[]) => items.map((item, index) => ({ item, index })).filter((x) => x.item.parent === 0);
    const oldTops = tops(old.items), newTops = tops(next.items);
    const only = <T>(xs: T[]) => (xs.length === 1 ? xs[0] : undefined);
    const subtree = (items: Item[], top: number) => items.filter((i) => i.top === top);
    for (const r of this.records.values()) {
      if (r.state !== "live" || r.file !== file) continue;
      if (r.kind === "file") { this.bind(r, file, next.items[0]!); continue; }
      const index = old.items.findIndex((i) => i.start === r.start && i.end === r.end && i.syntax === r.syntax);
      const item = old.items[index];
      let match: Item | undefined;
      if (item && formattingOnly) match = next.items[index];
      if (item && !match) {
        const top = old.items[item.top]!;
        const was = only(oldTops.filter((t) => t.item.syntax === top.syntax && t.item.hash === top.hash));
        const is = only(newTops.filter((t) => t.item.syntax === top.syntax && t.item.hash === top.hash));
        if (was && is) {
          const a = subtree(old.items, item.top), b = subtree(next.items, is.index);
          if (sameShape(a, b)) match = b[a.indexOf(item)];
        }
      }
      if (item && !match && item.parent === 0 && item.kind === "symbol") {
        const same = (i: Item) => i.parent === 0 && i.syntax === item.syntax && i.name === item.name;
        if (only(old.items.filter(same))) match = only(next.items.filter(same));
      }
      if (match && match.syntax === r.syntax) this.bind(r, file, match); else r.state = "stale";
    }
    this.files.set(file, next);
  }

  /** A deep copy, so a rolled-back program leaves no trace in handle state. */
  snapshot(): () => void {
    const records = new Map([...this.records].map(([k, v]) => [k, { ...v }]));
    const files = new Map(this.files);
    const next = this.next;
    return () => { this.records = records; this.files = files; this.next = next; };
  }
}
