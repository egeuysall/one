# Baselines for the 30M marks (measured 2026-12-01 before the 30M run finished)

The 10M `mini`, default search (4 passes of 12 ways), no description, one run each:

| Test | `mini` | Needed for the 30M to be `small` |
|---|---|---|
| fresh tasks, agent right, of 24 | **0** (`experiments/2026-12-01-free-ways/fresh-C-mini.jsonl`) | at least **3** |
| yard tasks, agent right, of 40 | **19** (model alone 6; `experiments/2026-11-29-more-data/yard-mini-default.jsonl`) | at least **22** |

On the yard tasks the mini does well with the whole agent because the older models and plain-code rules in the search
carry it (6 of 40 alone). The marks are the ones in `prereg.md`: mini plus 3 on both.
