import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RATES } from "@repo/config";
import { analyze, e0, findWaste, laterSteps, parseSession } from "../src/index.ts";

const SECRET = "SUPERSECRET_token_value";
let t = 0;
const at = () => new Date(1_700_000_000_000 + t++ * 1000).toISOString();
const use = (id: string, msg: string, name: string, input: object, cacheRead: number, write = 100) => JSON.stringify({ type: "assistant", timestamp: at(), message: { id: msg, usage: { input_tokens: 1, cache_creation_input_tokens: write, cache_read_input_tokens: cacheRead, output_tokens: 20 }, content: [{ type: "tool_use", id, name, input }] } });
const result = (id: string, content: string, isError = false) => JSON.stringify({ type: "user", timestamp: at(), message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }] } });
const body = Array.from({ length: 20 }, (_, i) => `${i + 1}\tconst v${i} = "${SECRET}";`).join("\n");

const log = [
  use("a", "m1", "Read", { file_path: `/x/${SECRET}.ts` }, 1000),
  use("a2", "m1", "Grep", { pattern: SECRET }, 1000), // same message id: one step, usage not doubled
  result("a", body), result("a2", SECRET),
  use("b", "m2", "Read", { file_path: `/x/${SECRET}.ts` }, 1200),
  result("b", body),
  use("c", "m3", "Edit", { file_path: `/x/${SECRET}.ts`, old_string: SECRET }, 1400),
  result("c", `no match for ${SECRET}`, true),
  "{broken " + SECRET,
].join("\n");

test("steps merge by message id and usage is not double counted", () => {
  const s = parseSession(log);
  expect(s.steps).toHaveLength(3);
  expect(s.steps[0]!.calls).toHaveLength(2);
  expect(s.steps[0]!.cacheRead).toBe(1000);
  expect(s.unparsedLines).toBe(1);
});

test("rereads of unchanged lines and failed edits are found once each", () => {
  const found = findWaste(parseSession(log));
  expect(found.map((f) => f.cat).sort()).toEqual(["failedEditRetry", "search", "unchangedReread"]);
});

test("a context reset ends replay credit and forgets earlier reads", () => {
  const reset = [use("a", "m1", "Read", { file_path: "f" }, 9000), result("a", body), use("b", "m2", "Read", { file_path: "f" }, 100), result("b", body)].join("\n");
  const s = parseSession(reset);
  expect(laterSteps(s.steps)).toEqual([0, 0]);
  expect(findWaste(s).filter((f) => f.cat === "unchangedReread")).toHaveLength(0);
});

test("messages copied into a forked session are counted once", () => {
  const seen = new Set<string>();
  expect(parseSession(log, seen).steps).toHaveLength(3);
  expect(parseSession(log, seen).steps).toHaveLength(0);
});

test("E0 dedups content and applies both kill bars", () => {
  const r = e0([parseSession(log)]);
  expect(r.unattributedIsFree.compiledTokens).toBeLessThan(r.toolResultTokens);
  expect(r.verdict).toBe("killed");
});

test("neither the report nor the CLI output contains log content", () => {
  expect(JSON.stringify([analyze([parseSession(log)], RATES.deepseek), e0([parseSession(log)])])).not.toContain("SUPERSECRET");
  const dir = mkdtempSync(join(tmpdir(), "trace-"));
  writeFileSync(join(dir, `${SECRET}.jsonl`), log);
  const run = Bun.spawnSync(["bun", join(import.meta.dir, "../src/cli.ts"), "--dir", dir]);
  rmSync(dir, { recursive: true, force: true });
  expect(run.exitCode).toBe(0);
  expect(run.stdout.toString() + run.stderr.toString()).not.toContain("SUPERSECRET");
});

test("attribution charges injected text once per distinct line and can kill E0", () => {
  const attach = (uuid: string, type: string, extra: object) => JSON.stringify({ type: "attachment", uuid, timestamp: at(), attachment: { type, ...extra } });
  const boiler = Array.from({ length: 400 }, (_, i) => `tool rule ${i} ${SECRET}`).join("\n");
  const withInjected = [attach("u1", "prompt_snapshot", { systemPrompt: [boiler], tools: [{ name: "x", description: "d" }] }), attach("u1", "prompt_snapshot", { systemPrompt: ["copied by a fork"] }), attach("u2", "skill_listing", { content: boiler, names: ["ignored"] }), attach("u3", "hook_success", { content: "ui only" }), log].join("\n");
  const session = parseSession(withInjected);
  expect(session.injected).toHaveLength(2);
  const r = e0([session]).attribution;
  expect(r.uniqueInjectedTokensByLine).toBeLessThan(r.injectedTokensWithRepeats * 0.6);
  expect(r.verdict).toBe("killed");
  expect(JSON.stringify(r)).not.toContain("SUPERSECRET");
});

test("records after the cutoff are ignored", () => {
  expect(parseSession(log, new Set(), 0).steps).toHaveLength(0);
});
