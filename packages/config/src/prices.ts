/** USD per million tokens. Re-check before any eval run; never edit in place, add a new dated sheet. */
export const PRICE_SHEETS = {
  "deepseek-v4.1-flash@2026-11-27": {
    source: "https://api-docs.deepseek.com/quick_start/pricing",
    offPeak: { cachedInput: 0.003, uncachedInput: 0.15, output: 0.6 },
    peak: { cachedInput: 0.006, uncachedInput: 0.3, output: 1.2 },
  },
} as const;

/** USD per million tokens, per request. `write` is what a cache miss costs. */
export const RATES = {
  deepseek: { sheet: "deepseek-v4.1-flash off-peak 2026-11-27", cached: 0.003, uncached: 0.15, write: 0.15, output: 0.6 },
  frontier: { sheet: "claude-sonnet-5.5 list 2026-11-27 (https://platform.claude.com/docs/en/about-claude/pricing)", cached: 0.1, uncached: 2, write: 2.5, output: 10 },
} as const;
