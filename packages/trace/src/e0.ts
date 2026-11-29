/**
 * E0 oracle replay: input tokens that need fresh processing, per policy. No model, no training.
 * The compiled arm is deliberately an UPPER BOUND for the idea: content-addressed across all sessions,
 * never a miss, zero ledger and composer tokens, no dependency fan-out. If even this fails, the kill holds.
 */
import { GATES } from "@repo/config";
import type { Session, Step } from "./parse.ts";
import { contextSize, findWaste, laterSteps } from "./analyze.ts";

export function e0(sessions: Session[]) {
  let real = 0, ideal = 0, duplicate = 0, compiled = 0, appendedTool = 0, userTotal = 0;
  const everSeen = new Set<string>();
  const once = (hash: string, tokens: number) => {
    if (everSeen.has(hash)) return;
    everSeen.add(hash);
    compiled += tokens;
  };
  for (const session of sessions) {
    const later = laterSteps(session.steps);
    let previous: Step | undefined;
    for (const [i, step] of session.steps.entries()) {
      real += step.uncached + step.cacheWrite;
      // Ideal cache: only context growth is new. The model's own previous output is already in the KV cache.
      const newSegment = !previous || later[i - 1] === 0;
      ideal += newSegment ? contextSize(step) : Math.max(0, contextSize(step) - contextSize(previous!) - previous!.output);
      previous = step;
      for (const u of step.userHashes) { userTotal += u.tokens; once(u.hash, u.tokens); }
      for (const [j, call] of step.calls.entries()) {
        appendedTool += call.resultTokens;
        if (call.lines) for (const l of call.lines) once(l.alone, l.tokens);
        else once(`${call.kind}:${call.target ?? `${sessions.indexOf(session)}.${i}.${j}`}:${call.resultTokens}`, call.resultTokens);
      }
    }
    for (const f of findWaste(session)) if (f.cat === "unchangedReread") duplicate += f.tokens;
  }
  // Best text-only live view without breaking the cache: drop duplicate file text at append time.
  const textViewIdeal = Math.max(0, ideal - duplicate);
  const textViewReal = real * (ideal > 0 ? textViewIdeal / ideal : 1);
  const better = Math.min(real, textViewReal);
  // New input the log cannot attribute to a tool result or a user message (system prompt, injected context).
  const unattributed = Math.max(0, ideal - appendedTool - userTotal);
  const bound = (c: number) => {
    const vsBetter = c > 0 ? better / c : 0, vsIdeal = c > 0 ? ideal / c : 0;
    const passes = vsBetter >= GATES.E0.minUncachedReductionVsBetterBaseline && vsIdeal >= GATES.E0.extraMinReductionVsIdealCacheAppendOnly;
    return { compiledTokens: c, reductionVsBetterBaseline: vsBetter, reductionVsIdealCacheAppendOnly: vsIdeal, passes };
  };
  const optimistic = bound(compiled), pessimistic = bound(compiled + unattributed);

  // Post-hoc attribution (experiments/2026-11-27-e0-attribution). `everSeen` already holds tool and user lines.
  let injectedTokens = 0, uniqueByLine = 0, uniqueByBlock = 0;
  const blocks = new Set<string>();
  for (const session of sessions) for (const record of session.injected) {
    injectedTokens += record.tokens;
    if (!blocks.has(record.whole)) { blocks.add(record.whole); uniqueByBlock += record.tokens; }
    for (const line of record.lines) if (!everSeen.has(line.hash)) { everSeen.add(line.hash); uniqueByLine += line.tokens; }
  }
  const explained = Math.min(unattributed, injectedTokens);
  const attributedBounds = (unique: number) => ({ optimistic: bound(compiled + unique), pessimistic: bound(compiled + unique + unattributed - explained) });
  const byLine = attributedBounds(uniqueByLine);
  const attribution = {
    postHoc: true,
    injectedTokensWithRepeats: injectedTokens,
    unexplainedTokens: unattributed - explained,
    uniqueInjectedTokensByLine: uniqueByLine,
    uniqueInjectedTokensByBlock: uniqueByBlock,
    byLine,
    byBlockSensitivity: attributedBounds(uniqueByBlock),
    verdict: !byLine.optimistic.passes ? ("killed" as const) : byLine.pessimistic.passes ? ("not killed" as const) : ("inconclusive" as const),
  };
  return {
    uncachedTokens: { appendOnlyReal: real, appendOnlyIdeal: ideal, textViewReal: Math.round(textViewReal) },
    unattributedNewTokens: unattributed,
    toolResultTokens: appendedTool,
    duplicateFileTokens: duplicate,
    unattributedIsFree: optimistic,
    unattributedMustBeEncoded: pessimistic,
    attribution,
    verdict: !optimistic.passes ? ("killed" as const) : pessimistic.passes ? ("not killed" as const) : ("inconclusive" as const),
  };
}
