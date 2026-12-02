// The preregistered prompt-line check: experiments/2026-11-29-prompt-lines/prereg.md. One run per task.
// Throwaway projects are created in the system temp folder and left there.
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { sandboxRunner } from "../packages/harness/src/agent.ts";
import { Memory } from "../packages/harness/src/memory.ts";
import { Stage } from "../packages/harness/src/stage.ts";
import { IMAGE } from "../packages/eval/src/task.ts";
import { Pilot } from "./pilot.ts";
import { PROMPT_TASKS } from "./prompt-tasks.ts";
import { ensureExported, findName, parseLine, renderSpec, type Line, type Place } from "./prompt.ts";

const out = join(import.meta.dir, "../experiments/2026-11-29-prompt-lines/runs.jsonl");
// Fails if a record already exists, so a recorded run is never overwritten.
writeFileSync(out, "", { flag: "wx" });
const run = sandboxRunner(IMAGE);

for (const task of PROMPT_TASKS) {
  const dir = mkdtempSync(join(tmpdir(), "acts-eval-project-"));
  for (const [path, text] of Object.entries(task.files)) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); }
  const pilot = new Pilot({ root: dir, memory: new Memory(dir, mkdtempSync(join(tmpdir(), "acts-eval-home-"))), run });
  const started = performance.now();
  const turn = await pilot.send(task.lines.join("\n"));
  const seconds = Math.round((performance.now() - started) / 1000);
  const returned = turn.status === "done" && turn.changes.length > 0;
  const code = turn.changes.filter((c) => c.path !== "one.test.ts").map((c) => ({ path: c.path, after: c.after }));
  let correct = false, hiddenOutput = "";
  if (returned) {
    pilot.resolve(true);
    const stage = new Stage(dir);
    try {
      const hidden = task.hidden.map((h) => parseLine(h) as Line);
      const places = new Map<string, Place>();
      for (const name of new Set(hidden.map((h) => h.name))) {
        const file = findName(stage, name)[0]!;
        places.set(name, { file, isAsync: ensureExported(file, stage.read(file), name).isAsync });
      }
      stage.write("hidden.test.ts", renderSpec(hidden, places));
      const r = await run(stage.dir, ["bun", "test", "hidden.test.ts"]);
      correct = r.ok;
      hiddenOutput = r.ok ? "" : r.output.slice(-600);
    } finally {
      stage.dispose();
    }
  } else pilot.dispose();
  const record = { id: task.id, kind: task.kind, status: turn.status, returned, correct, seconds, answer: turn.answer, code, hiddenOutput };
  appendFileSync(out, `${JSON.stringify(record)}\n`);
  console.log(`${task.id.padEnd(12)} ${task.kind.padEnd(9)} returned=${returned} correct=${correct} ${seconds}s`);
}
