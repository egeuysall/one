import { z } from "zod";

/** Aggregate-only trace report. Every string is an enum so log content cannot leak into it. */
export const TraceCategory = z.enum(["cachedInput", "uncachedInput", "output", "unchangedReread", "changedReread", "lowUseLargeRead", "search", "failedEditRetry", "repeatedFailedFix", "toolAndTestTime", "choiceStep"]);
const Share = z.number().min(0).max(1).nullable();
export const TraceReport = z.strictObject({
  source: z.enum(["claude-code", "codex", "harness"]),
  sessions: z.int().nonnegative(),
  steps: z.int().nonnegative(),
  rows: z.array(z.strictObject({
    category: TraceCategory,
    measurability: z.enum(["measured", "heuristic", "unmeasurable"]),
    costShare: Share,
    timeShare: Share,
    ceilingSaving: Share,
    realisticSaving: Share,
    handCheckPrecision: Share,
  })),
});
export type TraceReport = z.infer<typeof TraceReport>;
