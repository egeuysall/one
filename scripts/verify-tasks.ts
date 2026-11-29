/** Each task must fail on the untouched repo and pass with the reference, 5 times in a row, and type check. */
import { rmSync } from "node:fs";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { parseProgram, Workspace } from "@repo/actions";
import { grade, loadTask, workspaceCopy } from "@repo/eval";

const dir = join(import.meta.dir, "../tasks");
let ok = true;
for (const id of readdirSync(dir).sort()) {
  const task = loadTask(join(dir, id));
  const results: string[] = [];
  for (const [label, reference] of [["before", false], ["after", true]] as const) {
    const root = workspaceCopy(task, reference);
    let passes = 0;
    for (let i = 0; i < 5; i++) if ((await grade(task, root)).passed) passes++;
    const types = await new Workspace(root).execute(parseProgram("check"));
    const typed = types.status === "applied" && types.output.includes("no new errors");
    results.push(`${label} ${passes}/5`);
    if (passes !== (reference ? 5 : 0) || !typed) ok = false;
    rmSync(root, { recursive: true, force: true });
  }
  console.log(id.padEnd(26), results.join("  "));
}
console.log(ok ? "all tasks valid" : "TASK VERIFICATION FAILED");
if (!ok) process.exit(1);
