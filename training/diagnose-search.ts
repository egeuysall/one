// Where the benchmark's failures and time come from: bun training/diagnose-search.ts
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BATCH, localImports, propose, replaceFunction, REWRITE, runExamples, targetsIn, type Example, type Warm } from "./agent.ts";
import { BENCH } from "./bench-tasks.ts";
import { parseLine, type Line } from "./prompt.ts";

const FAILED = ["digitCount", "shout", "reverseText", "isPalindromeWord", "endsWithQuestion", "longestText", "gradeFor", "shippingCost", "initialsOf"];
const examplesOf = (lines: string[]): Example[] => lines.map((l) => { const p = parseLine(l) as Line; return { call: p.call, expected: p.expected! }; });
let generating = 0, running = 0, total = 0, usable = 0, selfCalls = 0, run = 0;
const warm: Warm = {};
for (const task of BENCH.filter((t) => FAILED.includes(t.id))) {
  const stub = `/** ${task.doc} */\n${task.head}\n  return undefined as never; // TODO\n}\n`;
  const dir = mkdtempSync(join(tmpdir(), "one-diag-"));
  writeFileSync(join(dir, "one.ts"), stub);
  const files = localImports(dir, "one.ts", stub);
  const examples = examplesOf(task.lines);
  const target = { ...targetsIn("one.ts", stub)[0]!, examples };
  let own = 0, kept = 0, best = 0;
  for (const [round, source] of REWRITE.entries()) {
    let at = performance.now();
    const proposals = await propose(target, source, 1000 + round);
    generating += performance.now() - at;
    total += BATCH; kept += proposals.length;
    const body = (code: string) => code.slice(code.indexOf("{") + 1);
    own += proposals.filter((p) => new RegExp(`\\b${task.id}\\s*\\(`).test(body(p))).length;
    const fresh = [...new Set(proposals)];
    if (!fresh.length) continue;
    at = performance.now();
    const scores = await runExamples(files, "one.ts", task.id, fresh.map((c) => replaceFunction(stub, task.id, c)), examples, warm);
    running += performance.now() - at;
    run += fresh.length;
    best = Math.max(best, ...scores);
  }
  usable += kept; selfCalls += own;
  console.log(`${task.id.padEnd(18)} closed ${kept} (with bound copies), self-calling ${own}, best ${best} of ${examples.length}`);
  rmSync(dir, { recursive: true, force: true });
}
await warm.box?.destroy();
console.log(`\nasked ${total}, versions ${usable}, self-calling ${selfCalls}`);
console.log(`generation ${(generating / 1000).toFixed(1)}s (one batch at a time), sandbox ${(running / 1000).toFixed(1)}s for ${run} runs (${Math.round(running / run)}ms each)`);
