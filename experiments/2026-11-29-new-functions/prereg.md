# Writing new functions: old way against new way (preregistered 2026-11-29, before any run on these tasks)

Background: the prompt check got 0 of 10 new functions. Since then: a single input is named from its type instead of
`a`; the model is asked in 12 ways instead of 6 (other input names, a name-in-words or examples comment, the older
weights with a tiny function shown first); and plain code also tries each version with undeclared names swapped for
the inputs. These were chosen on the 10 failed tasks, which therefore prove nothing.

Setup: 16 new tasks in `training/new-tasks.ts`, 3 prompt lines and 3 hidden lines each. Same from-scratch weights, no
training. Both arms call the same `solve` (what the agent uses for a new function) once per task in an empty project.
- **old:** inputs named `a`, `b`; the six earlier ways (at most 120 attempts).
- **new:** the current naming and 12 ways (at most 240 attempts, plus the name-swapped versions).
The new arm gets more attempts on purpose: that is part of the change. Time is recorded.
Run: `bun training/new-eval.ts`.

**Correct** = returns code and that code passes all hidden lines in the sandbox.

Marks for calling it an improvement, all needed:
1. New arm correct on at least 5 of 16.
2. New arm correct on at least 3 more tasks than the old arm.
3. At least half of the new arm's returned answers are correct.

Marks do not move. No task is edited or rerun after its result is seen.

Limits: same author for code and tasks; these are very small functions; three hidden lines are weak proof, so returned
code is also read by hand. No search without a model is run as a baseline.
