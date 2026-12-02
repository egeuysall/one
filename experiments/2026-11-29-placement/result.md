# Can the code model choose the file? Result (2026-11-29)

One run, as preregistered (after the recorded change of source). `runs-200.jsonl`: counts only, no source.
**126 cases, not 200:** `hono` had only 26 possible ones.

| Arm | All | hono (26) | kaibo (100) |
|---|---|---|---|
| words, no model | **114 (90.5%)** | 21 | 93 |
| base model + words | 112 (88.9%) | 23 | 89 |
| writer model + words | 109 (86.5%) | 24 | 85 |
| base model alone | 93 (73.8%) | 19 | 74 |
| writer model alone | 78 (61.9%) | 18 | 60 |
| chance | 20% | | |

**Both marks missed:** the model alone is 17 to 29 points behind words (needed 10 ahead), and neither pair is ahead
(needed 5). So `acts` chooses files by word matching, and the model does not choose.

The model does read something: it is far above chance, and the writer weights, fine-tuned on bare functions, do
worse at it than the base weights. Limits: five candidates, not a whole repo; functions that already belong to a
codebase probably share more words with their file than a new request would; nothing measures creating new files.

## What `acts` does now (`chooseHome` in `training/prompt.ts`)
A new function goes to the best word match, if a word matches its path or two match its text; else a new file in the
project's helper folder (`lib` for Next.js). Never into `.tsx`, pages, routes, middleware, `convex/`, `pages/`,
`"use server"` or `"use client"` files, files that run code on import, or files importing packages or aliases (the
sandbox cannot test those). In the clean `kaibo` clone only **45 of 161** `.ts` files qualify.

Tried once in the chat screen on a small Next.js-style folder, three requests: all three went to the expected file
(`lib/cart.ts`, new `lib/free-shipping.ts`, `lib/dates.ts`); the model wrote only **1 of 3** functions (it failed a
cart count and a year from a date). No test of whether the app still builds.
