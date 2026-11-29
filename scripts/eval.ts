/**
 * `bun run eval`: runs arms on tasks with a LOCAL model, saves every raw run, then writes the report.
 * `bun run eval -- --report-only` regenerates the report from saved runs.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRICE_SHEETS } from "@repo/config";
import { ARMS, ollama, runLoop, Sandbox, type ArmName, type History } from "@repo/harness";
import { compare, costPerSolved, gateC, gateE1, grade, IMAGE, loadTask, successRate, workspaceCopy, type Row } from "@repo/eval";

const root = join(import.meta.dir, "..");
const flag = (name: string, fallback: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1]! : fallback; };
const modelName = flag("model", "qwen3:4b");
if (!process.argv.includes("--out")) throw new Error("pass --out <experiment folder>; there is no default, so a recorded experiment is not overwritten by accident");
const outDir = join(root, flag("out", ""));
const runsFile = join(outDir, "runs.jsonl");
const repeats = Number(flag("repeats", "3"));
const split = flag("split", "all");
const cells = flag("cells", "text:transcript,full:transcript,map-only:transcript,actions-only:transcript,full:state,text:state").split(",").map((c) => c.split(":") as [ArmName, History]);
const guards = process.argv.includes("--guards");
const rangeEdits = process.argv.includes("--range-edits");
const reportOnly = process.argv.includes("--report-only");
// A report covers the tasks that were run, so tasks added later cannot change an old report.
const ran = reportOnly && existsSync(runsFile) ? [...new Set(readFileSync(runsFile, "utf8").trim().split("\n").map((l) => (JSON.parse(l) as { taskId: string }).taskId))] : undefined;
const ids = flag("tasks", (ran ?? readdirSync(join(root, "tasks"))).sort().join(",")).split(",").filter((id) => split === "all" || loadTask(join(root, "tasks", id)).split === split);
const replies = flag("replies", "text") as "text" | "constrained";
const budget = { steps: 10, inputTokens: 80_000, wallMs: 240_000 };

type Saved = Row & { arm: ArmName; history: History; repeat: number; model: string; finished: boolean; steps: number; rejected: number; rolledBack: number; inputTokens: number; newInputTokens: number; outputTokens: number; testsRan: number };
const load = (): Saved[] => (existsSync(runsFile) ? readFileSync(runsFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Saved) : []);

if (!reportOnly) {
  mkdirSync(join(outDir, "logs"), { recursive: true });
  const model = ollama(modelName);
  const done = new Set(load().map((r) => `${r.taskId}|${r.arm}|${r.history}|${r.repeat}|${r.model}`));
  // Repeat is the outer loop and cell order rotates, so no arm always runs first or on a colder cache.
  for (let repeat = 0; repeat < repeats; repeat++) for (const [t, id] of ids.entries()) for (let k = 0; k < cells.length; k++) {
    const [arm, history] = cells[(k + t + repeat) % cells.length]!;
    if (done.has(`${id}|${arm}|${history}|${repeat}|${model.name}`)) continue;
    const task = loadTask(join(root, "tasks", id));
    const ws = workspaceCopy(task);
    // The agent's `run test` uses an offline sandbox that never contains the hidden tests.
    const runTests = async () => { const box = await Sandbox.start(IMAGE); try { await box.copyIn(ws); const r = await box.exec(task.allowlist.test!, 60_000); return { ok: r.exitCode === 0, output: (r.stdout + r.stderr).slice(-1500) }; } finally { await box.destroy(); } };
    const result = await runLoop({ arm: ARMS[arm], model, root: ws, instruction: task.text, budget, history, replies, guards, rangeEdits, seed: 1000 * repeat + t, runTests });
    const graded = await grade(task, ws);
    const price = PRICE_SHEETS["deepseek-v4.1-flash@2026-11-27"].offPeak;
    // The local model is free. This prices the same tokens at a hosted sheet, with an ideal prefix cache, for comparison only.
    const costUsd = (result.newInputTokens * price.uncachedInput + (result.inputTokens - result.newInputTokens) * price.cachedInput + result.outputTokens * price.output) / 1e6;
    const { log, ...numbers } = result;
    const row: Saved = { taskId: id, arm, history, repeat, model: model.name, solved: graded.passed, testsRan: graded.testsRan, costUsd, ...numbers };
    appendFileSync(runsFile, JSON.stringify(row) + "\n");
    writeFileSync(join(outDir, "logs", `${id}.${arm}.${history}.${repeat}.json`), JSON.stringify({ log, grade: graded }, null, 1));
    rmSync(ws, { recursive: true, force: true });
    console.log(`${id} ${arm}/${history} #${repeat}: ${graded.passed ? "SOLVED" : "failed"} steps=${result.steps} rejected=${result.rejected} rolledBack=${result.rolledBack} ${(result.wallMs / 1000).toFixed(0)}s`);
  }
}

const runs = load();
const cell = (arm: ArmName, history: History) => runs.filter((r) => r.arm === arm && r.history === history);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const table = cells.map(([arm, history]) => {
  const rs = cell(arm, history);
  return { arm, history, runs: rs.length, solved: rs.filter((r) => r.solved).length, hypotheticalCostPerSolvedUsd: rs.some((r) => r.solved) ? +costPerSolved(rs).toFixed(6) : null, meanSteps: +mean(rs.map((r) => r.steps)).toFixed(2), meanRejected: +mean(rs.map((r) => r.rejected)).toFixed(2), meanInputTokens: Math.round(mean(rs.map((r) => r.inputTokens))), meanNewInputTokens: Math.round(mean(rs.map((r) => r.newInputTokens))), meanOutputTokens: Math.round(mean(rs.map((r) => r.outputTokens))), meanWallSeconds: +(mean(rs.map((r) => r.wallMs)) / 1000).toFixed(1) };
});
const paired = (a: Saved[], b: Saved[]) => a.length > 0 && a.length === b.length;
const text = cell("text", "transcript"), full = cell("full", "transcript");
const c = paired(text, full) ? compare(text, full) : null;
const e1 = (arm: ArmName) => { const a = cell(arm, "transcript"), b = cell(arm, "state"); return paired(a, b) ? { successTranscript: successRate(a), successState: successRate(b), stepsTranscript: mean(a.map((r) => r.steps)), stepsState: mean(b.map((r) => r.steps)), verdict: gateE1({ success: successRate(a), meanSteps: mean(a.map((r) => r.steps)) }, { success: successRate(b), meanSteps: mean(b.map((r) => r.steps)) }) } : null; };
const bySplit = Object.fromEntries((["dev", "heldout"] as const).map((part) => {
  const inPart = new Set(ids.filter((id) => loadTask(join(root, "tasks", id)).split === part));
  const pick = (arm: ArmName, history: History) => cell(arm, history).filter((r) => inPart.has(r.taskId));
  const t = pick("text", "transcript"), f = pick("full", "transcript");
  const compared = paired(t, f) ? compare(t, f) : null;
  return [part, { tasks: inPart.size, solved: Object.fromEntries(cells.map(([arm, history]) => [`${arm}/${history}`, `${pick(arm, history).filter((r) => r.solved).length}/${pick(arm, history).length}`])), gateC: compared ? { ...compared, verdict: gateC(compared) } : null }];
}));
const report = { model: modelName, replies, tasks: ids.length, bySplit, note: "pilot: tasks written by the same author as the harness; cost is a hypothetical hosted price on local tokens", table, gateC: c ? { ...c, verdict: gateC(c) } : null, solvedByTask: Object.fromEntries(ids.map((id) => [id, Object.fromEntries(cells.map(([a, h]) => [`${a}/${h}`, cell(a, h).filter((r) => r.taskId === id && r.solved).length]))])), e1: { full: e1("full"), text: e1("text") } };
mkdirSync(outDir, { recursive: true });
// An existing report is evidence: regeneration is compared with it, not written over it.
const reportFile = join(outDir, "report.json");
const output = JSON.stringify(report, null, 1) + "\n";
if (!existsSync(reportFile)) writeFileSync(reportFile, output);
else {
  const recorded = JSON.parse(readFileSync(reportFile, "utf8")) as Record<string, unknown>;
  const differing = Object.keys(recorded).filter((k) => JSON.stringify(recorded[k]) !== JSON.stringify((report as Record<string, unknown>)[k]));
  console.error(differing.length ? `DIFFERS from the recorded report in: ${differing.join(", ")}` : "matches every field of the recorded report");
  if (differing.length) process.exitCode = 1;
}
console.log(JSON.stringify(report, null, 1));
