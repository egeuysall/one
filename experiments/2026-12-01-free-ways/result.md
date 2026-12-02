# Free ways to reach 17 of 24: result (2026-12-01)

**Verdict: the new model is not adopted. It scored 16 of 24 on the fresh tasks, one short of 17.** `acts` keeps the
100M stage 1 8-bit model. The longer default search stays (the rule for keeping it was met).

## Marks (preregistered in `prereg.md`, one run each, no reruns)
| Row | Weights | Search | Correct of 24 | Wrong returned | Nothing | Time in all |
|---|---|---|---|---|---|---|
| A | new (stage 3, 8-bit) | default (4 x 12 ways) | **16** (mark 17: missed) | 0 | 8 | 407 s |
| B | current (stage 1, 8-bit) | default (4 x 12 ways) | 13 | 1 | 10 | 658 s |

- Adopt the new model: needed 17 on row A and 26 of 40 on the yardstick. Row A missed, so the yardstick was not
  rerun under the new search (it scored 32 of 40 under the old search, before this change).
- Keep the new search: needed 3 or fewer wrong answers for the model in use. Stage 1 returned 1. Kept.
- Row B is for comparison only. Its wrong answer: `startsWithCapital`.

## What each free option did
| Option | Effect |
|---|---|
| Show the agent a description | 14 against 15 on the 24 chat tasks. No help. Dropped. |
| Four times the attempts (new default) | Chat tasks (development data): new model 15 to 20, old 13 to 16. Fresh tasks: 16 (new), 13 (old). |
| New model against current model, same search | Fresh 16 against 13; chat 20 against 16; yardstick 32 against 26 (old search). |

The 20 on the chat tasks was seen while choosing the search, so only the fresh numbers count.

## What it costs
Solved tasks take the same time (median 4 s new, 8 s old). A task it cannot do now takes about 36 s (new) or 48 s (old)
because it uses all 960 samples before giving up. Before this change that was about 10 s.

## Not solved
Tasks neither model solved in 960 samples: `countLetters`, `rangeOf`, `sumOfEvens`, `countFields`, `fahrenheitOf`,
`keepLongWords`, `ageGroup`, `adultNames`. These are all 8 of the new model's misses. The old model also missed
`hasDuplicates` and `percentOf`.

## Limits
Same author and style as the chat tasks. One or two tasks mean little: 16 against 17 is within that. The new model is
ahead of the current one on every set, but the preregistered mark was 17 and the rule was written before the run.
Changing the mark or the tasks now would not be a result.

## Files
`prereg.md`, `chat-dev-stage3-with.jsonl`, `chat-dev-stage3-x4.jsonl`, `chat-dev-stage1-x4.jsonl` (development),
`fresh-A-stage3.jsonl`, `fresh-B-stage1.jsonl`. Code: `training/arms-eval.ts`, `training/fresh-tasks.ts` (+ test),
`ATTEMPTS` in `training/agent.ts`.
