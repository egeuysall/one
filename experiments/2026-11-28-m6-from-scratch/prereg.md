# M6: first from-scratch model (preregistered before any training)

## Why now
The owner approved training as research on 2026-11-28 ("youre supposed to write a model from start").
This is not a gate pass. Gate C is inconclusive, E0 undecided, E1 full killed, Gate B failed. Those verdicts stay.
E2 and E3 as defined in the plan are NOT run here (no graph edges, no pointer head, no repo selector).
Everything below is exploratory.

## Rules
- Weights start random. No pretrained weights, tokenizer, or distillation. No model outputs as data.
- Local only (M4 Pro, Swift + MPSGraph from Xcode). No download, no spend.
- Data: .ts/.tsx/.d.ts from the local Bun package cache, declared license MIT, Apache-2.0, ISC, BSD-2/3, 0BSD.
  One version per package. Exact duplicates removed. Eval repos (hono, kaibo) excluded. Files over 200 KB excluded.
  The license is the package's own declaration; individual files were not audited.
  Per-file manifest is written to .work/data/manifest.jsonl. Data and weights are not committed.
- Split by package name hash: about 5% of packages are validation and are never trained on.
- Tokenizer: byte-level BPE, 8,192 ids, trained on training packages only.
- Anthropic consumer terms (2025-10-08) restrict using the service to develop competing products, including
  training models. This run is a ~10M research model and uses no Claude outputs as data. Claude wrote the
  training code. Open question for the owner before any product use.

## Models (about 10M parameters each, d=256)
- base: decoder-only transformer.
- compiled: independent node encoder (m=4 latents per node), 64-slot composer, decoder with cross-attention.
- Task for the comparison: predict a target window of 256 tokens given the 768 tokens before it.
  base sees them as one 1,024-token sequence. compiled sees 8 independent 96-token nodes plus the target.
  Fixed-size nodes, not compiler nodes (simplification).

## Budget
Throughput is measured first. Then the same number of training windows is set for both models, before any
validation loss is compared. Same optimizer, schedule, seed list. One seed (stated limit).

## Measures
1. Validation loss (bits per token) on the target window, held-out packages.
2. base with full context vs compiled vs base with context cut to 0 tokens vs compiled with latents
   shuffled between examples. If compiled is not better than both shuffled latents and base-without-context,
   the latents carry no useful information at this scale.
3. Computed FLOPs per target window for each, and measured wall time per step.
4. Does it write code: 100 function-header prompts from held-out packages, greedy completion up to the matching
   closing brace; count how many parse with zero TypeScript syntax errors. Parsing is not correctness.
5. Hand-written tiny prompts with executed tests (10), reported as passed/10.

## Not claimed
No comparison with Claude, gemma4 or any external model's quality. No novelty claim.

## Budget, fixed after the speed test and before any validation loss
Measured at batch 12: base 0.49 s/step, compiled 0.145 s/step. Peak memory 9.8 GB and 3.9 GB.
Both models: 20,000 steps x 12 windows (240,000 windows of 1,025 tokens, same windows in the same order).
AdamW, peak lr 8e-4, 400 warmup steps, cosine to 10% of peak, gradient clip 1.0, seed 1.
base is trained on the loss at all 1,024 positions (the strong, normal way). compiled is trained on the 256 target positions.
So base gets about 4x more supervised tokens. This favors base and is stated with the result.
Evaluation: 512 validation windows, seed 99.
The 150-step self-test showed that swapping context barely changed the compiled loss after memorizing one batch.
A context-only test was added: both models learn it (loss < 0.001) and fail with swapped context (loss > 10).

## Stage 2: the model writes edit commands (preregistered before any validation loss)
- Start from the trained base weights. Data is made by a program, not by any model: take a function from a
  training package, change exactly one operator or boolean (< with <=, > with >=, === with !==, && with ||,
  + with -, true with false).
- Input: the broken function, then "\n//fix\n". Target: {"do":"sub","old":"<broken line>","new":"<fixed line>"}.
  The broken line must occur once in the function. No instruction and no error message is given.
- Fine-tune: 4,000 steps x 24 windows of 512 tokens, peak lr 2e-4, loss on target tokens only.
- Test: 500 such bugs from held-out packages. Measures: exact original restored; output is a valid command
  whose "old" occurs exactly once.
- Baseline that must be reported beside it: a rule with no model that flips the first listed operator it finds
  (and a random pick among flippable places).
- These are artificial one-token bugs. A good score is not evidence of general bug fixing.

## Amendment, made during fine-tuning, before any repair result existed
- The code took one test bug per held-out function. That yields only 67 bugs, not the 500 above. The one-per-function
  limit was never part of this file. Testing now allows up to 4 bugs per function, as training does. Bugs from the
  same function are not independent, so the number of distinct functions is reported too.
- Measure 4: held-out files have only 34 qualifying top-level functions, so 34 prompts were run, not 100.
  A first run limited to one per file gave 18 prompts, 7 parsing (code-check-one-per-file.json). Seen before this note.

## Defect found after the first repair result (post hoc, stated with every repair number)
- sites() parsed class methods outside a class, so type brackets (`Promise<boolean>`) counted as `<` and `>`.
  63 of the 185 test bugs only broke the syntax; the training data had the same defect. This breaks the rule above
  ("change exactly one operator or boolean"). The first result is kept (repair-with-generator-bug.json) and not used.
- Fix: parse a method inside a class; skip code that parses in neither form. Then regenerate the training bugs and
  repeat the fine-tune with the same settings. Both old and new weights are scored on the corrected test set.
  No setting was changed. This is a second look at held-out code, so treat the number as exploratory.
