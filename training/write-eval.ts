// M6b Part A measures for one set of weights:  bun training/write-eval.ts <weights.bin> <label>
// Generated code runs only in the offline sandbox.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Sandbox } from "../packages/harness/src/sandbox.ts";
import { IMAGE } from "../packages/eval/src/task.ts";
import { closeFunction, complete } from "./complete.ts";
import { FRESH, heldOutHeaders, TINY, type Case } from "./cases.ts";

const [weights, label] = process.argv.slice(2);
if (!weights || !label) throw new Error("usage: bun training/write-eval.ts <weights.bin> <label>");

/** Some 20-character piece occurs 4 or more times. */
export function loops(text: string): boolean {
  const count = new Map<string, number>();
  for (let i = 0; i + 20 <= text.length; i++) {
    const k = text.slice(i, i + 20);
    if (!k.trim()) continue;
    const seen = count.get(k) ?? 0;
    if (seen >= 3) return true;
    count.set(k, seen + 1);
  }
  return false;
}

const headers = heldOutHeaders();
const outputs = complete(headers.map((h) => h.context + h.head), weights);
const closed = headers.map((h, i) => closeFunction(h.head, outputs[i]!));
async function run(cases: Case[]) {
  const replies = complete(cases.map((t) => t.head), weights);
  const results: { name: string; passed: boolean; loops: boolean; code: string }[] = [];
  for (const [i, t] of cases.entries()) {
    const code = closeFunction(t.head, replies[i]!);
    let passed = false;
    if (code) {
      const dir = mkdtempSync(join(tmpdir(), "tiny-"));
      writeFileSync(join(dir, "code.ts"), code + "\n");
      writeFileSync(join(dir, "code.test.ts"), `import { expect, test } from "bun:test";\nimport { ${t.name} } from "./code";\ntest("t", () => { ${t.test} });\n`);
      const box = await Sandbox.start(IMAGE);
      try { await box.copyIn(dir); passed = (await box.exec(["bun", "test", "./code.test.ts"], 20_000)).exitCode === 0; } finally { await box.destroy(); rmSync(dir, { recursive: true, force: true }); }
    }
    const shown = code ? code.slice(t.head.length) : replies[i]!;
    results.push({ name: t.name, passed, loops: loops(shown), code: code ?? t.head + replies[i]!.slice(0, 300) });
  }
  return results;
}
const old = await run(TINY), fresh = await run(FRESH);
const report = {
  label,
  headers: { prompts: headers.length, parses: closed.filter(Boolean).length, loops: headers.filter((h, i) => loops(closed[i] ? closed[i]!.slice(h.head.length) : outputs[i]!)).length },
  oldTiny: { passed: old.filter((r) => r.passed).length, of: old.length, loops: old.filter((r) => r.loops).length },
  freshTiny: { passed: fresh.filter((r) => r.passed).length, of: fresh.length, loops: fresh.filter((r) => r.loops).length },
};
writeFileSync(join(import.meta.dir, "..", `experiments/2026-11-28-m6b-why-and-writing/write-${label}.json`), JSON.stringify({ ...report, cases: { old, fresh } }, null, 1) + "\n");
console.log(JSON.stringify(report));
