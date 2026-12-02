// Which file does a new function belong in? Two ways to score a file: our model's own probability of the function's
// first line after reading the end of that file, and plain word matching.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VOCAB } from "./bpe.ts";
import { bpe } from "./complete.ts";

const root = join(import.meta.dir, "..");
export type Candidate = { path: string; text: string };
/** What is known before the function exists: its comment and first line. */
export type Wanted = { head: string; doc: string };
const CONTEXT = 400;

const asked = (w: Wanted) => `\n\n${w.doc ? `/** ${w.doc.replaceAll("*/", "")} */\n` : ""}${w.head}`;

/** The model's mean log probability of the new first line after each file. Higher fits better. */
export function modelScores(items: { wanted: Wanted; file: Candidate }[], weights = join(root, ".work/ckpt/writer/weights.bin")): number[] {
  const tok = bpe();
  const prompts = items.map(({ wanted, file }) => {
    const tail = tok.encode(asked(wanted)).slice(0, 100);
    const before = [...tok.encode(`// ${file.path}\n`), ...tok.encode(file.text.trimEnd()).slice(-CONTEXT)];
    return { ids: [VOCAB.end, ...before, ...tail], tail: tail.length };
  });
  const dir = mkdtempSync(join(tmpdir(), "acts-place-"));
  writeFileSync(join(dir, "in.json"), JSON.stringify(prompts));
  const r = Bun.spawnSync([join(root, ".work/bin/lm"), "score", "--weights", weights, "--prompts", join(dir, "in.json"), "--out", join(dir, "out.json")], { stdout: "ignore", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`the model failed to score files: ${r.stderr.toString().slice(0, 200)}`);
  return JSON.parse(readFileSync(join(dir, "out.json"), "utf8")) as number[];
}

// Words that say nothing about what a file is for.
const COMMON = new Set("export function const let return number string boolean void null undefined type interface import from async await new the a an of to and or is if it this returns given ts tsx src lib index".split(" "));

export const words = (text: string): string[] => text
  .replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/)
  .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w))
  .filter((w) => w.length > 1 && !COMMON.has(w));

/** Matching words, rare ones counting more. A word in the path counts three times one in the text. */
export function wordScores(wanted: Wanted, files: Candidate[]): number[] {
  const want = [...new Set(words(`${wanted.doc} ${wanted.head}`))];
  const bags = files.map((f) => {
    const bag = new Map<string, number>();
    for (const w of words(f.text)) bag.set(w, (bag.get(w) ?? 0) + 1);
    return { path: new Set(words(f.path)), bag };
  });
  const rarity = new Map(want.map((w) => [w, Math.log(1 + files.length / (1 + bags.filter((b) => b.bag.has(w) || b.path.has(w)).length))]));
  return bags.map((b) => want.reduce((sum, w) => sum + rarity.get(w)! * ((b.path.has(w) ? 3 : 0) + Math.log(1 + (b.bag.get(w) ?? 0))), 0));
}

/** Mean 0 and standard deviation 1, so two kinds of score can be added. */
export function scaled(scores: number[]): number[] {
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const spread = Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / scores.length);
  return scores.map((s) => (spread > 1e-9 ? (s - mean) / spread : 0));
}

export const bestOf = (scores: number[]) => scores.indexOf(Math.max(...scores));
