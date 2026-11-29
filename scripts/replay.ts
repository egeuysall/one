/** `bun run replay`: Gate B. Converts each preregistered change to actions, runs them, compares bytes and tokens. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countTokens } from "gpt-tokenizer/encoding/o200k_base";
import { GATES } from "@repo/config";
import { block, convertFile, hunkRegions, printAction, strongSearchReplace } from "@repo/actions";
import { itemsOf } from "@repo/pointers";
import type { Change } from "./m4-select.ts";

const root = join(import.meta.dir, "..");
const data = JSON.parse(await Bun.file(join(root, ".work/replay/changes.json")).text()) as { all: Change[]; chosen: string[] };
const scratch = mkdtempSync(join(tmpdir(), "patch-"));
function patchOf(a: string, b: string): string {
  writeFileSync(join(scratch, "a"), a);
  writeFileSync(join(scratch, "b"), b);
  return Bun.spawnSync(["git", "--no-pager", "diff", "--no-index", "-U0", "--no-ext-diff", "--no-textconv", "a", "b"], { cwd: scratch }).stdout.toString();
}

async function measure(c: Change) {
  const { lexeme } = hunkRegions(c.before, c.after, patchOf(c.before, c.after));
  const sr = countTokens(strongSearchReplace(c.path, c.before, c.after, lexeme).program);
  const conversion = await convertFile(c.path, c.before, c.after, lexeme, "handles", "gate-b");
  const items = itemsOf(c.path, c.before).items;
  return {
    id: c.id, ok: conversion.ok, reason: conversion.reason, sr,
    rewrite: countTokens(`create "${c.path}" ${block(c.after)}\n`),
    actions: conversion.ok ? conversion.tokens : 0, fileSub: conversion.fileSubTokens, handles: conversion.handles,
    handleListingTokens: items.length * 3, fileTokens: countTokens(c.before),
    program: conversion.program ? `${conversion.program.actions.map((a) => printAction(a, { blockSub: true })).join("\n")}\n` : "",
  };
}

const summarize = (rows: Awaited<ReturnType<typeof measure>>[]) => {
  const done = rows.filter((r) => r.ok);
  const sum = (k: "sr" | "actions" | "rewrite" | "fileSub") => done.reduce((s, r) => s + r[k], 0);
  const savings = done.map((r) => 1 - r.actions / r.sr).sort((a, b) => a - b);
  return { changes: rows.length, reproduced: done.length, tokens: { actions: sum("actions"), searchReplace: sum("sr"), wholeRewrite: sum("rewrite") }, savingVsSearchReplace: +(1 - sum("actions") / sum("sr")).toFixed(4), savingVsRewrite: +(1 - sum("actions") / sum("rewrite")).toFixed(4), medianPerChangeSaving: +(savings[Math.floor(savings.length / 2)] ?? 0).toFixed(4), fileLevelFallbackShare: +(sum("fileSub") / Math.max(1, sum("actions"))).toFixed(4), failures: rows.filter((r) => !r.ok).map((r) => `${r.id}: ${r.reason}`) };
};

const all: Awaited<ReturnType<typeof measure>>[] = [];
for (const c of data.all) all.push(await measure(c));
rmSync(scratch, { recursive: true, force: true });
const chosen = data.chosen.map((id) => all.find((r) => r.id === id)!);
const gate = summarize(chosen);
const passes = gate.reproduced >= GATES.B.minReproduced && gate.savingVsSearchReplace >= GATES.B.minOutputTokenSavingVsSearchReplace;
const report = { gateB: { ...gate, silentPointerErrors: "0 by construction check: every accepted program reproduced bytes exactly; see M3 property tests", verdict: passes ? "pass" : "fail" }, unfiltered: summarize(all),
  handleViewCost: { note: "rough input cost of labelling every item in the edited files, 3 tokens per label", labelTokens: chosen.reduce((s, r) => s + r.handleListingTokens, 0), fileTokens: chosen.reduce((s, r) => s + r.fileTokens, 0) },
  perChange: chosen.map(({ program: _, reason: __, ...r }) => r) };
console.log(JSON.stringify(report, null, 1));
// The recorded report is evidence: this only compares against it and never overwrites it.
const recorded = readFileSync(join(root, "experiments/2026-11-27-m4-gate-b/report.json"), "utf8");
const output = JSON.stringify(report, null, 1) + "\n";
writeFileSync(join(root, ".work/replay/report.json"), output);
console.log(output === recorded ? "reproduces the recorded Gate B report byte for byte" : "DIFFERS from the recorded Gate B report; new output is in .work/replay/report.json");
if (output !== recorded) process.exitCode = 1;
writeFileSync(join(root, ".work/replay/programs.txt"), chosen.map((r) => `### ${r.id}\n${r.program}`).join("\n"));
