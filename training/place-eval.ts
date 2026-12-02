// experiments/2026-11-29-placement: remove a function from its file, and see which way of choosing finds the file.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { bestOf, modelScores, scaled, wordScores, type Candidate, type Wanted } from "./place.ts";

const root = join(import.meta.dir, "..");
const CASES = 200, PER_FILE = 3, CHOICES = 5;
let state = 20261129;
const random = (n: number) => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return Math.floor((state / 2 ** 32) * n); };
const shuffle = <T,>(list: T[]) => { for (let i = list.length - 1; i > 0; i--) { const j = random(i + 1); [list[i], list[j]] = [list[j]!, list[i]!]; } return list; };

// Clean clones that were excluded from training from the start.
const REPOS = ["hono", "kaibo"];
const tracked = (repo: string) => Bun.spawnSync(["git", "-C", join(root, ".work", repo), "ls-files", "*.ts", "*.tsx"]).stdout.toString().split("\n")
  .filter((f) => f && !/\.d\.ts$|\.(test|spec)\.tsx?$|(^|\/)(__tests__|test|tests|_generated|node_modules)\//.test(f)).sort();

const functionsOf = (text: string) => {
  const source = ts.createSourceFile("f.ts", text, ts.ScriptTarget.Latest, true);
  return source.statements.flatMap((s) => {
    if (!ts.isFunctionDeclaration(s) || !s.name || !s.body) return [];
    const doc = (text.slice(s.getFullStart(), s.getStart(source)).match(/\/\*\*[\s\S]*?\*\//g)?.at(-1) ?? "")
      .replace(/^\/\*\*|\*\/$/g, "").split("\n").map((l) => l.replace(/^\s*\*\s?/, "").trim()).filter((l) => l && !l.startsWith("@")).join(" ").slice(0, 200);
    return [{ name: s.name.text, start: s.getFullStart(), end: s.getEnd(), head: text.slice(s.getStart(source), s.body.getStart(source) + 1), doc }];
  });
};

type Case = { pkg: string; wanted: Wanted; choices: Candidate[]; answer: number };
const cases: Case[] = [];
for (const repo of REPOS) {
  const files = tracked(repo).flatMap((path) => {
    const text = readFileSync(join(root, ".work", repo, path), "utf8");
    if (text.length > 60_000) return [];
    const functions = functionsOf(text);
    return functions.length ? [{ path, text, functions }] : [];
  });
  const area = (path: string) => path.split("/").slice(0, -1).slice(0, 2).join("/");
  // Every function that leaves something behind in its file, in random order.
  const pool = shuffle(files.filter((f) => f.functions.length >= 2).flatMap((owner) => shuffle([...owner.functions]).slice(0, PER_FILE).map((fn) => ({ owner, fn }))));
  for (const { owner, fn } of pool.slice(0, CASES / REPOS.length)) {
    const near = files.filter((f) => f !== owner && area(f.path) === area(owner.path));
    const others = near.length >= CHOICES - 1 ? near : files.filter((f) => f !== owner);
    const rest = owner.text.slice(0, fn.start) + owner.text.slice(fn.end);
    const choices = shuffle([{ path: owner.path, text: rest }, ...shuffle([...others]).slice(0, CHOICES - 1).map((f) => ({ path: f.path, text: f.text }))]);
    cases.push({ pkg: repo, wanted: { head: fn.head, doc: fn.doc }, choices, answer: choices.findIndex((c) => c.path === owner.path) });
  }
  console.log(`${repo}: ${files.length} files with functions, ${pool.length} possible cases`);
}
console.log(`${cases.length} cases from ${new Set(cases.map((c) => c.pkg)).size} repos`);

const items = cases.flatMap((c) => c.choices.map((file) => ({ wanted: c.wanted, file })));
const models = { writer: modelScores(items), base: modelScores(items, join(root, ".work/ckpt/base/weights.bin")) };
const records = cases.map((c, i) => {
  const words = wordScores(c.wanted, c.choices);
  const row = (name: keyof typeof models) => models[name].slice(i * CHOICES, (i + 1) * CHOICES);
  const pair = (name: keyof typeof models) => scaled(row(name)).map((s, k) => s + scaled(words)[k]!);
  return { pkg: c.pkg, commented: !!c.wanted.doc, words: bestOf(words) === c.answer, writer: bestOf(row("writer")) === c.answer, base: bestOf(row("base")) === c.answer, writerAndWords: bestOf(pair("writer")) === c.answer, baseAndWords: bestOf(pair("base")) === c.answer };
});
for (const arm of ["words", "writer", "base", "writerAndWords", "baseAndWords"] as const) {
  const right = records.filter((r) => r[arm]).length;
  const by = REPOS.map((repo) => `${repo} ${records.filter((r) => r.pkg === repo && r[arm]).length}/${records.filter((r) => r.pkg === repo).length}`).join(", ");
  console.log(`${arm.padEnd(16)} ${right} of ${records.length} (${((100 * right) / records.length).toFixed(1)}%)   ${by}`);
}
writeFileSync(join(root, "experiments/2026-11-29-placement/runs-200.jsonl"), records.map((r) => JSON.stringify(r)).join("\n") + "\n", { flag: "wx" });
