# Prompt lines: can the agent do what the lines say? (preregistered 2026-11-29, before any run on these tasks)

Question: given only input/output lines (no file names, no commands, no English), does `acts` produce code that is
also right on lines it never saw?

Setup: 20 tasks in `training/prompt-tasks.ts`: 10 new functions in an empty project, 5 one-bug functions, 5 where
the bug is in a helper file that the prompt does not name. 3 prompt lines and 2 hidden lines each. The real
from-scratch model, the real sandbox, one run per task, the default 5 minute limit (checked between model batches,
so a task can run somewhat longer). Run: `bun training/prompt-eval.ts`.

A task **returns** an answer when the agent reports success and proposes changes. It is **correct** when it returns
and the hidden lines then pass in the sandbox.

Marks, both needed:
1. At least 8 of 20 tasks correct.
2. At least half of returned answers correct.

If a mark is missed it is reported as missed. Marks do not move. No task is edited or rerun after its result is seen.

Known weaknesses: the same author wrote the code and the tasks. Several planted bugs are one-operator changes, which
the repair model was trained on. No no-model baseline (simple mutation rules or search) is run, so a pass does not
show the model beats one. Two hidden lines are weak evidence of correctness, so returned code is also read by hand.
