# Threat model (M0)

**Assets:** host files and secrets, model API keys, hidden grading tests, private code and logs.
**Untrusted:** repo content, tool output, model output, session logs. None of it is ever an instruction to the host.

## Boundary
- Host: harness, model key, static analysis. Analysis only parses. It never runs repo code, config scripts or the repo's own `tsc`.
- Container: everything that executes. No network, no host mounts, no host environment, read-only root, uid 1000,
  no capabilities, no-new-privileges, memory/CPU/pid limits, tmpfs for `/work` and `/tmp`, local image only.
- The agent loop runs on the host, so the container needs no model proxy and has no network at all.

## Controls and where they are tested
| Threat | Control | Test |
|---|---|---|
| Path traversal, symlink and hard-link escape | `packages/actions/src/pathGuard.ts` | `pathGuard.test.ts` |
| `.env*` or `.git` access | same (`.env.example` read-only) | same |
| Shell injection through `run` | fixed argv per allowed name, plain-path args only | `allowlist.test.ts` |
| Isolation regression | `packages/harness/src/sandbox.ts` | `sandbox.live.test.ts` (needs `SANDBOX_TEST_IMAGE`) |

Output of a sandbox is data. A plain `bun test` SKIPS the live tests and says isolation is not verified.

## Grading (M5)
Hidden tests enter only a fresh grading container. A final workspace that changed or added tests, `package.json`,
`tsconfig*`, or any `.toml` fails. A pass needs exit 0, a nonzero test count and `0 fail`.
**Residual:** code under test runs in the same process as the tests, so it could print a fake summary and exit 0.
Nothing here detects that; read the diff of any surprising pass.

## Not covered yet
- Secrets in files other than `.env*` (for example `.npmrc`, `.dev.vars`, key files, MCP configs) are NOT blocked.
  Task repos must be built from clean exports and secret-scanned. Never point `copyIn` at a working tree with secrets.
- The sandbox only copies files in. Nothing is copied back out, so copy-out checks are not needed yet.
- The guard assumes no concurrent writer inside the root.
- The executor's type check and the map run on the host with the pinned compiler. They parse repo files and read
  `node_modules` types but execute nothing. There is no memory or time limit on them.
- Plan deviation: the edit gate uses the pinned compiler on the host, not the repository's own compiler in the container.
- Residual: container or VM escape; local images are trusted; code sent to a hosted model needs the owner's approval
  (no hosted adapter exists; the Ollama adapter refuses non-local addresses).
