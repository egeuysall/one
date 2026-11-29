# tsact (working name; the code reads it from `packages/config`)

Research: can a compact action language over a compiler-built repo map make a TS/TSX coding agent cheaper?
Unproven. A negative result is a valid result. Status: M0-M5 built. A first from-scratch model exists (research; it does not write working code). Gates do not support
scaling it. See REPORT.md and `experiments/2026-11-28-m6-from-scratch/result.md` (includes how to try the model). Follow-up, including the failed
compiled fix: `experiments/2026-11-28-m6b-why-and-writing/result.md`.

```bash
bun install
bun test packages        # live sandbox tests are skipped without an image
SANDBOX_TEST_IMAGE=<local image with sh, tar, sleep> bun test packages
bun run typecheck
bun run b0               # needs ~/Developer/kaibo; clones it into .work/ and never edits it
```

Gate thresholds: `packages/config/src/gates.ts` (frozen; a test pins them). Experiments, including failures: `experiments/`.
