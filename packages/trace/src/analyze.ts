/**
 * Gate A aggregates. Every non-"measured" row is a heuristic.
 * A removed token is credited with its cache-miss cost once plus a cached read on every later step
 * of the same context segment. Each token belongs to at most one category (priority order below).
 */
import { GATES, RATES } from "@repo/config";
import type { TraceReport } from "@repo/schema";
import type { Session, Step, ToolCall } from "./parse.ts";

export type Rate = (typeof RATES)[keyof typeof RATES];
export const LARGE_READ_TOKENS = 2000;
const CONTEXT_RESET_RATIO = 0.7;
type Cat = "failedEditRetry" | "unchangedReread" | "lowUseLargeRead" | "search" | "repeatedFailedFix";

export const contextSize = (s: Step) => s.uncached + s.cacheWrite + s.cacheRead;
export const stepCost = (s: Step, r: Rate) => (s.uncached * r.uncached + s.cacheWrite * r.write + s.cacheRead * r.cached + s.output * r.output) / 1e6;

/** For step i: how many later steps still carry what was appended after it. A sharp context drop ends a segment. */
export function laterSteps(steps: Step[]): number[] {
  const out = new Array<number>(steps.length).fill(0);
  for (let i = steps.length - 2; i >= 0; i--) {
    const reset = contextSize(steps[i + 1]!) < contextSize(steps[i]!) * CONTEXT_RESET_RATIO;
    out[i] = reset ? 0 : out[i + 1]! + 1;
  }
  return out;
}

export type Finding = { cat: Cat | "changedReread"; step: number; tokens: number; outputTokens: number; call: ToolCall };

export function findWaste(session: Session): Finding[] {
  const { steps } = session;
  const seen = new Map<string, Set<string>>();
  const editedLater = steps.map(() => new Set<string>());
  const later = new Set<string>();
  for (let i = steps.length - 1; i >= 0; i--) {
    editedLater[i] = new Set(later);
    for (const c of steps[i]!.calls) if ((c.kind === "edit" || c.kind === "write") && c.target) later.add(c.target);
  }
  const failedCommands = new Map<string, number>();
  const findings: Finding[] = [];
  let reset = laterSteps(steps);
  for (const [i, step] of steps.entries()) {
    // After a context reset the model no longer has earlier reads, so rereading them is not waste.
    if (i > 0 && reset[i - 1] === 0) seen.clear();
    for (const call of step.calls) {
      const add = (cat: Finding["cat"], tokens: number, outputTokens = 0) => tokens + outputTokens > 0 && findings.push({ cat, step: i, tokens, outputTokens, call });
      if ((call.kind === "edit" || call.kind === "write") && call.isError) {
        add("failedEditRetry", call.resultTokens + call.argTokens, call.argTokens);
      } else if (call.kind === "read" && call.lines && call.target) {
        const known = seen.get(call.target);
        let repeated = 0;
        if (known) for (const l of call.lines) if (known.has(l.hash)) repeated += l.tokens;
        const fresh = call.resultTokens - repeated;
        add("unchangedReread", repeated);
        if (known) add("changedReread", fresh);
        if (!known && fresh > LARGE_READ_TOKENS && !editedLater[i]!.has(call.target)) add("lowUseLargeRead", fresh);
        const set = known ?? new Set<string>();
        for (const l of call.lines) set.add(l.hash);
        seen.set(call.target, set);
      } else if (call.kind === "search") {
        add("search", call.resultTokens);
      } else if ((call.kind === "test" || call.kind === "shell") && call.isError && call.target) {
        const n = (failedCommands.get(call.target) ?? 0) + 1;
        failedCommands.set(call.target, n);
        if (n > 1) add("repeatedFailedFix", call.resultTokens + call.argTokens);
      }
    }
  }
  return findings;
}

const CAPTURE = GATES.A.captureFractions;
const FRACTION: Record<Cat, number> = {
  failedEditRetry: CAPTURE.failedEditRetry,
  unchangedReread: CAPTURE.unchangedReread,
  lowUseLargeRead: CAPTURE.lowUseLargeRead,
  search: CAPTURE.search,
  repeatedFailedFix: CAPTURE.repeatedFailedFix,
};

export function analyze(sessions: Session[], rate: Rate) {
  const cost: Record<string, number> = {};
  let total = 0, cachedCost = 0, uncachedCost = 0, outputCost = 0, steps = 0, toolMs = 0, testMs = 0, choiceCost = 0;
  for (const session of sessions) {
    const later = laterSteps(session.steps);
    steps += session.steps.length;
    for (const s of session.steps) {
      total += stepCost(s, rate);
      cachedCost += (s.cacheRead * rate.cached) / 1e6;
      uncachedCost += (s.uncached * rate.uncached + s.cacheWrite * rate.write) / 1e6;
      outputCost += (s.output * rate.output) / 1e6;
      for (const c of s.calls) {
        toolMs += c.durationMs ?? 0;
        if (c.kind === "test") testMs += c.durationMs ?? 0;
      }
      if (s.calls.length > 0 && s.output < 300 && s.calls.every((c) => c.kind === "read" || c.kind === "search")) choiceCost += stepCost(s, rate);
    }
    for (const f of findWaste(session)) {
      const c = (f.tokens * (rate.write + rate.cached * later[f.step]!) + f.outputTokens * rate.output) / 1e6;
      cost[f.cat] = (cost[f.cat] ?? 0) + c;
    }
  }
  // Upper limit that needs no heuristic: every tool result and its replay costs nothing.
  let allToolResults = 0;
  for (const session of sessions) {
    const later = laterSteps(session.steps);
    session.steps.forEach((s, i) => { for (const c of s.calls) allToolResults += (c.resultTokens * (rate.write + rate.cached * later[i]!)) / 1e6; });
  }
  const share = (x: number) => (total > 0 ? Math.min(1, x / total) : 0);
  const row = (category: TraceReport["rows"][number]["category"], measurability: TraceReport["rows"][number]["measurability"], costShare: number | null, ceiling: number | null, realistic: number | null) =>
    ({ category, measurability, costShare, timeShare: null, ceilingSaving: ceiling, realisticSaving: realistic, handCheckPrecision: null });
  const wasteRow = (cat: Cat) => row(cat, "heuristic", share(cost[cat] ?? 0), share(cost[cat] ?? 0), share(cost[cat] ?? 0) * FRACTION[cat]);
  const rows: TraceReport["rows"] = [
    row("cachedInput", "measured", share(cachedCost), null, null),
    row("uncachedInput", "measured", share(uncachedCost), null, null),
    row("output", "measured", share(outputCost), null, null),
    wasteRow("unchangedReread"),
    row("changedReread", "heuristic", share(cost.changedReread ?? 0), null, null),
    wasteRow("lowUseLargeRead"),
    wasteRow("search"),
    wasteRow("failedEditRetry"),
    wasteRow("repeatedFailedFix"),
    row("toolAndTestTime", "unmeasurable", null, null, 0),
    row("choiceStep", "heuristic", share(choiceCost), share(choiceCost), 0),
  ];
  const realisticAll = rows.reduce((s, r) => s + (r.realisticSaving ?? 0), 0);
  // Unverified heuristics cannot support a pass. They can still prove a fail: if even all of them together stay under the bar.
  const verdict: "fail" | "inconclusive" = realisticAll < GATES.A.minRemovableShareCostOrTime ? "fail" : "inconclusive";
  return { rows, steps, totalCostUsd: total, allToolResultsCeilingShare: share(allToolResults), realisticShareAllHeuristics: realisticAll, verdict, toolHours: toolMs / 3.6e6, testHours: testMs / 3.6e6 };
}
