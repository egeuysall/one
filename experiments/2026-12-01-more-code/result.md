# 1 billion more tokens, mostly new code: result (2026-12-01)

**Verdict: not adopted.** The chat mark was missed (15 of 24, needed 17). `acts` keeps the 100M stage 1 8-bit model.

## Run
Continued from stage 1, 7,629 of 7,629 steps, about 148,000 tokens/s, one RTX 4090. Training ended with code 0 at
18:30:51 UTC and the pod stopped itself. Last training loss 1.03. General validation loss 1.4356 (stage 1: 1.5659).
RunPod balance went from $12.86 to $10.69, shown right after the pod was stopped again (includes a short CPU-only
restart to download; late charges may not be in that number).

`runpodctl` printed "Runpod config file not found" before "pod stopped". The stop worked.

## Marks (8-bit, one run each)
| Test | Stage 1 (current) | Stage 3 (new) | Needed | |
|---|---|---|---|---|
| chat tasks, agent right, of 24 | 13 (1 wrong) | 15 (1 wrong) | 17 | missed |
| yard tasks, agent right, of 40 | 26 (1 wrong) | 32 (0 wrong) | 26 | met |

| Other | Stage 1 | Stage 3 |
|---|---|---|
| chat tasks, model alone, of 24 | 8 | 14 |
| yard tasks, model alone, of 40 | 22 | 23 |
| held-out body loss per token (249 functions) | 1.4132 | 1.3462 |
| held-out functions that parse, of 80 | 43 | 48 |
| held-out functions identical to the original, of 80 | 0 | 1 |

The wrong answer on the chat tasks: `countMatches` used `n <= target`. It passed the shown lines and failed hidden ones.

## What this does and does not show
- The new model scored higher on every score in these tables, or kept the same number of wrong answers. Differences of
  1 or 2 tasks mean nothing.
- It did not reach 17. The mark was set before the run and is not moved. No second run was made.
- On `maxOf` and `lastItems`, 40 samples from the model alone contained a version passing every line, but the agent
  returned nothing. The two paths prompt differently (the model-alone path includes the description, the stub given to
  the agent has no doc comment). Whether that is the cause was **not tested**. Any test of it needs new tasks and new
  marks, because these 24 have now scored three models.

## Files
Weights are not in git: `.work/ckpt/100m/stage3/weights.bin` (sha256 5c77c2c9..., matched the pod) and
`weights-q8.bin` (sha256 ca25e004...). Records: `train-log.jsonl`, `stop.log`, `first-check.ts` (labels in its
output: "stage1" is the current model, "stage2" is the new one), `first-check-written.json`,
`../2026-12-01-why-requests-fail/chat-stage3-q8.jsonl`, `../2026-11-29-more-data/yard-100m-stage3-q8.jsonl`.
