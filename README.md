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

## The agent (`one`)
Install the command once: `cd packages/cli && bun link`. Needs the model files in `.work/` and Docker (`orb start`).
Only the from-scratch model writes code. `build` also uses a director model to plan. By default that is a hosted model (your request and function names are sent, never your files). `ONE_DIRECTOR=ollama` plans with a local Ollama model and sends nothing. See docs/configuration.md.
```bash
one                 # inside a project folder
```
Apart from `build`, it takes no English. Plain code (`training/pilot.ts`) decides which tools to use; the model only proposes code.

**Prompting it:** say what should be true, one line each, then press Enter on an empty line.
```
receipt([2, 3]) => "$5.00"
receipt([]) => "$0.00"
parse("x") throws
```
It finds each function (or creates it, with types read from your values), turns the lines into tests, and changes
code until they pass. Arguments and results must be plain values. Applied lines are saved in `one.test.ts`, so later
prompts must keep them true; a new line for the same call replaces the old one. If it cannot make everything true,
it changes nothing. Preregistered check: **7 of 20 correct, missing the mark of 8** (new functions 0 of 10, one-bug
4 of 5, bug in an unnamed helper 3 of 5; one of the 7 is wrong on reading). See
`experiments/2026-11-29-prompt-lines/result.md`.

New functions were then improved (clearer input names, 12 ways of asking, undeclared names repaired by code). On 16
**new** tasks, preregistered: **9 correct against 4 the old way** (7 against 2 when read by hand), all marks met.
Afterwards the model program was made faster with identical output: first about 3x, then generation moved to the CPU
(Accelerate) with cached keys and values (`training/swift/Fast.swift`), **16x on top of that**: 21 batches, 111 s to
6.7 s, 420 of 420 outputs identical on an M4 Pro. One 240-attempt search that fails went from 72 s to 9 s with one
sandbox kept per search. `lm generate --engine graph` runs the old path. A new function with no inputs is written by
plain code from the value in your line.
See `experiments/2026-11-29-new-functions/result.md`.

**Or say it in English with `build`** (needs the Ollama app and an installed local model):
```
build number helpers: the square of a number, and the smaller of two numbers
```
A **director** (`training/director.ts`, `qwen3.5:9b` by default, `ACTS_DIRECTOR_MODEL` to change) splits the request
into tiny functions. It has one tool, `build_function(signature, description, examples)`, and never writes code:
`one` rebuilds the signature from its parts, accepts only plain values in 5 to 12 examples, and our model writes the
function through the same path as prompt lines. It cannot rebuild an existing function, change a saved line, or drop
examples on a retry. Cloud models are refused and the address is fixed to this machine.

**Read the diff.** The director writes the examples, so passing them proves little. In four trial runs, wrong code
passed twice: with 3 examples a free-shipping check also required an even number, and with 6 an `isPositive` returned
true for -0.5. After raising the minimum to 5, a free-shipping check (`total >= 50`) was never written: our model
failed it each time. This was not preregistered and is not a success rate.

**Numbers in true/false functions.** The model often compares the right thing with the wrong number. As a last
resort (new functions only, 5 or more examples, and only if nothing the model wrote itself passes), plain code takes
what the model compared and tries the numbers from the description and examples with `>=`, `>`, `<=`, `<`. The report
says when this happened: the number and comparison are then code's choice, not the model's. With it, free shipping
gives `total >= 50`. Without the limits, three examples once turned `isEven` into `n < 3`. Not measured on new tasks.
After the model fails, the director is no longer asked to retry: no retry had succeeded.

The director loop is the SDK in `~/Developer/sdk` (read only). `training/build-sdk.ts` bundles it into `.work/`
because its packages are not installed there. (It could not load in Bun until `node:sqlite` was moved into its SQLite
cache class, fixed in the SDK repo.)
Used: tool input checks, tool and round limits, schema and result compiling, and the context limit. Off: cache and
parallel calls, because the tool edits files. Measured once on 3 planning requests with 40 existing functions: input
tokens 11,625 to 8,013 with the optimizations on; with an empty project, no change (1,992 both ways). Times were too
noisy to compare.

**Speed:** the next batch is written while this one is tested, and TypeScript's type files are parsed once. 8 fixed
searches: 21.4 s to 13.9 s with the same attempts and code. A request whose new function cannot be written now stops
at once.

**Where new functions go.** Plain word matching picks an existing file, or a new one is made in the project's helper
folder (`lib` in Next.js). Pages, routes, server actions, `.tsx` files and files that import packages or aliases are
never used. Our model was tested for this job and lost: 62 to 74% against 90.5% for words on 126 cases
(`experiments/2026-11-29-placement/result.md`).

| Command | What happens |
|---|---|
| `build <english>` | the director plans functions; our model writes them |
| Enter (or `fix`) | checks types, lint rules, whether files load, `@example` comments, tests if any, and a `lint` script if any; then applies the compiler's own fixes (misspelled or renamed names, imports) and asks the model for the rest (5 minute limit) |
| `write <file> <first line> ;; in => out ;; in => out` | writes one function from examples |
| `rename <old> <new>` | renames a top-level name in every file, using the TypeScript compiler (no model) |
| `test [file]`, `run <file>`, `script <name>` | runs in the offline sandbox |
| `ls`, `read`, `search`, `note` | looks at the project, saves a note |

- **Edits** go to a private copy. You see the diff and press `y` or `n`. Nothing is written if a file changed meanwhile.
- **Commands** are only `bun test`, `bun <file>` or a `package.json` script, offline, without installed packages.
- **Memory** is one file per project in `~/.one/projects/`: your notes and past commands (`/memory`, `/forget`,
  `/clear`). It does not make the model better.
- **Reports** are written by code from what ran. Passing tests do not prove the code is right: a version can satisfy
  weak tests while being wrong or silly.
- **What it cannot see:** with no test and no `@example`, a wrong result that breaks no rule (`>` for `>=`) is
  invisible, because nothing says what is right. The report says so every time.
- A model change supported only by the type check is labelled that way. It can type check and still be wrong.
- Limits: the model works on top-level functions, arrow functions and class methods (from-scratch writing only on
  `function` declarations) and never edits test files. It keeps one change at a time, so two bugs that only show in
  the same single test will not be found. Up to 3,000 files and 50 MB; type check up to 400 files, using your root
  `tsconfig.json` if present, without installed packages. Load check up to 40 files.

Tried by hand once on toy projects, not a benchmark: two planted one-operator bugs in two files fixed in 22 s; two
empty functions filled in 34 s (both passed, both with needless code); one `write` that found nothing in 62 s.
With no tests: 3 of 4 planted problems fixed in 22 s (two by the compiler, one by the model from `@example` lines);
an assignment inside `if` was reported but not fixed. In another run the model failed to fix an undefined name.
One-operator bugs are what the repair model was trained on, and simple rules can also solve many of them
(`experiments/2026-11-28-m6-from-scratch/result.md`).

## Models, effort and permissions
`one` has three writers and two dials. Pick them with `/model`, `/effort` and `/permissions` (saved in `~/.one/settings.json`),
with `shift+tab` for permissions, or for one run with `one --model small --effort low --permissions ask`.

| | choices | default |
|---|---|---|
| model | `mini` (10M weights, fastest), `small` (30M, trained from scratch on 1B tokens, about twice as fast), `pro` (100M, 2B tokens, best so far) | `pro` |
| effort | `low` 240 attempts a function, `medium` 480, `high` 960, `ultra` 1,920 (slowest) | `high` |
| permissions | `bypass` writes once the checks pass and adds no type error, `ask` waits for y or n, `plan` never writes | `bypass` |

Plain English goes to the director (a hosted model, or a local Ollama one, that only plans). Our model writes every function. Several
functions in one request are searched for at the same time and written to your files one by one.

## Themes, @ files, skills and tool servers
- `/theme` picks the colours with a live preview: `brand` (molten orange, the default), `vesper`, `mono`, `nord`, `gruvbox`,
  `tokyo`, `rosepine`, `light` (for light terminals). Saved in `~/.one/settings.json`.
- `@` opens a picker of the project's files and folders. `@src/utils/` puts the new functions in a new file there,
  `@src/a.ts` puts them in that file, and the director is told what is in it. Paths outside the project are ignored.
- `/` also lists skills. A skill is a folder with a `SKILL.md` (name, description, instructions) in `~/.one/skills` or
  `~/.claude/skills`. Write `use /humanizer` anywhere in a request, or `/humanizer` on its own line for the next one. Only the
  director reads a skill: our own model never does. A project's own files are never read as skills.
- `/mcp` connects the tool servers in `~/.one/mcp.json` (`{ "servers": { "docs": { "command": "npx", "args": ["-y", "..."] } } }`).
  Nothing starts until you connect it. Connected tools help the director plan (they are not offered in plan mode).

## The from-scratch model
Needs the model files in `.work/` (not in git, Apple silicon only). Still often wrong.
The writer is the 100M model after 2 billion tokens (98.6M weights, 8-bit file of 99 MB) when
`.work/ckpt/100m/stage3/weights-q8.bin` is there, else the 30M model, else the 10M writer. The older
and repair models are 10M. See `experiments/2026-11-30-100m/result.md` and `experiments/2026-12-01-free-ways/result.md`
(the second billion tokens scored 16 of 24 on new chat-style tasks against 13 for the first; the mark was 17).
```bash
one functions       # one function from examples (needs Docker)
one try             # type function headers, see what it writes
one write "export function add(a: number, b: number): number {" --doc "Adds a and b."
one fix /path/to/file.ts functionName           # preview
one fix /path/to/file.ts functionName --apply   # write
one doctor
```

**`one functions`.** Pick an unfinished function (or type the first line of a new one), then give examples such as
`2, 9 => 9`. The model proposes up to 120 versions; plain code runs each against your examples in an offline
container, type checks the ones that pass, and asks before writing. It does not read English: examples are
the task. Only top-level functions in `.ts` files.
On 30 tiny tasks it was correct on hidden checks 17 times, against 5 for one attempt; reading the code, 14 were
truly right. See `experiments/2026-11-29-agent-search/result.md`.
Built with Ink, Pastel and [termcn](https://termcn.dev) components. Check termcn's licence before publishing this repo.
Description in `try`: end the header with a comment, `function add(a: number, b: number): number { // adds a and b`.
**Reinstalling termcn files:** `shadcn add` removed spaces, newlines and some words inside strings in four files here
(for example `split("\n")` became `split("")`). Compare with the published JSON after any install. `ui/code.tsx` also has
local changes, marked `tsact change`.
