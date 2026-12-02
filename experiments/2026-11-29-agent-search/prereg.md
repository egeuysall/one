# Does search plus checking make the from-scratch model more useful? (written before the run)

Same weights, no new training. 30 tasks: TINY (10) and FRESH (20). The agent sees each task's original checks (1 to 3).
Both are graded on those plus 2 new hidden checks per task (`training/agent-hidden.ts`).

- Baseline: one greedy attempt from the writer model.
- Agent: up to 6 batches of 20 attempts; returns the shortest one that passes the visible checks and type check.

**Marks (both needed to call the agent loop useful):**
1. Agent correct on hidden checks is at least 2x the baseline count, and at least 3 tasks more.
2. At least half of the answers the agent returns are correct on the hidden checks. Below that, "passes your examples" misleads.

One run, one seed. 30 tiny tasks, so this says nothing about real repositories. The tasks were seen in earlier
experiments; only the hidden checks are new.
