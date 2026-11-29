/**
 * Turns a before/after file pair into an action program. It sees the answer, so it measures what the language can
 * express compactly, not what a model would produce. Every program is verified by running the real executor.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { countTokens } from "gpt-tokenizer/encoding/o200k_base";
import type { Action, Program } from "@repo/schema";
import { itemsOf, type Item } from "@repo/pointers";
import { applyRegions, lex, unique, type Region } from "./diff.ts";
import { printAction } from "./language.ts";
import { Workspace } from "./executor.ts";

type Draft = { action: Action; refs: Item[]; cost: number; level: "node" | "fileSub" };
/** `file` scope is plain text editing: the same operations, with no handle to name (the file is named once per program). */
export type Scope = "handles" | "file";
/** `gate-b` is the action set the recorded Gate B run had: no `put` or `cut`, and block-form `sub`. */
export type Ops = "compact" | "gate-b";
const costOf = (a: Action, scope: Scope, ops: Ops) => countTokens(printAction(a, { blockSub: ops === "gate-b" }).replace(/^(\w+(?: before| after| start| end)?) @\d+/, scope === "file" ? "$1" : "$1 @123") + "\n");

/** Shortest window of whole lexemes around [s, e) that occurs exactly once in `text`. */
function anchor(text: string, s: number, e: number): [number, number] | undefined {
  const bounds = [0];
  for (const t of lex(text)) bounds.push(bounds.at(-1)! + t.length);
  const lo = bounds.findLastIndex((b) => b <= s), hi = bounds.findIndex((b) => b >= e);
  let best: [number, number] | undefined;
  for (let left = 0; left <= lo && left <= 200; left++) {
    const start = bounds[lo - left]!;
    if (best && s - start >= best[1] - best[0]) break;
    for (let k = hi; k < bounds.length; k++) {
      const end = bounds[k]!;
      if (best && end - start >= best[1] - best[0]) break;
      if (end > start && unique(text, text.slice(start, end)) && text.includes(text.slice(start, end))) { best = [start, end]; break; }
    }
  }
  return best;
}

const occursOnce = (text: string, needle: string, from = 0) => { const first = text.indexOf(needle, from); return needle !== "" && first >= 0 && text.indexOf(needle, first + 1) < 0; };
const boundaries = (text: string) => { const out = [0]; for (const t of lex(text)) out.push(out.at(-1)! + t.length); return out; };
const REACH = 40;

/** `put`: one anchor right before or right after the insertion point. */
function putAnchors(text: string, at: number, bounds: number[]): { position: "before" | "after"; anchor: string }[] {
  const out: { position: "before" | "after"; anchor: string }[] = [];
  const i = bounds.indexOf(at);
  if (i < 0) return out;
  for (let k = 1; k <= REACH && i - k >= 0; k++) { const a = text.slice(bounds[i - k], at); if (occursOnce(text, a)) { out.push({ position: "after", anchor: a }); break; } }
  for (let k = 1; k <= REACH && i + k < bounds.length; k++) { const a = text.slice(at, bounds[i + k]); if (occursOnce(text, a)) { out.push({ position: "before", anchor: a }); break; } }
  return out;
}

/** `cut`: replace from a short unique start to a short end. Unchanged text pulled into an anchor is repeated in the code. */
function cutRange(text: string, start: number, end: number, replacement: string, bounds: number[]): { from: string; to: string; code: string } | undefined {
  const lo = bounds.findLastIndex((b) => b <= start), hi = bounds.findIndex((b) => b >= end);
  let from: [number, number] | undefined;
  for (let width = 1; width <= REACH && !from; width++)
    for (let a = lo; a >= Math.max(0, lo - width + 1) && !from; a--) { const s = bounds[a]!, e = bounds[a + width]; if (e !== undefined && e > start && occursOnce(text, text.slice(s, e))) from = [s, e]; }
  if (!from) return undefined;
  for (let width = 1; width <= REACH; width++)
    for (let b = hi; b <= Math.min(bounds.length - 1, hi + width - 1); b++) {
      const s = bounds[b - width], e = bounds[b]!;
      if (s === undefined || s < from[0] || !occursOnce(text, text.slice(s, e), from[0]) || text.indexOf(text.slice(s, e), from[0]) !== s) continue;
      return { from: text.slice(...from), to: text.slice(s, e), code: text.slice(from[0], start) + replacement + text.slice(end, e) };
    }
  return undefined;
}

/**
 * Candidates for one region, cheapest first. `current` is the file after all later regions were applied;
 * everything before `region.end` is still identical to the original, so original item positions hold up to there.
 */
function drafts(before: string, current: string, items: Item[], region: Region, scope: Scope, ops: Ops): Draft[] {
  const out: Draft[] = [];
  const push = (action: Action, refs: Item[], level: Draft["level"] = "node") => out.push({ action, refs, cost: costOf(action, scope, ops), level });
  const grown = current.length - before.length;
  // End of an item in the current text: items that contain the region grew by everything applied inside them.
  const endNow = (i: Item) => (i.end >= region.end ? i.end + grown : i.end);
  const ref = "@1";
  for (const item of items) {
    if (item.kind !== "file" && item.start === region.start && item.end === region.end) {
      if (item.syntax === "ClassItem" && /^[^\s"'`$]+$/.test(region.text)) push({ verb: "set", target: ref, value: { type: "string", value: region.text } }, [item]);
      if (region.text !== "") push({ verb: "replace", target: ref, code: region.text, splice: false }, [item]);
    }
    if (item.kind !== "file" && region.text === "" && item.start >= region.start - 200 && item.end <= region.end + 2 && item.start <= region.end && item.end >= region.start) push({ verb: "delete", targets: [ref] }, [item]);
    if (item.kind !== "file" && region.start === region.end) {
      if (item.end === region.start && item.end < region.end + 1) push({ verb: "insert", position: "after", anchor: ref, body: { type: "code", code: region.text, splice: false } }, [item]);
      if (item.start === region.start) push({ verb: "insert", position: "before", anchor: ref, body: { type: "code", code: region.text, splice: false } }, [item]);
    }
  }
  // `sub` inside the smallest few items that contain the region; the file handle always works.
  const containing = items.filter((i) => i.start <= region.start && (i.kind === "file" || i.end >= region.end)).sort((a, b) => a.end - a.start - (b.end - b.start));
  for (const item of [...containing.slice(0, 6), containing.at(-1)!]) {
    const from = item.kind === "file" ? 0 : item.start;
    const to = item.kind === "file" ? current.length : endNow(item);
    const text = current.slice(from, to);
    const level = item.kind === "file" ? "fileSub" : "node";
    const bounds = boundaries(text);
    const rs = region.start - from, re = region.end - from;
    if (ops === "gate-b") { /* no put or cut */ }
    else if (rs === re) for (const a of putAnchors(text, rs, bounds)) push({ verb: "put", target: ref, position: a.position, anchor: a.anchor, code: region.text }, [item], level);
    else { const c = cutRange(text, rs, re, region.text, bounds); if (c) push({ verb: "cut", target: ref, ...c }, [item], level); }
    const window = anchor(text, region.start - from, region.end - from);
    if (!window) continue;
    const old = text.slice(...window);
    const next = old.slice(0, region.start - from - window[0]) + region.text + old.slice(region.end - from - window[0]);
    push({ verb: "sub", target: ref, all: false, old, new: next }, [item], item.kind === "file" ? "fileSub" : "node");
  }
  const seen = new Set<string>();
  return out.sort((a, b) => a.cost - b.cost).filter((d) => { const k = printAction(d.action) + d.refs[0]!.start + d.refs[0]!.syntax; return !seen.has(k) && !!seen.add(k); });
}

export type Conversion = { ok: boolean; reason?: string; program?: Program; tokens: number; fileSubTokens: number; handles: number };

function withHandles(ws: Workspace, file: string, chosen: Draft[]): Program {
  const actions = chosen.map((d) => {
    const item = ws.items(file).find((i) => i.start === d.refs[0]!.start && i.end === d.refs[0]!.end && i.syntax === d.refs[0]!.syntax)!;
    const id = ws.handle(file, item);
    const a = structuredClone(d.action) as Record<string, unknown>;
    if ("target" in a) a.target = id;
    if ("anchor" in a) a.anchor = id;
    if ("targets" in a) a.targets = [id];
    return a as unknown as Action;
  });
  return { wip: false, actions };
}

export async function convertFile(file: string, before: string, after: string, regions: Region[], scope: Scope = "handles", ops: Ops = "compact"): Promise<Conversion> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "replay-")));
  const reset = () => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), before); };
  try {
    const all = itemsOf(file, before).items;
    const items = scope === "file" ? [all[0]!] : all;
    // Merge neighbouring regions while one action for both is cheaper than two.
    const cheapest = (r: Region, later: Region[]) => drafts(before, applyRegions(before, later), items, r, scope, ops)[0]?.cost ?? Infinity;
    let merged = [...regions].sort((a, b) => a.start - b.start);
    for (let i = 0; i + 1 < merged.length; ) {
      const x = merged[i]!, y = merged[i + 1]!, later = merged.slice(i + 2);
      const joined: Region = { start: x.start, end: y.end, text: x.text + before.slice(x.end, y.start) + y.text };
      if (cheapest(joined, later) <= cheapest(y, later) + cheapest(x, [y, ...later])) merged = [...merged.slice(0, i), joined, ...later];
      else i++;
    }
    // Later regions are applied first, so earlier positions stay valid.
    const order = [...merged].reverse();
    const options = order.map((r, k) => drafts(before, applyRegions(before, order.slice(0, k)), items, r, scope, ops));
    const pick = order.map(() => 0);
    for (let attempt = 0; attempt < 200; attempt++) {
      reset();
      if (options.some((o, k) => !o[pick[k]!])) break;
      const chosen = options.map((o, k) => o[pick[k]!]!);
      const ws = new Workspace(dir, { typeCheck: false });
      const program = withHandles(ws, file, chosen);
      const result = await ws.execute(program);
      if (result.status === "applied" && readFileSync(join(dir, file), "utf8") === after) {
        const header = scope === "file" ? countTokens(`edit ${file}\n`) : 0;
        return { ok: true, program, tokens: header + chosen.reduce((s, d) => s + d.cost, 0), fileSubTokens: chosen.filter((d) => d.level === "fileSub").reduce((s, d) => s + d.cost, 0), handles: new Set(program.actions.map((a) => JSON.stringify(a).match(/@\d+/)?.[0])).size };
      }
      // Find the first action whose partial effect is wrong, and move it to its next candidate.
      let bad = result.status === "rolledBack" && result.errors[0]!.code !== "syntax" ? result.errors[0]!.actionIndex : -1;
      if (bad < 0) {
        for (let k = 1; k <= chosen.length && bad < 0; k++) {
          reset();
          const probe = new Workspace(dir, { typeCheck: false });
          const partial = withHandles(probe, file, chosen.slice(0, k));
          const r = await probe.execute(partial);
          const want = applyRegions(before, order.slice(0, k));
          if (r.status === "applied" ? readFileSync(join(dir, file), "utf8") !== want : r.errors[0]!.code !== "syntax") bad = k - 1;
        }
      }
      if (bad < 0) {
        // Intermediate text does not parse, so partial runs cannot locate the fault: fall back to text subs everywhere.
        const fallback = options.map((o) => o.findIndex((d) => d.level === "fileSub"));
        if (fallback.every((v, k) => v === pick[k]) || fallback.some((v) => v < 0)) return { ok: false, reason: result.status === "rolledBack" ? `${result.errors[0]!.code}` : "output differs", tokens: 0, fileSubTokens: 0, handles: 0 };
        fallback.forEach((v, k) => (pick[k] = v));
      } else pick[bad]!++;
    }
    return { ok: false, reason: "no candidate combination reproduced the file", tokens: 0, fileSubTokens: 0, handles: 0 };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
