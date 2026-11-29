/** B0: output-token estimate on real kaibo edits. See experiments/2026-11-27-b0-token-savings/prereg.md */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { countTokens } from "gpt-tokenizer/encoding/o200k_base";
import { applyRegions, hunkRegions, strongSearchReplace, type Region } from "../packages/actions/src/diff.ts";

const COMMITS = ["f12e6fb", "02aae79", "03435c2", "e21cc44", "4f60e3d"];
const HANDLE = "@123";
const root = join(import.meta.dir, "..");
const clone = join(root, ".work/kaibo");

function git(args: string[], cwd = clone): string {
  const r = Bun.spawnSync(["git", "--no-pager", "-c", "core.quotePath=false", ...args], { cwd, stdin: "ignore" });
  if (r.exitCode !== 0) throw new Error(`git ${args[0]}: ${r.stderr.toString().slice(0, 300)}`);
  return r.stdout.toString();
}
if (!existsSync(clone)) git(["clone", "--quiet", "--no-hardlinks", join(homedir(), "Developer/kaibo"), clone], root);

const block = (code: string) => `<<~\n${code.replace(/\n$/, "")}\n~`;
function pointerEdit(r: Region): string {
  if (r.text === "") return `delete ${HANDLE}\n`;
  if (r.start === r.end) return `insert after ${HANDLE} ${block(r.text)}\n`;
  const asBlock = `set ${HANDLE} ${block(r.text)}\n`;
  const quoted = `set ${HANDLE} ${JSON.stringify(r.text)}\n`;
  return !r.text.includes("\n") && countTokens(quoted) < countTokens(asBlock) ? quoted : asBlock;
}

const ARMS = ["rewrite", "sr", "line", "floor"] as const;
type Totals = Record<(typeof ARMS)[number], number> & { files: number; added: number };
const zero = (): Totals => ({ rewrite: 0, sr: 0, line: 0, floor: 0, files: 0, added: 0 });
const rows: [string, Totals][] = [];

for (const sha of COMMITS) {
  const t = zero();
  const status = git(["diff", "--name-status", "-M", `${sha}^`, sha, "--", "*.ts", "*.tsx"]).trim();
  for (const row of status ? status.split("\n") : []) {
    const [kind, first, second] = row.split("\t") as [string, string, string?];
    const path = second ?? first;
    if (path.includes("_generated") || kind === "D") continue;
    if (kind === "A") { t.added += countTokens(`create "${path}" ${block(git(["show", `${sha}:${path}`]))}\n`); continue; }
    const before = git(["show", `${sha}^:${first}`]);
    const after = git(["show", `${sha}:${path}`]);
    if (before === after) continue;
    t.files++;
    const patch = git(["diff", "-U0", "-M", "--no-ext-diff", "--no-textconv", `${sha}^:${first}`, `${sha}:${path}`]);
    const { line: lineRegions, lexeme: lexRegions } = hunkRegions(before, after, patch);
    for (const [name, regions] of [["line", lineRegions], ["floor", lexRegions]] as const)
      if (applyRegions(before, regions) !== after) throw new Error(`${name} regions do not reproduce ${sha}:${path}`);
    const sr = strongSearchReplace(path, before, after, lexRegions);

    t.rewrite += countTokens(`create "${path}" ${block(after)}\n`);
    t.sr += countTokens(sr.program);
    t.line += countTokens(lineRegions.map((r) => {
      if (r.text === "") return `delete ${HANDLE}\n`;
      return `${r.start === r.end ? "insert after" : "replace"} ${HANDLE} ${block(r.text)}\n`;
    }).join(""));
    t.floor += countTokens(lexRegions.map(pointerEdit).join(""));
  }
  rows.push([sha, t]);
}

const total = rows.reduce((sum, [, t]) => { for (const k of Object.keys(sum) as (keyof Totals)[]) sum[k] += t[k]; return sum; }, zero());
const pct = (x: number, base: number) => (base === 0 ? "n/a" : `${((1 - x / base) * 100).toFixed(1)}%`);
console.log("commit   files rewrite    sr  line floor | saving vs sr: line  floor | added-file tokens");
for (const [name, t] of [...rows, ["TOTAL", total] as const])
  console.log(`${name.padEnd(8)} ${String(t.files).padStart(5)} ${ARMS.map((k) => String(t[k]).padStart(k === "rewrite" ? 7 : 5)).join(" ")} | ${pct(t.line, t.sr).padStart(17)} ${pct(t.floor, t.sr).padStart(6)} | ${t.added}`);
console.log(`\nIncluding added files: line ${pct(total.line + total.added, total.sr + total.added)}, floor ${pct(total.floor + total.added, total.sr + total.added)}`);
const big = rows.reduce((m, r) => (r[1].sr - r[1].floor > m[1].sr - m[1].floor ? r : m));
console.log(`Sensitivity, without largest-saving commit ${big[0]}: line ${pct(total.line - big[1].line, total.sr - big[1].sr)}, floor ${pct(total.floor - big[1].floor, total.sr - big[1].sr)}`);
