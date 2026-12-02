# The 30M model: result (2026-12-01)

**Verdict: both marks met. The 30M model is now `small`.** (`prereg.md`, `baseline.md`)

## Run
33.2M weights, from scratch, 7,629 steps (1.0B tokens: new code 41%, first-batch code 58.4%, standalone functions
0.6%), one RTX 4090 at about 355,000 tokens a second, learning rate 1e-3, one run. It ended with code 0 at 23:53:37
UTC and the machine stopped itself. About 0.8 hours of GPU time, about $0.70, plus a few minutes of setup and
download. Last training loss 1.31, general validation loss 1.4202. Weights: 133 MB, 34 MB as 8-bit.
Files: `.work/ckpt/30m/weights.bin` (sha256 1c5d7efa634d9034, matched the machine's copy) and `weights-q8.bin`.

## Marks (8-bit, default search, no description, one run each)
| Test | `mini` (10M) | 30M | Needed | |
|---|---|---|---|---|
| fresh tasks, agent right, of 24 | 0 | **11** (0 wrong) | at least 3 | met |
| yard tasks, agent right, of 40 | 19 | **29** (3 wrong; model alone 16) | at least 22 | met |

## Held-out code (249 functions, same method as the earlier checks)
| | body loss per token | parse, of 80 | 80 prompts took |
|---|---|---|---|
| `pro` (100M, 2B tokens) | 1.3462 | 48 | 11.3 s |
| **30M** | 1.4157 | 34 | 5.3 s |
For comparison the first 100M model scored 1.4132. The 30M is about as good as that on loss, and about twice as fast
as `pro`. The two timings were taken together with other jobs running on the same machine, so the ratio is rough.

## What this does not show
It is clearly better than `mini`, but `pro` is still ahead on parsing and on the earlier fresh-task score (16 of 24).
The tasks have scored several models, and 1 or 2 tasks of difference mean little. Nothing in the training used them.
