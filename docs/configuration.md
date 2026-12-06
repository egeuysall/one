# Configuration

Everything `one` keeps lives in `~/.one` (override with `ONE_HOME`). Files are plain JSON, edit them by hand.

| File | What |
| --- | --- |
| `~/.one/settings.json` | model, effort, permissions, theme. Written by `/model`, `/effort`, `/permissions`, `/theme` |
| `~/.one/config.json` | commands the director is told about |
| `~/.one/mcp.json` | tool servers the director can use |
| `~/.one/skills/` | your skills, one folder each with a `SKILL.md` |
| `~/.one/projects/<id>.json` | memory, one file per person and project, mode 0600 |

## settings.json

```json
{ "model": "pro", "effort": "high", "permissions": "bypass", "theme": "brand" }
```

- `model`: `mini` (10M), `small` (30M), `pro` (100M). The model that writes every function.
- `effort`: `low`, `medium`, `high` (default), `ultra`. More attempts per function, slower.
- `permissions`: `bypass`, `ask`, `plan`. See [permissions](permissions.md).
- `theme`: `brand`, `vesper`, `mono`, `nord`, `gruvbox`, `tokyo`, `rosepine`, `light`.

## config.json

```json
{ "commands": { "gh": "github: gh pr list, gh issue view <n>" } }
```

`commands` adds tools to the list the director is told about. The director can run any shell line in bypass, so this is only a hint. `"commands": false` turns commands off.

## mcp.json

```json
{ "servers": { "notes": { "command": "bun", "args": ["run", "notes-server.ts"] } } }
```

Nothing starts until you connect it with `/mcp <server>`. Connected tools help the director plan. Plan mode calls none.

## skills

`one` looks in `$ONE_SKILLS_DIR`, `~/.one/skills`, `~/.skills`, then the folders other agents use (`~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`). Type `/skill-name` to use one.

## memory

`/note <text>` saves a note for the project. The director sees your notes and your last few requests. Memory is per person and per project: the file name comes from the OS user (or `ONE_USER`) and the project folder, so two people never share one.

## environment variables

| Variable | What |
| --- | --- |
| `ONE_HOME` | data folder, default `~/.one` |
| `ONE_USER` | account id for memory. Default is the OS user |
| `ONE_SETTINGS` | path of settings.json |
| `ONE_CONFIG` | path of config.json |
| `ONE_COMMANDS` | `off` turns commands off, `a,b` picks names |
| `ONE_MCP_CONFIG` | path of mcp.json |
| `ONE_SKILLS_DIR` | first folder searched for skills |
| `ONE_DIRECTOR` | `hosted` (default) or `ollama` for a local model |
| `ONE_DIRECTOR_URL` | address of the hosted director, default `https://one.egeuysal.com/v1` |
| `ONE_DIRECTOR_MODEL` | the Ollama model when `ONE_DIRECTOR=ollama` |
| `ONE_SDK_DIR` | build the SDK from a folder instead of `@runto/core` |
| `ONE_HANG_MS` | how long one version may run on your examples before it counts as hung. Default 500 (1500 when only your own code is checked). Raise it if your code is slow to load |
| `ONE_LOG_SOLVED` | a file path. Each search that worked is added to it, on this machine only, as data for a later fine-tune. Off by default |

The old `VYKE_` and `ACTS_` prefixes still work.

## the director

The director plans: it turns your request into small functions with examples. By default it is a large model behind `https://one.egeuysal.com/v1` (Cloudflare Workers AI). What is sent: your request, the names of functions in your project, your notes, and what a command printed. Your files are not sent. Requests are counted per install with a random id kept in `~/.one/install-id`. Set `ONE_DIRECTOR=ollama` to plan with a local Ollama model and send nothing.
