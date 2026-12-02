# Does 1 billion more tokens, mostly new code, make the 100M model better? Preregistration (2026-12-01)

Written before the run. The owner approved it and asked for 17 of 24 or better.

## Data
367 more repos: 175 with over 2,000 stars, 192 with 1,000 to 2,000 (a lower popularity bar than the first batch; every
other rule is the same: started before 2023, pushed since June 2026, permissive license, tests and strict checking found
in the files). 291 passed the file checks, 76 did not. 177.7M new tokens after copies of the first batch were dropped;
171.4M after also leaving out files that are mostly data and files with key-like strings.

| Stream | Different tokens | Share of the 1B | Passes in all |
|---|---|---|---|
| new code | 171.4M | 83.4% | 4.87 |
| first-batch code (already 4.1 passes) | 237.7M | 16.0% | 4.77 |
| standalone documented functions, both batches | 2.16M | 0.6% | 2.8 |

No stream goes over 5. The test tasks' function names are left out of the standalone stream. The three held-out repos,
hono and kaibo are not in any stream.

## Training
Continue from 100M stage 1 (full precision), fresh optimizer, 1.0B tokens, peak learning rate 3e-4, batch 64 x 512 x 4,
one rented RTX 4090. One run. No picking among checkpoints.

## Marks (8-bit file, one run each, same seeds as before) — the same as the last round
| Test | Current model | Needed to adopt |
|---|---|---|
| `chat-tasks.ts`: agent right on hidden lines, of 24 | 13 | at least **17** |
| `yard-tasks.ts`: agent right on hidden lines, of 40 | 26 | at least **26** |

Both are needed. If either is missed, `acts` keeps the current model. Marks do not move, the tasks do not change, and
no second run is made to get a better number. Wrong answers returned and the held-out body loss are reported.

## Limits known now
The 24 tasks have now scored two models, so they are no longer untouched by decisions, though nothing was trained on
them. Same author for tasks and code. 1 or 2 tasks of difference mean nothing. Nothing says in advance that more
pretraining reaches 17.
