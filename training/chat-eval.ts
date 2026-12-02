// Scores writer weights on the chat-shaped tasks: bun training/chat-eval.ts <label>
// Set ONE_WRITER_WEIGHTS to score other weights. See experiments/2026-12-01-why-requests-fail/prereg.md.
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localImports, replaceFunction, runExamples, solve, targetsIn, WEIGHTS, type Example } from "./agent.ts";
import { closeFunction, completeAsync } from "./complete.ts";
import { parseLine, type Line } from "./prompt.ts";
import { CHAT as YARD } from "./chat-tasks.ts";

const label = process.argv[2];
if (!label || !/^[\w-]+$/.test(label)) throw new Error("give a short label, for example: before");
const out = join(import.meta.dir, `../experiments/2026-12-01-why-requests-fail/chat-${label}.jsonl`);
// Fails if a record already exists, so a recorded run is never overwritten.
writeFileSync(out, "", { flag: "wx" });
const examplesOf = (lines: string[]): Example[] => lines.map((l) => { const p = parseLine(l) as Line | { problem: string }; if ("problem" in p) throw new Error(`bad line ${l}: ${p.problem}`); return { call: p.call, expected: p.expected! }; });
for (const task of YARD) examplesOf([...task.lines, ...task.hidden]);

let model = 0, agent = 0;
for (const [index, task] of YARD.entries()) {
  const stub = `${task.head}\n  return undefined as never; // TODO\n}\n`;
  const dir = mkdtempSync(join(tmpdir(), "acts-yard-"));
  writeFileSync(join(dir, "acts.ts"), stub);
  const files = localImports(dir, "acts.ts", stub);
  const passes = async (versions: string[], lines: Example[]) => (versions.length ? runExamples(files, "acts.ts", task.id, versions.map((v) => replaceFunction(stub, task.id, v)), lines) : []);

  const prompt = `/** ${task.doc} */\n${task.head}`;
  const samples: string[] = [];
  for (const [k, temperature] of [0.4, 0.8].entries()) {
    for (const text of await completeAsync(Array(20).fill(prompt), WEIGHTS.writer, 120, { temperature, seed: 5000 + index * 2 + k })) {
      const code = closeFunction(prompt, text);
      if (code) samples.push(code.slice(prompt.length - task.head.length));
    }
  }
  const all = examplesOf([...task.lines, ...task.hidden]);
  const scores = await passes([...new Set(samples)], all);
  const own = scores.some((s) => s === all.length);

  const result = await solve(dir, targetsIn("acts.ts", stub)[0]!, examplesOf(task.lines));
  const hidden = examplesOf(task.hidden);
  const right = result.code !== null && (await passes([result.code], hidden))[0] === hidden.length;

  model += Number(own); agent += Number(right);
  appendFileSync(out, `${JSON.stringify({ id: task.id, model: own, agentReturned: result.code !== null, agentCorrect: right, tried: result.tried, seconds: Math.round(result.seconds), code: result.code })}\n`);
  console.log(`${task.id.padEnd(18)} model=${own ? "yes" : "no "} agent=${right ? "correct" : result.code ? "wrong  " : "nothing"}`);
}
console.log(`\n${label}: model ${model} of ${YARD.length}, agent correct ${agent} of ${YARD.length}`);
