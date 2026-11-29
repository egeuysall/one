/** Preregistration for Gate B: picks the 20 changes by rule, before any conversion. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { GATES } from "@repo/config";
import { isSourcePath } from "@repo/ts";

const root = join(import.meta.dir, "..");
const clone = join(root, ".work/kaibo");
const original = join(homedir(), "Developer/kaibo");
const git = (cwd: string, ...a: string[]) => { const r = Bun.spawnSync(["git", "--no-pager", "-c", "core.quotePath=false", ...a], { cwd, stdin: "ignore" }); if (r.exitCode) throw new Error(`git ${a[0]} failed`); return r.stdout.toString(); };

export type Change = { id: string; source: string; path: string; before: string; after: string; modifiedShare: number };
const changes: Change[] = [];
const add = (source: string, path: string, before: string, after: string, patch: string) => {
  // A line counts as modifying existing code when its hunk replaces or deletes old lines.
  let modifying = 0, total = 0;
  for (const m of patch.matchAll(/^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/gm)) {
    const old = Number(m[1] ?? 1), neu = Number(m[2] ?? 1);
    total += old + neu;
    if (old > 0) modifying += old + neu;
  }
  if (total) changes.push({ id: `${source}:${path}`, source, path, before, after, modifiedShare: modifying / total });
};
for (const sha of ["f12e6fb", "02aae79", "03435c2", "e21cc44", "4f60e3d"]) {
  for (const row of git(clone, "diff", "--name-status", "--no-renames", `${sha}^`, sha).trim().split("\n")) {
    const [kind, path] = row.split("\t") as [string, string];
    if (kind !== "M" || !isSourcePath(path)) continue;
    add(sha, path, git(clone, "show", `${sha}^:${path}`), git(clone, "show", `${sha}:${path}`), git(clone, "diff", "-U0", `${sha}^`, sha, "--", path));
  }
}
// Uncommitted work in the original repo, read only: tracked, modified source files. Never untracked or .env files.
for (const row of git(original, "diff", "--name-status", "--no-renames", "HEAD").trim().split("\n")) {
  const [kind, path] = row.split("\t") as [string, string];
  if (kind !== "M" || !isSourcePath(path)) continue;
  add("uncommitted", path, git(original, "show", `HEAD:${path}`), await Bun.file(join(original, path)).text(), git(original, "diff", "-U0", "--no-ext-diff", "HEAD", "--", path));
}
const eligible = changes.filter((c) => c.modifiedShare >= GATES.B.minModifiedLineShare);
const order = (c: Change) => createHash("sha256").update(c.id).digest("hex");
const chosen = [...eligible].sort((a, b) => order(a).localeCompare(order(b))).slice(0, GATES.B.changes);
mkdirSync(join(root, ".work/replay"), { recursive: true });
writeFileSync(join(root, ".work/replay/changes.json"), JSON.stringify({ all: changes, chosen: chosen.map((c) => c.id) }));
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const manifest = chosen.map((c) => ({ id: c.id, modifiedShare: +c.modifiedShare.toFixed(2), beforeSha256: hash(c.before), afterSha256: hash(c.after) }));
const out = join(root, "experiments/2026-11-27-m4-gate-b/changes.json");
mkdirSync(dirname(out), { recursive: true });
const output = JSON.stringify({ candidates: changes.length, eligible: eligible.length, chosen: manifest }, null, 1) + "\n";
// Once written, the preregistration is only compared with. A difference means the inputs changed since then.
if (!existsSync(out)) writeFileSync(out, output);
else if (readFileSync(out, "utf8") !== output) throw new Error("the selection differs from the preregistered changes.json; nothing was overwritten");
console.log(JSON.stringify({ candidates: changes.length, eligible: eligible.length, chosen: chosen.length, bySource: Object.fromEntries([...new Set(chosen.map((c) => c.source))].map((s) => [s, chosen.filter((c) => c.source === s).length])) }));
