# A real 30M model for the `small` tier: preregistration (2026-12-01)

Written before any 30M training. The owner asked for it ("train a 30m model with however much data you need").
Today `small` is the first 100M model, which is the same size as `pro`. The tiers should be 10M, 30M, 100M.

## Model and data
- Model: size `30m` of the trainer (width 384, feed-forward 1024, 17 layers, 8,192 tokens), about 33M weights. From
  scratch. Same tokenizer and same code as the 100M runs.
- Data: the streams already built for the second 100M run. Nothing new is downloaded, no The Stack. New code 171.4M
  tokens, first-batch code 237.7M, standalone documented functions 2.16M. The test tasks' names, the three held-out
  repos, hono and kaibo stay out.
- Mix of 1.0B training tokens: new 41%, first batch 58.4%, standalone 0.6%. That is 2.4, 2.5 and 2.8 passes. None goes
  over 5.

## Training
One RTX 4090, batch 64 x 512 x 4, peak learning rate 1e-3, one run, no picking among checkpoints. The learning rate is
a standard choice for a model this small, not tuned. A 5 minute benchmark comes first and the cost estimate is
checked: stop if it says more than $3. The run stops itself at 2.5 hours. RunPod balance before: $10.69.

## Marks (8-bit file, default search, no description, one run)
| Test | The 10M `mini` today | Needed to be `small` |
|---|---|---|
| `fresh-tasks.ts`, agent right on hidden lines, of 24 | measured today before training (see `result.md`) | mini's score plus at least **3** |
| `yard-tasks.ts`, agent right on hidden lines, of 40 | measured today before training | mini's score plus at least **3** |

Both are needed. If either is missed, `small` stays the first 100M model and the 30M file is kept but not used. Marks
do not move and there is no second run. Wrong answers returned, time per task and held-out body loss are reported.

## Limits known now
The fresh and yard tasks have scored several models already, so they are not untouched by decisions, though nothing was
trained on them. A 30M model trained on the same data may land close to the 10M one: nothing says in advance that it
clears mini by 3.
