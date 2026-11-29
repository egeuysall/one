# M6 result: a model written and trained from scratch (2026-11-28)

Exploratory. Not E2 or E3, not a gate pass. Earlier verdicts do not change. One training seed.

## What was built
Own byte-level BPE (8,192 ids), two models in Swift on Apple MPSGraph with hand-written AdamW, random start.
base: 10,731,264 weights. compiled: 10,755,840. Data: 46,520 training files (41,434,925 tokens) from permissively
declared packages in the local Bun cache; 879 validation files (678,805 tokens) from other packages.
No download, no spend, no model output used as data.

## Base against compiled (same 240,000 windows each; 512 validation windows)
| Run | bits/token (lower is better) | GFLOP per 256-token window | ms per batch of 8 |
|---|---|---|---|
| base, 768 tokens of context | 2.709 | 24.6 | 83 |
| base, no context | 3.481 | 5.9 | 17 |
| base, another example's context | 3.725 | | |
| compiled | 4.085 | 8.3 (2.9 if latents were already cached) | 27 |
| compiled, another example's latents | 4.091 | | |

**The compiled design failed its preregistered check.** Its own latents help by 0.006 bits (95% interval over
batches 0.0044 to 0.0076). It is 0.60 bits worse than base with no context (0.58 to 0.63), which also costs less.
Its low FLOP count therefore buys nothing here. FLOPs are computed, forward only, full recompute (`training/flops.ts`).
The cached figure was not measured.

Limits: base was trained on loss at all positions, about 4x the supervised tokens (favors base). The compiled model's
nodes are fixed 96-token chunks, not compiler nodes, and it has no graph edges, pointer head or ledger. The test does
not say why the latents went unused (design, loss, training budget or size), and does not rule the idea out.

## Does it write code? No, not usefully
- Held-out function headers: **15 of 34** completions parse (only 34 functions qualified, not 100). Parsing is not correctness.
- Ten tiny functions with tests: **0 of 10** pass. The test setup was checked with a correct and a wrong solution.
- Typical output: `add(a, b)` returns `(a - b) < 0x7e9d6`; many completions loop on one line.

## Edit commands on planted one-token bugs
Corrected test: 129 bugs from only **51** held-out functions (bugs in one function are not independent).
| | Exact fix | Valid command |
|---|---|---|
| **retrained on corrected data** | **83 / 129 (64%)** | 117 / 129 |
| first fine-tune (flawed training data), same test | 84 / 129 | 107 / 129 |
| no model: flip the first flippable place | 39 / 129 | |
| no model: flip a hash-chosen place | 40 / 129 | |

No tested function appears in the training functions, ignoring whitespace (`overlap.json`). Renamed or lightly edited
copies were not checked. No confidence interval was computed.

**Defect found and fixed after the first result.** Class methods were parsed outside a class, so `Promise<T>` brackets
counted as operators. 63 of the first 185 test bugs only broke syntax. The first score, 129/185
(`repair-with-generator-bug.json`), is invalid. The corrected numbers are a second look at held-out code.
Other changes from the preregistration: up to 4 test bugs per function (500 were planned).

What this shows: a ~10.7M model can often say which operator in a short function was flipped, and write it as a
well-formed command. It gets no error message. It does not show general bug fixing: the bugs are artificial,
from one small list of swaps, and the test is told there is exactly one.

## Connected to the executor
`training/apply.ts` turns the reply into one `sub` action inside the named function. The executor applies it only if the
file still parses and no new type error appears. Tested without the model (`apply.test.ts`).
Three hand-written bugs, not a measure: 2 fixed correctly, 1 wrong fix applied (`v > 0` became `v >= 0` while the real bug
was `count - 1`). **A type check does not catch wrong logic.**

## Checks
`bun test ./packages ./training` with the live sandbox image: 165 pass, 0 fail. Both type checks pass.
Review was by the same author who wrote the code; no independent review.

## Open before any product use
Anthropic consumer terms (effective 2025-10-08) restrict using the service to build competing products, including
training models. Claude wrote this training code. Commercial API terms were not checked. Licences are the packages'
own declarations; files were not audited. This is not legal advice.

## Try it (needs .work/ checkpoints, which are not committed)
```bash
bun training/write.ts "function add(a: number, b: number): number {"
bun training/fix.ts <folder> <file.ts> <functionName>          # dry run
bun training/fix.ts <folder> <file.ts> <functionName> --apply  # writes the file
```
`fix.ts` expects one planted-style bug in a short function.

## Reproduce
`bun training/prepare.ts` (depends on what is in the local Bun cache), build `training/swift/*.swift` with `swiftc -O`
into `.work/bin/lm`, `./training/run.sh` (about 3.5 h on this M4 Pro), `bun training/flops.ts`, `bun training/check.ts`,
`bun training/bugs.ts`, `lm finetune --init .work/ckpt/base/weights.bin --rows .work/data/bugs-train.bin
--out .work/ckpt/repair --steps 4000 --batch 24 --lr 2e-4` (about 35 min), `bun training/repair.ts`, `bun training/overlap.ts`.
