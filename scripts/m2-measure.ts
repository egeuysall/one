/** Repo map on a clean kaibo clone: build time, layer token sizes, incremental == full, and E0b fan-out. */
import { rmSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { countTokens } from "gpt-tokenizer/encoding/o200k_base";
import { RepoMap } from "@repo/schema";
import { isSourcePath } from "@repo/ts";
import { buildMap, fileView, interfaceHashes, overview, packageView, symbolView, toRepoMap, updateMap } from "@repo/map";

const root = join(import.meta.dir, "../.work/kaibo");
const git = (...args: string[]) => { const r = Bun.spawnSync(["git", "--no-pager", ...args], { cwd: root }); if (r.exitCode) throw new Error(r.stderr.toString().slice(0, 200)); return r.stdout.toString(); };
const stats = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return { n: s.length, median: s[Math.floor(s.length / 2)] ?? 0, max: s.at(-1) ?? 0, total: s.reduce((a, b) => a + b, 0) }; };

git("checkout", "-q", "-f", "HEAD");
let t = performance.now();
let state = buildMap(root);
const buildMs = performance.now() - t;
const map = RepoMap.parse(toRepoMap(state));
const files = map.nodes.filter((n) => n.kind === "file");
const symbols = map.nodes.filter((n) => n.kind === "symbol");
console.log(JSON.stringify({ buildMs: Math.round(buildMs), files: files.length, symbols: symbols.length, edges: map.edges.length, unseen: map.unseen.length }));
console.log("L0", countTokens(overview(map)));
console.log("L1", stats(map.nodes.filter((n) => n.kind === "package").map((p) => countTokens(packageView(map, p.id)))));
console.log("L2", stats(files.map((f) => countTokens(fileView(map, f.name)))));
console.log("L3", stats(symbols.map((s) => countTokens(symbolView(map, s.id, root)))));
const sources = await Promise.all(files.map(async (f) => countTokens(await Bun.file(join(root, f.name)).text())));
console.log("raw source files", stats(sources));

const head = git("rev-parse", "HEAD").trim();
for (const sha of ["f12e6fb", "02aae79", "03435c2", "e21cc44", "4f60e3d"]) {
  git("checkout", "-q", "-f", `${sha}^`);
  state = buildMap(root);
  const oldHashes = interfaceHashes(state.facts.values());
  const changed = git("diff", "--name-only", "--no-renames", `${sha}^`, sha).trim().split("\n");
  for (const f of changed.filter((f) => isSourcePath(f) || /(tsconfig[^/]*|package)\.json$/.test(f))) {
    const shown = Bun.spawnSync(["git", "show", `${sha}:${f}`], { cwd: root });
    if (shown.exitCode) rmSync(join(root, f), { force: true }); else { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), shown.stdout); }
  }
  t = performance.now();
  const update = updateMap(state, changed);
  const updateMs = performance.now() - t;
  const equal = Bun.deepEquals(toRepoMap(update.state), toRepoMap(buildMap(root)), true);
  const newHashes = interfaceHashes(update.state.facts.values());
  const changedSymbols = [...newHashes].filter(([id, h]) => oldHashes.has(id) && oldHashes.get(id) !== h).map(([id]) => id);
  const editedFiles = new Set(changed);
  console.log(JSON.stringify({ commit: sha, equal, full: update.full, recomputedFiles: update.recomputed.length, updateMs: Math.round(updateMs), symbols: oldHashes.size,
    interfaceChanged: changedSymbols.length, interfaceChangedInUneditedFiles: changedSymbols.filter((id) => !editedFiles.has(id.slice(4).split("#")[0]!)).length }));
  git("clean", "-q", "-fd", "-e", "node_modules");
}
git("checkout", "-q", "-f", head);
