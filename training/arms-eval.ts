// Scores the agent on a task set, with or without the one-line description above the stub.
//   bun training/arms-eval.ts <chat|fresh> <label> <with|without> [repeat]
// `repeat` runs the list of ways that many times with new seeds (default 1, the current agent).
// Set ONE_WRITER_WEIGHTS to score other weights. Records go to experiments/2026-12-01-free-ways/<set>-<label>.jsonl.
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localImports, replaceFunction, REWRITE, runExamples, solve, targetsIn, WEIGHTS, type Example } from "./agent.ts";
import { parseLine, type Line } from "./prompt.ts";

type Task = { id: string; head: string; doc: string; lines: string[]; hidden: string[] };
const [set, label, described, repeatText = "1"] = process.argv.slice(2);
const repeat = Number(repeatText);
if (!Number.isInteger(repeat) || repeat < 1) throw new Error("repeat is a whole number of at least 1");
if (set !== "chat" && set !== "fresh") throw new Error("first argument: chat or fresh");
if (!label || !/^[\w-]+$/.test(label)) throw new Error("second argument: a short label");
if (described !== "with" && described !== "without") throw new Error("third argument: with or without");
const TASKS: Task[] = set === "chat" ? (await import("./chat-tasks.ts")).CHAT : (await import("./fresh-tasks.ts")).FRESH;

const dir0 = join(import.meta.dir, "../experiments/2026-12-01-free-ways");
mkdirSync(dir0, { recursive: true });
const out = join(dir0, `${set}-${label}.jsonl`);
// Fails if a record already exists, so a recorded run is never overwritten.
writeFileSync(out, "", { flag: "wx" });
const examplesOf = (lines: string[]): Example[] => lines.map((l) => { const p = parseLine(l) as Line | { problem: string }; if ("problem" in p) throw new Error(`bad line ${l}: ${p.problem}`); return { call: p.call, expected: p.expected! }; });
for (const task of TASKS) examplesOf([...task.lines, ...task.hidden]);

let agent = 0, returned = 0, wrong = 0, seconds = 0;
for (const task of TASKS) {
  const stub = `${described === "with" ? `/** ${task.doc} */\n` : ""}${task.head}\n  return undefined as never; // TODO\n}\n`;
  const dir = mkdtempSync(join(tmpdir(), "acts-arms-"));
  writeFileSync(join(dir, "acts.ts"), stub);
  const files = localImports(dir, "acts.ts", stub);
  const result = await solve(dir, targetsIn("acts.ts", stub)[0]!, examplesOf(task.lines), { ways: Array.from({ length: repeat }, () => REWRITE).flat() }); // explicit, so the label always says what ran
  const hidden = examplesOf(task.hidden);
  const right = result.code !== null && (await runExamples(files, "acts.ts", task.id, [replaceFunction(stub, task.id, result.code)], hidden))[0] === hidden.length;
  agent += Number(right); returned += Number(result.code !== null); wrong += Number(result.code !== null && !right); seconds += result.seconds;
  appendFileSync(out, `${JSON.stringify({ id: task.id, agentReturned: result.code !== null, agentCorrect: right, tried: result.tried, seconds: Math.round(result.seconds), code: result.code })}\n`);
  console.log(`${task.id.padEnd(18)} agent=${right ? "correct" : result.code ? "wrong  " : "nothing"} ${Math.round(result.seconds)}s`);
}
console.log(`\n${set} ${label} (${described} description, x${repeat}, ${WEIGHTS.writer.split("/").slice(-3).join("/")}): agent correct ${agent} of ${TASKS.length}, returned ${returned}, wrong ${wrong}, ${Math.round(seconds)} s`);
