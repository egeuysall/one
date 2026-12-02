// The preregistered new-function comparison: experiments/2026-11-29-new-functions/prereg.md.
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLASSIC, localImports, replaceFunction, REWRITE, runExamples, solve, targetsIn, type Example } from "./agent.ts";
import { paramsOf } from "./ask.ts";
import { NEW_TASKS } from "./new-tasks.ts";
import { parseLine, stubFor, type Line } from "./prompt.ts";

const out = join(import.meta.dir, "../experiments/2026-11-29-new-functions/runs.jsonl");
// Fails if a record already exists, so a recorded run is never overwritten.
writeFileSync(out, "", { flag: "wx" });
const examplesOf = (lines: string[]): Example[] => lines.map((l) => { const p = parseLine(l) as Line; return { call: p.call, expected: p.expected! }; });

/** The first line as the agent built it before: every input is `a`, `b`, ... */
function oldHead(head: string): string {
  return [...paramsOf(head).entries()].reverse().reduce((h, [i, p]) => h.slice(0, p.start) + String.fromCharCode(97 + i) + h.slice(p.end), head);
}

for (const task of NEW_TASKS) {
  // Which arm goes first alternates, so neither always gets the warmer machine.
  const arms = NEW_TASKS.indexOf(task) % 2 ? ["new", "old"] : ["old", "new"];
  for (const arm of arms) {
    const dir = mkdtempSync(join(tmpdir(), "acts-new-eval-"));
    const stub = stubFor(task.id, task.lines.map((l) => parseLine(l) as Line));
    const code = arm === "old" ? stub.code.replace(stub.head, oldHead(stub.head)) : stub.code;
    writeFileSync(join(dir, "one.ts"), code);
    const r = await solve(dir, targetsIn("one.ts", code)[0]!, examplesOf(task.lines), { ways: arm === "old" ? CLASSIC : REWRITE });
    let correct = false;
    if (r.code) {
      const hidden = examplesOf(task.hidden);
      const version = replaceFunction(code, task.id, r.code);
      correct = (await runExamples(localImports(dir, "one.ts", code), "one.ts", task.id, [version], hidden))[0] === hidden.length;
    }
    appendFileSync(out, `${JSON.stringify({ id: task.id, arm, returned: r.code !== null, correct, tried: r.tried, seconds: Math.round(r.seconds), code: r.code })}\n`);
    console.log(`${task.id.padEnd(12)} ${arm}  returned=${r.code !== null} correct=${correct} ${Math.round(r.seconds)}s`);
  }
}
