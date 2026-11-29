/**
 * Gate-B-style measurement with the compact edit actions, against two baselines:
 *  - sr:   the original strong search-and-replace (the frozen Gate B comparison)
 *  - sr2:  search-and-replace given the SAME compact operations, scoped to the file instead of a handle
 * `bun run b2 -- --changes <changes.json> --out <report.json> [--all]`
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countTokens } from "gpt-tokenizer/encoding/o200k_base";
import { GATES } from "@repo/config";
import { convertFile, hunkRegions, printProgram, strongSearchReplace } from "@repo/actions";
import type { Change } from "./m4-select.ts";

const flag = (n: string) => process.argv[process.argv.indexOf(`--${n}`) + 1]!;
const data = JSON.parse(readFileSync(flag("changes"), "utf8")) as { all: Change[]; chosen: string[] };
const scratch = mkdtempSync(join(tmpdir(), "patch-"));
const patchOf = (a: string, b: string) => { writeFileSync(join(scratch, "a"), a); writeFileSync(join(scratch, "b"), b); return Bun.spawnSync(["git", "--no-pager", "diff", "--no-index", "-U0", "--no-ext-diff", "--no-textconv", "a", "b"], { cwd: scratch }).stdout.toString(); };
type Row = { id: string; chosen: boolean; ok: boolean; reason: string | undefined; sr: number; sr2: number; actions: number; verbs: string[]; program: string };
const measured: Row[] = [];
const wanted = process.argv.includes("--all") ? data.all : data.chosen.map((id) => data.all.find((c) => c.id === id)!);
for (const c of wanted) {
  const { lexeme } = hunkRegions(c.before, c.after, patchOf(c.before, c.after));
  const sr = countTokens(strongSearchReplace(c.path, c.before, c.after, lexeme).program);
  const handles = await convertFile(c.path, c.before, c.after, lexeme, "handles");
  const file = await convertFile(c.path, c.before, c.after, lexeme, "file");
  // The upgraded baseline may always fall back to the original format.
  const sr2 = file.ok ? Math.min(file.tokens, sr) : sr;
  measured.push({ id: c.id, chosen: data.chosen.includes(c.id), ok: handles.ok, reason: handles.reason, sr, sr2, actions: handles.ok ? handles.tokens : 0, verbs: handles.program ? handles.program.actions.map((a) => a.verb) : [], program: handles.program ? printProgram(handles.program) : "" });
}
rmSync(scratch, { recursive: true, force: true });
const summarize = (rows: typeof measured) => {
  const done = rows.filter((r) => r.ok);
  const sum = (k: "sr" | "sr2" | "actions") => done.reduce((s, r) => s + r[k], 0);
  const verbs: Record<string, number> = {};
  for (const r of done) for (const v of r.verbs) verbs[v] = (verbs[v] ?? 0) + 1;
  return { changes: rows.length, reproduced: done.length, tokens: { actions: sum("actions"), searchReplace: sum("sr"), searchReplaceWithSameOps: sum("sr2") }, savingVsSearchReplace: +(1 - sum("actions") / sum("sr")).toFixed(4), savingVsSearchReplaceWithSameOps: +(1 - sum("actions") / sum("sr2")).toFixed(4), verbs, failures: rows.filter((r) => !r.ok).map((r) => `${r.id}: ${r.reason}`) };
};
const chosen = summarize(measured.filter((r) => r.chosen));
const report = { chosen20: { ...chosen, bar: chosen.reproduced >= GATES.B.minReproduced && chosen.savingVsSearchReplace >= GATES.B.minOutputTokenSavingVsSearchReplace ? "meets the Gate B bar" : "below the Gate B bar" }, ...(process.argv.includes("--all") ? { everyCandidate: summarize(measured) } : {}), perChange: measured.filter((r) => r.chosen).map(({ program: _, verbs: __, reason: ___, chosen: ____, ...r }) => r) };
writeFileSync(flag("out"), JSON.stringify(report, null, 1) + "\n");
const { perChange: _p, ...shown } = report;
console.log(JSON.stringify(shown, null, 1));
