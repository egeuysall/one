# M3: pointers (2026-11-27)

| check | result |
|---|---|
| property test, 100,000 random edit sequences (`PROPERTY_RUNS=100000 bun test packages/pointers`) | 2,671,605 resolutions, **0 silent wrong**, 937,102 loud failures |
| untouched items under executor edits (1,492,124) | 0 lost |
| items after format-only changes in the model (505,317) | 0 lost |
| real Prettier output, 774 reformatted versions of kaibo files, 145,978 handles (`bun scripts/m3-prettier.ts`) | 100% kept, 0 wrong |

- **10,206 "indistinguishable" cases** (external changes only): the new text holds identical code inside an identical
  top-level statement, so no algorithm could tell it from the original. Identity of externally changed code is content
  based. These are counted separately, not as errors. This is a definitional choice you should know about.
- The loud-failure share is high by design: most random steps delete, replace or reorder what a handle pointed at.
- Zero observed is not proof of zero. The generator uses small JSX files and a tiny class alphabet.
- Found while building, then fixed: first Prettier run kept 93.9% with 3,049 mismatches (names taken from raw text,
  JSX `{" "}` spacing, the no-semicolon style's leading `;`). Two earlier property failures were errors in the test's
  ground truth (a text diff attributing a duplicate to the old element).
- Collapsing JSX whitespace runs treats `<pre>`-like spacing changes as formatting.
