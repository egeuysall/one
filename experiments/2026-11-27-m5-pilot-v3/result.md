# Pilot v3 result: full is ahead of a fairer baseline. Not shown: Gate C is inconclusive

144 of 144 runs, `gemma4:latest`, 12 new tasks, guards on. Method and two sleep interruptions (no code change): `prereg.md`.
Regenerate: `bun run eval -- --report-only --model gemma4:latest --replies constrained --guards --cells text:transcript,full:transcript,map-only:transcript,actions-only:transcript --out experiments/2026-11-27-m5-pilot-v3`
(checked: every field matches).

| arm | solved of 36 | mean steps | mean output tokens | mean seconds |
|---|---|---|---|---|
| text | 10 | 9.14 | 1,240 | 26.7 |
| full | 15 | 7.53 | 523 | 12.4 |
| map-only | 11 | 8.50 | 1,514 | 33.5 |
| actions-only | 15 | 7.47 | 680 | 15.4 |

## Gate C (frozen rule, full against text): inconclusive
| measure | value | needed to pass | met |
|---|---|---|---|
| cost per solved, full / text | 0.34, 90% interval 0.12 to 0.79 | at most 0.75, interval below 1 | yes |
| success difference | +13.9 points | not below -5 | yes |
| its one-sided 95% lower bound | **-5.6 points** | -5 or better | **no** |
| median wall time ratio | 0.49 | at most 1.0 | yes |

It misses one condition by 0.6 points. The threshold stays. As preregistered, the answer is **ahead, not shown**.
Cost is a hypothetical hosted price on local tokens.

## Solved per task (of 3)
| task | text | full | map-only | actions-only |
|---|---|---|---|---|
| cart-quantity | 3 | 3 | 2 | 0 |
| clamp-volume | 0 | 3 | 0 | 3 |
| config-timeout | 0 | 0 | 0 | 0 |
| event-unsubscribe | 0 | 3 | 0 | 0 |
| extract-money | 2 | 1 | 2 | 0 |
| lru-limit | 0 | 0 | 1 | 3 |
| rename-function | 0 | 0 | 0 | 3 |
| status-done | 0 | 0 | 0 | 0 |
| tsx-avatar-size | 3 | 2 | 3 | 0 |
| tsx-empty-list | 0 | 0 | 2 | 3 |
| validate-signup | 1 | 0 | 0 | 0 |
| word-count | 1 | 3 | 1 | 3 |

Full's lead over text comes from three tasks (clamp-volume, event-unsubscribe, word-count; +8). Text leads on three
others (+3). Results are mostly all or nothing per task, so 36 runs carry far less than 36 independent results.

## What the guards did
| arm | unshown edits blocked | identical replies blocked | steps |
|---|---|---|---|
| text | 13 | 110 | 329 |
| full | 26 | 41 | 271 |
| map-only | 48 | 56 | 306 |
| actions-only | 49 | 31 | 269 |

- In text, `noMatch` fell from 249 error lines in v2 to 15. Different tasks, so this is not a controlled comparison.
- The text arm still repeated itself in 110 of 329 steps. The rule stops the repeat from running but gemma4 often cannot
  produce anything else. **The baseline is better, and still weak.** A third of its steps are wasted.

## Post hoc reading (a hint, not a result)
Both arms with actions solved 15; both with text edits solved 10 or 11, with or without the map. In these small
repositories the difference follows the edit format more than the map. The two action arms also disagree strongly by
task (for example rename: actions-only 3, full 0), so the causes are not settled.

## Limits
"Shown" is tracked per file: opening one node or reading a line range counts for the whole file.
Same author for harness and tasks, written after seeing v2 fail. Tiny repositories. One small local model.

## Smallest next step (not run)
A model that does not loop. That needs either a larger local model (download approval) or a hosted one (approval to send
the task code out, and a spend cap). More gemma4 runs on more tiny tasks would not answer whether the lead holds for a
capable model.
