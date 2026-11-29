// Stage 2 test: 500 planted bugs from held-out packages. The model's reply is data: it is parsed, never executed.
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { complete } from "./complete.ts";
import { bugs, flip, promptOf, sites, T, type Bug } from "./bugs.ts";
import { bpe } from "./complete.ts";

const root = join(import.meta.dir, "..");
const weights = process.argv[2] ?? join(root, ".work/ckpt/repair/weights.bin");
const tok = bpe();
// Keep only bugs whose prompt and answer fit the generation window used below.
const list = bugs("val", 5000).filter((b) => tok.encode(promptOf(b)).length <= T - 100).slice(0, 500);

export function score(b: Bug, reply: string): { valid: boolean; exact: boolean } {
  try {
    const c = JSON.parse(reply) as { do?: unknown; old?: unknown; new?: unknown };
    if (c.do !== "sub" || typeof c.old !== "string" || typeof c.new !== "string" || !c.old || b.broken.split(c.old).length !== 2) return { valid: false, exact: false };
    const replacement = c.new;
    return { valid: true, exact: b.broken.replace(c.old, () => replacement) === b.fixed };
  } catch { return { valid: false, exact: false }; }
}

// Baselines with no model: flip the first flippable place, or one chosen by hash.
const rule = (b: Bug, pick: (n: number) => number) => { const all = sites(b.broken); return all.length ? flip(b.broken, all[pick(all.length)]!) === b.fixed : false; };
const first = list.filter((b) => rule(b, () => 0)).length;
const random = list.filter((b) => rule(b, (n) => createHash("sha1").update(b.broken).digest().readUInt32BE(0) % n)).length;

const replies = complete(list.map(promptOf), weights, 100);
const scores = list.map((b, i) => score(b, replies[i]!));
const report = { weights: weights.split(".work/")[1], bugs: list.length, validCommand: scores.filter((s) => s.valid).length, exactFix: scores.filter((s) => s.exact).length, baselineFlipFirst: first, baselineRandomPlace: random };
writeFileSync(join(root, "experiments/2026-11-28-m6-from-scratch/repair.json"), JSON.stringify(report, null, 1) + "\n");
writeFileSync(join(root, ".work/gen/repair-samples.json"), JSON.stringify(list.slice(0, 20).map((b, i) => ({ broken: b.broken, expected: b.command, reply: replies[i] })), null, 1));
console.log(report);
