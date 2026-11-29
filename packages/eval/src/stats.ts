/** Paired, task-level bootstrap and the three-outcome Gate C rule. */
import { GATES } from "@repo/config";

export type Row = { taskId: string; solved: boolean; costUsd: number; wallMs: number };
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const quantile = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * s.length)))]!; };
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2; };
/** All spend, failures included, divided by solved runs. Infinite when nothing was solved. */
export const costPerSolved = (rows: Row[]) => rows.reduce((s, r) => s + r.costUsd, 0) / rows.filter((r) => r.solved).length;
export const successRate = (rows: Row[]) => rows.filter((r) => r.solved).length / rows.length;

export function compare(baseline: Row[], candidate: Row[], resamples = 4000, seed = 1) {
  const ids = [...new Set(baseline.map((r) => r.taskId))].sort();
  if (ids.join() !== [...new Set(candidate.map((r) => r.taskId))].sort().join()) throw new Error("arms must cover the same tasks");
  const by = (rows: Row[]) => new Map(ids.map((id) => [id, rows.filter((r) => r.taskId === id)]));
  const a = by(baseline), b = by(candidate);
  const random = rng(seed);
  const ratios: number[] = [], diffs: number[] = [];
  for (let i = 0; i < resamples; i++) {
    const pick = ids.map(() => ids[Math.floor(random() * ids.length)]!);
    const x = pick.flatMap((id) => a.get(id)!), y = pick.flatMap((id) => b.get(id)!);
    const ratio = costPerSolved(y) / costPerSolved(x);
    ratios.push(Number.isNaN(ratio) ? Infinity : ratio);
    diffs.push((successRate(y) - successRate(x)) * 100);
  }
  const tail = (1 - GATES.C.costRatioCiLevel) / 2;
  const defined = baseline.some((r) => r.solved) && candidate.some((r) => r.solved);
  return {
    tasks: ids.length,
    // Undefined (NaN, saved as null) when either arm solved nothing: there is no cost per solved to compare.
    costRatio: defined ? costPerSolved(candidate) / costPerSolved(baseline) : NaN,
    costRatioCi: defined ? ([quantile(ratios, tail), quantile(ratios, 1 - tail)] as const) : ([NaN, NaN] as const),
    successDiffPoints: (successRate(candidate) - successRate(baseline)) * 100,
    successLowerBoundPoints: quantile(diffs, 1 - GATES.C.successOneSidedCiLevel),
    medianWallRatio: median(candidate.map((r) => r.wallMs)) / median(baseline.map((r) => r.wallMs)),
  };
}

export type Verdict = "pass" | "fail" | "inconclusive";
export function gateC(c: ReturnType<typeof compare>): Verdict {
  const g = GATES.C;
  const success = c.successDiffPoints >= -g.maxSuccessDropPoints;
  if (!success || c.medianWallRatio > g.maxMedianWallTimeRatio) return "fail";
  if (!Number.isFinite(c.costRatio)) return "inconclusive";
  if (c.costRatio > 1 - g.minCostPerSolvedSaving) return "fail";
  return c.costRatioCi[1] < 1 && c.successLowerBoundPoints >= -g.maxSuccessDropPoints ? "pass" : "inconclusive";
}

export function gateE1(transcript: { success: number; meanSteps: number }, state: { success: number; meanSteps: number }): "killed" | "not killed" {
  return (transcript.success - state.success) * 100 > GATES.E1.maxSuccessDropPoints || state.meanSteps > transcript.meanSteps * (1 + GATES.E1.maxStepIncrease) ? "killed" : "not killed";
}
