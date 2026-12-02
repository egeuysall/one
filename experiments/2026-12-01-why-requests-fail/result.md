# Result: the standalone fine-tune missed both marks (2026-12-01)

Run as preregistered in `prereg.md`: 7,364 functions, 2,402 rows, 901 steps, on the Mac. Training loss (average per 200
steps) went 1.35, 1.10, 0.95, 0.83. No money spent.

| 8-bit model | Current (stage 1) | After the fine-tune | Needed |
|---|---|---|---|
| 24 new chat-shaped tasks: agent right (writer alone) | 13 (8) | 13 (8) | 17 |
| 40 yardstick tasks: agent right (writer alone) | 26 (22) | 24 (18) | 26 |
| Yardstick: returned but wrong | 1 | 4 | no mark |
| Six practice tasks, asked with description and two examples | 3 | 1 | no mark |

**Both marks missed. `acts` keeps the stage 1 model.** On the chat tasks the same total hides 3 gained and 3 lost.

## What this does and does not show
- Two kinds of extra training on a subset of the same repos (all documented functions, then standalone ones) did not
  help. This does not show that no fine-tune can.
- The diagnosis (self-calls, 0 of 240) stands. The explanation that helper-heavy data causes it is **not supported** by
  this run: training on standalone functions did not remove the failures. The cause is still unknown.
- Possible reasons, none tested: about 1M tokens is too few; 3 passes fitted the rows too closely; many standalone
  functions in real projects are narrow string or domain code.
