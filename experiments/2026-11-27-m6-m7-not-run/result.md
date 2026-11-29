# M6 and M7: not run (2026-11-27)

The frozen order is: E2-E4 require E0 and E1 to pass; training only after Gate C passes or the owner approves it as research.

| blocker | state |
|---|---|
| E0 | inconclusive (M1) |
| E1 | v2: full arm killed on step count, text arm not killed (`../2026-11-27-m5-pilot-v2/result.md`) |
| Gate C | inconclusive in v1, v2 and v3 (`../2026-11-27-m5-pilot-v3/result.md`) |
| Terms | Anthropic consumer terms bar using the services to develop or train competing models. This may cover using Claude Code to write a training pipeline for a model meant to compete with Claude. Owner must resolve this first. |
| Spend | E3/E4 need a rented GPU. No spend is approved. |

So no `training/` code, encoder download, dataset download or GPU rental was done. "Implement all milestones" does not
override the plan's own kill rules: building past them would have meant ignoring the gates.

## To unblock, cheapest first
1. Done (post-hoc attribution): E0 is still inconclusive; see `../2026-11-27-e0-attribution/result.md`. Settling it now
   needs measured ledger size, fan-out and exact requests.
2. Fix the weak text baseline (see pilot v2). Only if E0 passes: preregister a new E1 with a model that solves most tasks.
   The v2 kill stays recorded.
3. Resolve the terms question, with Anthropic or a lawyer.
