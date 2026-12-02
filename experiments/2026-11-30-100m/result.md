# 100M training: result of 2026-11-30

Run on one rented RTX 4090 (RunPod, $0.90/hour). Not preregistered: no pass mark was set before this run.

## Training
| Stage | Steps | Final training loss | Validation loss (the trainer's own set) |
|---|---|---|---|
| 1: general code, 1.00B tokens | 7,629 | 1.03 | 1.5659 (general, held out) |
| 2: documented code, 0.14B tokens, from stage 1 | 1,068 | 0.92 | 1.7409 (documented, held out) |

The two validation numbers use different data and cannot be compared. About 148,700 tokens a second. It ended at
06:17:53 UTC and the machine stopped itself. Balance went from $15.00 to $12.87, which includes the 5 minute speed
test, the stop test on a small CPU machine, storage and the first minutes of the download restart.

## First check on the Mac (`first-check.ts`, seed 7)
249 documented, exported functions from the three held-out repos. Loss is per token of the function body.

| Model | Held-out body loss | Greedy bodies that close into code that parses (80, at most 120 tokens) |
|---|---|---|
| Old 10M base | 2.30 | not measured |
| Old 10M writer (tuned for another prompt style, so not a fair comparison) | 3.21 | not measured |
| **100M stage 1** | **1.41** | 44 |
| 100M stage 2 | 1.50 | 33 |

- **Stage 2 made it worse** on both measures, on documented code, which it was meant to improve. Use stage 1. The cause is
  not known. A guess, untested: documented examples were repeated 3.1 times and the model fitted them too closely.
- 0 of 80 greedy bodies were identical to the original. **Parsing is not correctness.** Behaviour was not tested in this first check (see below). In
  five samples read by hand, most stage 1 bodies did something different from the original.
- Speed on the Mac CPU: 80 prompts, 7,485 tokens, 8.2 s including loading, run together.

## Behavior test (added 2026-12-01)
The 40 tasks of `training/yard-tasks.ts`, one run each, scores in `../2026-11-29-more-data/yard-*.jsonl`. The older
mark (writer alone at least 12, agent at least 10) was set for another experiment on the same tasks; both 100M files are
above it. In the agent, only the writer weights changed; the older and repair models are still 10M.

| Writer | Writer alone | Agent: right on hidden lines | Agent: returned but wrong |
|---|---|---|---|
| 10M (rerun with today's code, same as its earlier score) | 6 | 10 | 0 |
| 100M stage 1 | 20 | 28 | 1 |
| 100M stage 1, 8-bit | 22 | 26 | 1 |

- A difference of 1 or 2 means nothing, so full and 8-bit are not told apart.
- `overlap.ts`: no task's exact signature is in the training text (21 of 40 names appear). On the 19 tasks whose names
  never appear, the agent went from 4 to 13 (full precision), the writer alone from 2 to 9.
- Limits: tiny functions, tasks written by the same author as the code, one run, sampling is random.

## 8-bit weights
`bun training/quantize.ts in.bin out.bin`: 394 MB to 99 MB. Held-out body loss 1.4132 against 1.4134; 43 against 44 of 80
parse. The loader turns the values back into float32, so generation is **not faster**. Loading takes under 0.2 s for both;
peak memory in a one-token run was 0.90 GB against 1.20 GB.

## In the real `acts` chat (8-bit, copy of the demo folder, 5 example lines each, tried by hand once)
- Written: fullName, addAll, upperNames (read and correct). 3 of 9.
- Nothing returned: initials, sumPrices, longestWord, isPalindrome, countAdults, greeting. No file was changed.
- Fixed: `isAdult` boundary bug (`>` to `>=`).
- About 3 to 35 s a request. upperNames was put in `full-name.ts`, a poor choice of file.

## Files
Weights (not in git): `.work/ckpt/100m/stage1/weights.bin` and `stage2/weights.bin` (394 MB each; checksums matched the
machine). The training checkpoints (optimizer state, 1.2 GB each) are only on the stopped machine's disk.
