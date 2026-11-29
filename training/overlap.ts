// Review check: exact-file dedup does not stop one function from being copied into two packages.
// Counts test functions that also occur in training functions, ignoring whitespace.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { bugs, promptOf, T } from "./bugs.ts";
import { bpe } from "./complete.ts";

const tok = bpe();
const key = (s: string) => s.replace(/\s+/g, "");
const test = bugs("val", 5000).filter((b) => tok.encode(promptOf(b)).length <= T - 100).slice(0, 500);
const train = new Set(bugs("train", 100_000).map((b) => key(b.fixed)));
const seen = test.map((b) => train.has(key(b.fixed)));
const out = { testBugs: test.length, uniqueTestFunctions: new Set(test.map((b) => b.fixed)).size, fixedFunctionAlsoInTraining: seen.filter(Boolean).length, which: seen.flatMap((x, i) => (x ? [i] : [])) };
writeFileSync(join(import.meta.dir, "..", "experiments/2026-11-28-m6-from-scratch/overlap.json"), JSON.stringify(out) + "\n");
console.log({ testBugs: out.testBugs, uniqueTestFunctions: out.uniqueTestFunctions, fixedFunctionAlsoInTraining: out.fixedFunctionAlsoInTraining });
