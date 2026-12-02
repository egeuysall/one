# Faster search and the new model in `acts` (2026-12-01)

The owner chose the new model (stage 3, 8-bit) although it missed the preregistered 17 (it scored 16, against 13 for
stage 1; see `result.md`), and asked for a faster `acts`. These are timings and a real-chat check, not marks.

## What changed
- `training/weights.ts`: the writer is stage 3 8-bit when present, else stage 1, else the 10M writer.
- `training/agent.ts`: the search asks the model for **4 batches at once** (`AT_ONCE`). One run of the model leaves
  most cores idle: 4 batches in parallel took 2.3 s against 1.7 s for one (about 2.6 times the work per second; 6
  batches were only a little better, 8 worse). Seeds are per round and rounds are read in order, so which function
  is returned does not depend on this.
- `training/swift/Fast.swift`, `training/complete.ts`: a row stops when its function's braces balance
  (`stopAtClose`), and each row has its own random numbers so stopping one row cannot change another. Checked on 2,880
  samples: 2,879 gave the same function with and without stopping; the one difference was a string containing a brace.
  It saves only about 5 percent of generated text, because the model usually ends the function itself.
  Sampling is not bit-identical to before (the random numbers are drawn per row now), so earlier recorded runs cannot
  be reproduced exactly.

## Timings (24 chat tasks, development data, new model, default search, one run each)
| | Before | After |
|---|---|---|
| All 24 tasks | 237 s | 160 s |
| A task it cannot do (960 samples) | 35 to 45 s | 20 to 26 s |
| Solved tasks | 1 to 12 s | 1 to 4 s (one 17 s) |
| Correct / wrong returned | 20 / 1 | 20 / 0 |

## Real chat (copy of the test project, typed as the owner would, 9 requests)
New model: 5 of 9 written correctly (`fullName`, `addAll`, `upperNames`, `sumPrices`, `greeting`); not written:
`initials`, `longestWord`, `isPalindrome`, `countAdults`. Stage 1 wrote 3 of the same 9 earlier today. A request that
fails now takes 21 to 25 s before it says so; one that works takes 3 to 9 s. Nothing was applied to the real project.

## Not done
Running the 8-bit weights without turning them back into 32-bit numbers (memory traffic is the likely limit per
batch) would need a new Swift kernel. Not tried.
