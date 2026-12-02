# Does a round of training on standalone functions help? Preregistration (2026-12-01)

Written before the training run. The current model's scores below were measured first.

## What the diagnosis showed (practice tasks: the six chat failures; `diagnose.txt`)
- Asked as `acts` asks, 0 of 240 samples passed. A better input name, a description, or two examples alone: still 0.
  Description plus two examples: 3 of 6 tasks, once each in 40 samples.
- For `greeting` the commonest answer was a call to itself, `return greeting(text)`.
- Reading: the model mostly lacks skill at self-contained bodies. A likely cause (a guess this run tests): in whole
  projects most functions call helpers from elsewhere. Only 7,379 of 126,647 documented training functions stand alone.
- Stage 2 (more training on all documented functions) is worse in behaviour too: 15 against 20 of 40 alone.

## Training
Start from 100M stage 1 (full precision). Rows: the 7,379 standalone documented functions (`training/standalone.ts`) from
training repos only, minus any named like a task in `yard-tasks.ts`, `chat-tasks.ts` or the six practice tasks.
Packed into rows of 512 tokens, each function after an end token, as the model is asked. Mac (Swift), batch 8, learning
rate 5e-5, 3 passes, one run, one setting. No picking among checkpoints. No money spent.

## Marks (8-bit file of the new model, one run each, same seeds as before)
| Test | Now (100M stage 1, 8-bit) | Needed to adopt |
|---|---|---|
| `chat-tasks.ts`, 24 new tasks: agent right on hidden lines | 13 (writer alone 8) | at least **17** |
| `yard-tasks.ts`, 40 tasks: agent right on hidden lines | 26 (writer alone 22) | at least **26** |

Both are needed. If either is missed, `acts` keeps the current model. Marks do not move. The six practice tasks are
reported but decide nothing.

## Limits known now
Small tasks written by the same author as the code; one run; 1 or 2 tasks of difference mean nothing.
