# Can the code model choose the file? Preregistration (2026-11-29, before any run)

**Question.** Given a new function's comment and first line, can our ~10.7M model pick the file it belongs in?

**Cases.** 200, from packages in the validation split (never trained on). One top-level function is removed from its
file. Candidates: that file and 4 other files with functions from the same package. At most 5 cases per package.
Fixed random seed. Local only.

**Arms** (same cases).
- model: for each candidate, the end of the file (up to 400 tokens, after its path) is the context; the score is the
  mean log probability of the comment and first line. Highest wins. Writer weights. Base weights reported too.
- words (no model): words of the name, parameters, types and comment, weighted by how rare they are among the five
  candidates, matched against each file's path and text.
- chance: 20%.

**Marks, fixed now.**
- The model alone chooses files in `acts` only if it beats `words` by at least 10 points.
- If it does not, it may be used together with `words` only if the pair beats `words` by at least 5 points. The way of
  combining them is fixed now: add each arm's scores after scaling them to mean 0 and standard deviation 1 over the
  five candidates.
- Otherwise `words` is used, and the report says the model does not choose.

**Limits known now.** Library packages, not apps; five candidates, not a whole repo; nothing about creating new files.

## Change before the real run (2026-11-29)
The validation split has only **one** package with enough source files (the cache holds mostly type declarations), so
the first run made 5 cases. Its output was seen: words 5/5, writer 3/5, base 3/5, writer+words 5/5, base+words 4/5.
Those 5 are discarded. **New source:** the clean clones of `hono` and `kaibo`, both excluded from training since M0.
100 cases from each. Candidates come from the same app or package (top two folders) when it has at least 5 files with
functions, else from the whole repo. `.ts` and `.tsx`, no tests. At most 3 cases per file. Arms and marks unchanged
(the marks apply to the 200 together). Only counts are saved.
