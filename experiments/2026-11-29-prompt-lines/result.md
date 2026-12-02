# Prompt lines: result (2026-11-29)

One run per task, as preregistered. Raw records: `runs.jsonl`. Total 1,473 s.

| Kind | Tasks | Correct on hidden lines |
|---|---|---|
| new function | 10 | **0** |
| one bug, one file | 5 | 4 |
| bug in a helper the prompt does not name | 5 | 3 |
| all | 20 | **7** |

| Mark | Needed | Got | Verdict |
|---|---|---|---|
| Correct tasks | 8 of 20 | 7 | **MISSED** |
| Returned answers that are correct | at least half | 7 of 7 | met |

**The run as a whole missed its marks.**

Read by hand: 6 of the 7 are right. `lastItem` passed but is wrong: its loop skips falsy values, so
`lastItem([5, 0])` gives 5.

Failed tasks changed nothing: `smaller` (133 s), `passing` (204 s), `initials` (170 s), and all new functions
(66 to 91 s each).

## Why every new function failed (looked at after the run)
The agent named a new function's first input `a`. For `square(a: number)`, the shown proposals kept using a `b` that
does not exist. In a diagnostic on three of these tasks, renaming the input to `n` gave a passing `return n * n;`
for `square` in the first batch; `negate` still found nothing in 40 attempts; `upper` got closer (2 of 3 lines) but
found nothing in 40. So the name was a real defect, but not shown to be the only reason.

Fix, made after the run: a single input is now named from its type (`n`, `text`, `flag`, `values`, `items`,
`value`); several inputs stay `a`, `b`, `c`. **This was chosen by looking at these tasks, so rerunning them cannot
count.** Measuring it needs new tasks and a new preregistration. Not done.

## Limits
Same author for code and tasks. Planted bugs are mostly one-token changes, which the repair model was trained on; no
no-model baseline was run, so this does not show the model beats simple mutation rules. One run per task.
