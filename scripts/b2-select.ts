/** Applies the B2 preregistration to a local clone. */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { GATES } from "@repo/config";
import { isSourcePath } from "@repo/ts";
import type { Change } from "./m4-select.ts";

const root = join(import.meta.dir, "..");
const clone = join(root, ".work/hono");
const git = (...a: string[]) => { const r = Bun.spawnSync(["git", "--no-pager", "-c", "core.quotePath=false", ...a], { cwd: clone, stdin: "ignore", maxBuffer: 1 << 28 }); if (r.exitCode) throw new Error(`git ${a[0]} failed`); return r.stdout.toString(); };
const pool: Change[] = [];
for (const sha of git("log", "--no-merges", "--format=%H").trim().split("\n")) {
  if (pool.length >= 400) break;
  for (const row of git("diff-tree", "-r", "--no-commit-id", "--name-status", "--no-renames", sha).trim().split("\n")) {
    const [kind, path] = row.split("\t") as [string, string];
    if (pool.length >= 400 || kind !== "M" || !isSourcePath(path)) continue;
    const patch = git("diff", "-U0", "--no-ext-diff", "--no-textconv", `${sha}^`, sha, "--", path);
    let modifying = 0, total = 0;
    for (const m of patch.matchAll(/^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/gm)) { const o = Number(m[1] ?? 1), n = Number(m[2] ?? 1); total += o + n; if (o > 0) modifying += o + n; }
    if (!total || total > 300 || modifying / total < GATES.B.minModifiedLineShare) continue;
    const before = git("show", `${sha}^:${path}`), after = git("show", `${sha}:${path}`);
    if (before.length > 100_000 || after.length > 100_000) continue;
    pool.push({ id: `${sha.slice(0, 10)}:${path}`, source: sha.slice(0, 10), path, before, after, modifiedShare: modifying / total });
  }
}
const order = (c: Change) => createHash("sha256").update(c.id).digest("hex");
const hundred = [...pool].sort((a, b) => order(a).localeCompare(order(b))).slice(0, 100);
const out = join(root, ".work/b2");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "first20.json"), JSON.stringify({ all: hundred, chosen: hundred.slice(0, 20).map((c) => c.id) }));
writeFileSync(join(out, "hundred.json"), JSON.stringify({ all: hundred, chosen: hundred.map((c) => c.id) }));
const manifest = join(root, "experiments/2026-11-27-b2-compact-edits/changes.json");
mkdirSync(dirname(manifest), { recursive: true });
writeFileSync(manifest, JSON.stringify({ head: git("rev-parse", "HEAD").trim(), pool: pool.length, hundred: hundred.map((c) => c.id) }, null, 1) + "\n");
console.log({ pool: pool.length, selected: hundred.length, head: git("rev-parse", "--short", "HEAD").trim() });
