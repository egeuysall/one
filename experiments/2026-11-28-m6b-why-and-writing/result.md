# M6b result: why the compiled latents went unused, and less broken code writing (2026-11-28)

Exploratory, one seed, local only. M6 results and earlier gate verdicts do not change.

## A. Writing fine-tune: better, still mostly wrong
9,336 function rows made by program from training packages, 2,500 steps from the M6 base. Same greedy decoding.
| | before | after |
|---|---|---|
| Tiny cases passed (10 old + 20 new) | 1 of 30 | 6 of 30 |
| Tiny cases with looping output | 13 of 30 | 5 of 30 |
| Held-out headers that parse | 15 of 34 | 25 of 34 |
| Held-out headers with looping output | 21 of 34 | 6 of 34 |

**Read the 6 as 4.** By reading the code: `isString`, `isNumber`, `min`, `first` are right. `average` and `identity` pass
only because their tests are weak. (The 1 "before" pass, `identity`, happens to be correct.) `add` is still wrong.
Common one-line helpers may well appear in the training functions; that overlap was not checked.
"Loop" means a 20-character piece occurring 4+ times, a rough measure.

## B. Diagnosis
**B1, loss setup:** a base trained 3,000 steps with loss on the last 256 positions only still used its context:
5.087 bits with its own, 5.424 with another's, gap 0.338 (mark 0.20). This loss setup does not by itself explain the
failure. It does not show the setup is harmless inside the compiled design. No control run was needed.

**B2, summaries:** linear probe from a node's 4 latents to its token distribution (bits per token, lower is better).
| Encoder | probe | share of latent variation that is between nodes |
|---|---|---|
| no input | 10.24 | |
| untrained | 8.60 | 83% |
| M6 trained | 9.90 | 2.8% |
| M6b fix | 6.35 | 94% |

**M6 latents were not informative** (0.34 better than no input, mark 0.5; 1.30 worse than untrained, mark +0.2). They
had become nearly the same for every node. The probe sees which tokens, not their order, and only linear readout.

The first probe run was broken (`probe-broken.json`: 21.4 bits for the untrained encoder, which a working probe cannot
be far below no input on). It was fixed before any B2 verdict: standardized features, bias started at token
frequencies, lower learning rate with cosine decay, 3,000 steps. Marks unchanged. The fix is post hoc.

## C. The one fix: FAILED
Extra training loss (weight 0.5): each node's latents must predict the node's tokens. 12,000 steps.
| | own latents | another example's | gap |
|---|---|---|---|
| M6 compiled, 20,000 steps | 4.085 | 4.091 | 0.006 |
| M6b fix, 12,000 steps | 4.442 | 4.679 | 0.237 |

Pass needed own < 3.481 (base without context) AND gap >= 0.10. The gap passed, the quality mark **failed** by 0.96 bits.
**By the preregistered rule, work on this compiled design as built stops.**
The fix did what it was aimed at: the latents now hold token content and the decoder uses them a little. That was not
enough to predict code well. It ran 60% of M6's steps, so 4.44 against 4.09 is not a like-for-like comparison.
Not tested, so not claimed: whether losing token order, the 4-latent size, the 64 slots or the training budget is the
cause. Nothing here rules out the wider idea of cached compiled state.

## Checks
See the commands below. Review was by the author of the code only.

## Try it
```bash
bun training/write.ts "export function isNumber(value: unknown): value is number {"   # uses the new writing weights
```

## Reproduce
`bun training/functions.ts`; `lm finetune --init .work/ckpt/base/weights.bin --rows .work/data/functions-train.bin
--out .work/ckpt/writer --steps 2500 --batch 24 --lr 2e-4`; `bun training/write-eval.ts <weights> <label>` (Docker);
`./training/diagnose.sh` (runs the probe and B1; the probe alone is
`lm probe --weights .work/ckpt/compiled/weights.bin --steps 3000`); fix:
`lm train --model compiled --batch 12 --steps 12000 --aux 0.5 --out .work/ckpt/compiled-aux`, then `lm eval` and `lm probe`.
