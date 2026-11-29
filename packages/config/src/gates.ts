/**
 * Gate thresholds, frozen at plan approval on 2026-11-27 (plan section 9).
 * Never change a value after results for that gate exist. gates.test.ts pins a hash.
 * Kill rules use point estimates. "pass" also needs the stated interval; otherwise "inconclusive".
 */
export const GATES = {
  A: {
    minRemovableShareCostOrTime: 0.25,
    captureFractions: { unchangedReread: 0.8, lowUseLargeRead: 0.5, search: 0.3, failedEditRetry: 0.7, repeatedFailedFix: 0, choiceStep: 0, toolAndTestTime: 0 },
    heuristicSampleSize: 50,
    minHeuristicPrecision: 0.8,
  },
  B: { changes: 20, minReproduced: 18, maxSilentPointerErrors: 0, minOutputTokenSavingVsSearchReplace: 0.3, minModifiedLineShare: 0.5 },
  C: { minCostPerSolvedSaving: 0.25, costRatioCiLevel: 0.9, maxSuccessDropPoints: 5, successOneSidedCiLevel: 0.95, maxMedianWallTimeRatio: 1.0 },
  E0: {
    minUncachedReductionVsBetterBaseline: 5,
    /** Plan question 6: owner chose to add it on 2026-11-27, before any E0 result was computed. */
    extraMinReductionVsIdealCacheAppendOnly: 2,
  },
  E1: { maxSuccessDropPoints: 10, maxStepIncrease: 0.25 },
  E2: { mValues: [1, 4, 16], maxRecallAt5GapVsJointPoints: 5, heuristicMarginCiLevel: 0.95, minDecisions: 750, minHeldOutRepos: 10 },
  E3: { maxFlopFraction: 0.2, maxWallTimeFraction: 0.2, maxAccuracyGapVsFullTextPoints: 5, mustBeatEqualComputeText: true, minHeldOutSteps: 1000 },
  D: { sizesParams: [10e6, 30e6, 100e6], minSeeds: 3, metric: "exact execution-verified step success per FLOP", leadMustHoldOrGrow: true },
} as const;
