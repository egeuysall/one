// Preregistered measures 4 and 5: does the model write code? Generated code runs only in the offline sandbox.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Sandbox } from "../packages/harness/src/sandbox.ts";
import { IMAGE } from "../packages/eval/src/task.ts";
import { closeFunction, complete } from "./complete.ts";
import { heldOutHeaders, TINY } from "./cases.ts";

const root = join(import.meta.dir, "..");
const out = join(root, "experiments/2026-11-28-m6-from-scratch");
const weights = process.argv[2] ?? join(root, ".work/ckpt/base/weights.bin");

// 4. Function headers from held-out packages, with the preceding file text as context.
const headers = heldOutHeaders();
const fromHeaders = complete(headers.map((h) => h.context + h.head), weights);
const closed = headers.map((h, i) => closeFunction(h.head, fromHeaders[i]!));
const nonEmpty = closed.filter((c, i) => c !== null && c.slice(headers[i]!.head.length, -1).trim().length > 0).length;

const tinyOut = complete(TINY.map((t) => t.head), weights);
const tiny: { name: string; passed: boolean; code: string }[] = [];
for (const [i, t] of TINY.entries()) {
  const code = closeFunction(t.head, tinyOut[i]!);
  let passed = false;
  if (code) {
    const dir = mkdtempSync(join(tmpdir(), "tiny-"));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "code.ts"), code + "\n");
    writeFileSync(join(dir, "code.test.ts"), `import { expect, test } from "bun:test";\nimport { ${t.name} } from "./code";\ntest("t", () => { ${t.test} });\n`);
    const box = await Sandbox.start(IMAGE);
    try { await box.copyIn(dir); passed = (await box.exec(["bun", "test", "./code.test.ts"], 20_000)).exitCode === 0; } finally { await box.destroy(); }
  }
  tiny.push({ name: t.name, passed, code: code ?? t.head + tinyOut[i]!.slice(0, 300) });
}
const report = { weights: weights.split(".work/")[1], headers: { prompts: headers.length, parses: closed.filter(Boolean).length, parsesWithNonEmptyBody: nonEmpty }, tiny: { passed: tiny.filter((t) => t.passed).length, of: tiny.length, cases: tiny } };
writeFileSync(join(out, "code-check.json"), JSON.stringify(report, null, 1) + "\n");
// Samples from held-out third-party files stay out of the repo.
writeFileSync(join(root, ".work/gen/header-samples.json"), JSON.stringify(headers.slice(0, 20).map((h, i) => ({ head: h.head, completion: closed[i] ?? fromHeaders[i]!.slice(0, 300) })), null, 1));
console.log(JSON.stringify({ ...report, tiny: { passed: report.tiny.passed, of: 10, names: tiny.map((t) => `${t.name}:${t.passed}`) } }, null, 1));
