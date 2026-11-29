# M6b: why the compiled latents go unused, and less broken code writing (preregistered before any M6b training)

Owner approved on 2026-11-28 ("yea do that and then also improve model", and no more 3 hour runs).
Local only, no download, no spend. One seed. Exploratory. M6 results do not change. Target: about 1.5 h of training.

## Part A: writing fine-tune (base)
- Data by program from training packages: top-level function declarations, with their doc comment, 40 to 900 characters.
  Half the rows add the 600 characters before the function. Loss only on the body after "{", plus the end id.
- Start: M6 base weights. 2,500 steps x 24 windows of 512, peak lr 2e-4.
- Test, old base and new weights, same greedy decoding (200 tokens):
  parse count on the 34 held-out headers; passes on the old 10 tiny cases; passes on 20 new tiny cases written before
  any M6b output (the old 10 have been looked at); "loops": outputs where some 20-character piece occurs 4+ times.
- "Less weird" means fewer loops and more parses. Correctness is only the executed tests. All counts are reported.
- The repair fine-tune is separate and is not redone.

## Part B: diagnosis
B1 (loss setup): base trained from scratch for 3,000 steps with loss on the last 256 positions only (same batches).
  Context gap = bits(swapped context) - bits(own context) on the M6 validation windows.
  gap >= 0.20: this loss setup does not by itself stop a model from using context.
  gap < 0.05: run the control (same 3,000 steps, loss on all positions). Control gap >= 0.20 then points at the loss setup.
  Otherwise unclear.
B2 (are the summaries informative): freeze the M6 compiled encoder. Train one linear layer from a node's 4 latents to
  the distribution of tokens in that node (soft cross-entropy), on training windows; score on validation windows.
  Controls with the same probe: no input (bias only), and an untrained random encoder.
  Informative: trained latents beat bias only by >= 0.5 bits AND beat the random encoder by >= 0.2 bits.
  This measures which tokens a node holds, not their order, and only what a linear layer can read.

## Part C: one fix, chosen by this rule before seeing B
- B2 not informative: add the bag-of-tokens loss above as a training loss on the encoder (weight 0.5), from scratch.
- B2 informative: the latents have content the decoder ignores. Fix: for the first half of training also score a
  node-copy target (the target window is one of the 8 nodes' own text followed by what follows it), forcing use.
- One compiled run, 12,000 steps x 12 (about 30 min; M6 used 20,000, so this is a handicap), same schedule shape.
  PASS: full-context bits/token on the M6 validation windows < 3.481 (base with no context) AND
  swapped-latent bits minus own-latent bits >= 0.10.
  Fail: stop work on this compiled design as built. Passing only justifies more research.

## Probe fault found at its first run (post hoc, before any B2 verdict)
The probe scored 21.4 bits with the random encoder against 10.2 with no input. A linear probe can always ignore its
input, so this is optimization failure; the run (probe-broken.json) gives no verdict. Fix, pass mark unchanged:
features standardized per dimension (statistics from 16 training batches), lower learning rate with cosine decay,
3,000 steps. Validity rule added: no control may score more than 0.1 bits worse than no input, else no verdict.
Also recorded: how much of the latents' variation is between nodes (descriptive only).

B1 result at that point: context gap 0.338 >= 0.20, so no control run. The writing and B1 results had been seen.
