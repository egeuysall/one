// One benchmark for the search: bun training/bench.ts <label>. Reports correct, wrong, nothing, attempts and time.
// Seeds are fixed, so two runs of the same code give the same code back; only the times move.
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ATTEMPTS, localImports, replaceFunction, REWRITE, runExamples, solve, targetsIn, type Example } from "./agent.ts";
import { BENCH } from "./bench-tasks.ts";
import { parseLine, type Line } from "./prompt.ts";
import { writerPath } from "./weights.ts";

const label = process.argv[2];
if (!label || !/^[\w-]+$/.test(label)) throw new Error("give a short label, for example: baseline");
const folder = join(import.meta.dir, "../experiments/2026-12-04-performance");
mkdirSync(folder, { recursive: true });
const out = join(folder, `${label}.jsonl`);
// Fails if a record already exists, so a recorded run is never overwritten.
writeFileSync(out, "", { flag: "wx" });
const examplesOf = (lines: string[]): Example[] => lines.map((l) => { const p = parseLine(l) as Line | { problem: string }; if ("problem" in p) throw new Error(`bad line ${l}: ${p.problem}`); return { call: p.call, expected: p.expected! }; });
for (const t of BENCH) examplesOf([...t.lines, ...t.hidden]);

// ONE_BENCH_SMALL_FIRST=1 asks the 30M model every way once before the usual search.
const small = REWRITE.filter((s) => s.weights === "writer").map((s) => ({ ...s, label: `small ${s.label}`, weights: "small" as const }));
const ways = process.env.ONE_BENCH_SMALL_FIRST ? [...small, ...ATTEMPTS] : ATTEMPTS;
console.log(`weights: ${writerPath(undefined, undefined, "pro")}`);
const rows: { correct: boolean; returned: boolean; seconds: number; tried: number; tested: number }[] = [];
for (const task of BENCH) {
  const stub = `/** ${task.doc} */\n${task.head}\n  return undefined as never; // TODO\n}\n`;
  const dir = mkdtempSync(join(tmpdir(), "one-bench-"));
  writeFileSync(join(dir, "one.ts"), stub);
  const files = localImports(dir, "one.ts", stub);
  const result = await solve(dir, targetsIn("one.ts", stub)[0]!, examplesOf(task.lines), { ways });
  const hidden = examplesOf(task.hidden);
  const correct = result.code !== null && (await runExamples(files, "one.ts", task.id, [replaceFunction(stub, task.id, result.code)], hidden))[0] === hidden.length;
  rmSync(dir, { recursive: true, force: true });
  const row = { id: task.id, returned: result.code !== null, correct, tried: result.tried, tested: result.tested, passing: result.passing, seconds: Math.round(result.seconds * 10) / 10, code: result.code };
  rows.push(row);
  appendFileSync(out, `${JSON.stringify(row)}\n`);
  console.log(`${task.id.padEnd(18)} ${correct ? "correct" : row.returned ? "wrong  " : "nothing"} ${String(row.tried).padStart(4)} tried ${row.seconds}s`);
}
const sorted = rows.map((r) => r.seconds).sort((a, b) => a - b);
const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0);
console.log(`\n${label}: correct ${sum((r) => Number(r.correct))}, wrong ${sum((r) => Number(r.returned && !r.correct))}, nothing ${sum((r) => Number(!r.returned))} of ${rows.length}`);
console.log(`time ${Math.round(sum((r) => r.seconds))}s in all, p50 ${at(0.5)}s, p95 ${at(0.95)}s. tried ${sum((r) => r.tried)}, run in the sandbox ${sum((r) => r.tested)}`);
