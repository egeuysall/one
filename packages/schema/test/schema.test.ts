import { describe, expect, test } from "bun:test";
import { ActionError, Program, RelPath, Result, TraceReport } from "../src/index.ts";

describe("action program", () => {
  test("accepts a valid program", () => {
    expect(Program.safeParse({ wip: false, actions: [{ verb: "set", target: "@31", value: { type: "string", value: "px-6" } }] }).success).toBe(true);
  });
  test.each([
    ["unknown verb", { verb: "exec", cmd: "ls" }],
    ["extra key", { verb: "check", targets: [], shell: "ls" }],
    ["line number as handle", { verb: "open", targets: ["42"] }],
    ["zero handle", { verb: "open", targets: ["@0"] }],
    ["shell as run name", { verb: "run", name: "test; rm -rf /", args: [] }],
    ["traversal create", { verb: "create", path: "a/../../x.ts", code: "" }],
    ["absolute create", { verb: "create", path: "/etc/x", code: "" }],
  ])("rejects %s", (_name, action) => {
    expect(Program.safeParse({ wip: false, actions: [action] }).success).toBe(false);
  });
  test("rejects an empty program", () => {
    expect(Program.safeParse({ wip: false, actions: [] }).success).toBe(false);
  });
});

test("relative path allows dots inside names", () => {
  expect(RelPath.safeParse("a/..b/c.ts").success).toBe(true);
});

test("errors are capped and a rollback needs a reason", () => {
  expect(ActionError.safeParse({ code: "syntax", actionIndex: 0, message: "x".repeat(201) }).success).toBe(false);
  expect(Result.safeParse({ status: "rolledBack", errors: [] }).success).toBe(false);
});

test("trace report has no place for free text", () => {
  const row = { category: "search", measurability: "heuristic", costShare: 0.1, timeShare: null, ceilingSaving: 0.1, realisticSaving: 0.03, handCheckPrecision: 0.9 };
  const report = { source: "codex", sessions: 1, steps: 1, rows: [row] };
  expect(TraceReport.safeParse(report).success).toBe(true);
  expect(TraceReport.safeParse({ ...report, rows: [{ ...row, sample: "secret" }] }).success).toBe(false);
});
