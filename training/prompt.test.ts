// Prompt lines, with a stand-in for the model. Parts that run code use the offline sandbox, so they need
// SANDBOX_TEST_IMAGE. The small temporary projects are left for the system to clean up.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxRunner } from "../packages/harness/src/agent.ts";
import { Memory } from "../packages/harness/src/memory.ts";
import type { solve } from "./agent.ts";
import { Pilot, type PilotOptions } from "./pilot.ts";
import { looksLikeLine, merge, parseLine, readSaved, renderSpec, stubFor, type Line } from "./prompt.ts";

const temp = () => mkdtempSync(join(tmpdir(), "acts-prompt-"));
const line = (text: string) => parseLine(text) as Line;
const image = process.env.SANDBOX_TEST_IMAGE;
const answer = (code: string | null): typeof solve => async () => ({ code, tried: 20, tested: 1, passing: code ? 1 : 0, best: 0, alreadyPasses: false, seconds: 0 });
const make = (dir: string, extra: Partial<PilotOptions> = {}) => new Pilot({ root: dir, memory: new Memory(dir, temp()), run: sandboxRunner(image!), propose: async () => [], load: async () => [], score: async (_d, _f, v) => v.map(() => ({ ok: false, pass: 0, fail: 1 })), ...extra });

describe("lines", () => {
  test("reads values, throws, and arrows inside strings", () => {
    expect(line("total([1,2]) => 3;").text).toBe("total([1, 2]) => 3");
    expect(line('arrow("a => b") => "=>"').expected).toBe('"=>"');
    expect(line('parse("x") throws').expected).toBeNull();
    expect(line("pick({ a: -1, b: [null, true] }) => undefined").args).toEqual(["{ a: -1, b: [null, true] }"]);
  });
  test("refuses anything that could run code", () => {
    for (const bad of ["f(process.exit()) => 1", "f(1) => fetch('x')", "f(`${x}`) => 1", "f(...[1]) => 1", "f({ __proto__: 1 }) => 1", "f({ ...a }) => 1", "f(() => 1) => 2", "a.b(1) => 2", "f(1) => 1); process.exit(", "f(x) => 1"]) {
      expect("problem" in parseLine(bad)).toBe(true);
    }
    expect(looksLikeLine("rename a b")).toBe(false);
    expect(looksLikeLine("write a.ts function f(): void { ;; 1 => 1")).toBe(false);
  });
  test("contradictions, replacements and the saved file", () => {
    expect("problem" in merge([], [line("f(1) => 2"), line("f(1) => 3")])).toBe(true);
    const next = merge([line("f(1) => 2"), line("f(2) => 4")], [line("f(1) => 9")]) as { lines: Line[]; replaced: string[] };
    expect(next.replaced).toEqual(["f(1) => 2"]);
    const spec = renderSpec(next.lines, new Map([["f", { file: "src/a.ts", isAsync: false }]]));
    expect((readSaved(spec) as Line[]).map((l) => l.text)).toEqual(["f(2) => 4", "f(1) => 9"]);
    expect("problem" in (readSaved(`${spec}it("mine", () => {});\n`) as { problem: string })).toBe(true);
  });
  test("infers a signature from the values", () => {
    expect(stubFor("receipt", [line('receipt([2, 3]) => "$5.00"'), line('receipt([]) => "$0.00"')]).head).toBe("export function receipt(values: number[]): string {");
    expect(stubFor("square", [line("square(3) => 9")]).head).toBe("export function square(n: number): number {");
    expect(stubFor("first", [line("first([1], 2) => 1"), line("first([]) => undefined")]).head).toBe("export function first(a: number[], b?: number): number | undefined {");
  });
});

describe.skipIf(!image)("agent (needs the sandbox)", () => {
  const lines = "double(2) => 4\ndouble(5) => 10\ndouble(0) => 0";
  const body = "export function double(a: number): number {\n  return a * 2;\n}";

  test("creates a missing function with no file named, and remembers the lines", async () => {
    const pilot = make(temp(), { solve: answer(body) });
    const turn = await pilot.send(lines);
    expect(turn.answer).toContain("new: export function double(n: number): number in one.ts");
    expect(turn.status).toBe("done");
    expect(turn.changes.map((c) => c.path)).toEqual(["one.test.ts", "one.ts"]);
    expect(turn.newTypeErrors).toEqual([]);
    pilot.resolve(true);
    const again = await pilot.send("double(2) => 4");
    expect(again.answer).toContain("already true");
    expect(again.changes).toEqual([]);
  }, 60_000);

  test("changes nothing when it cannot make the lines true", async () => {
    const dir = temp();
    const turn = await make(dir, { solve: answer(null) }).send(lines);
    expect(turn.status).toBe("failed");
    expect(turn.changes).toEqual([]);
    expect(existsSync(join(dir, "one.ts"))).toBe(false);
  }, 60_000);

  test("will not break an earlier line", async () => {
    const dir = temp();
    writeFileSync(join(dir, "price.ts"), "const cents = (n: number) => n.toFixed(2);\nexport const label = (n: number) => `$${cents(n)}`;\n");
    const pilot = make(dir);
    await pilot.send('label(2) => "$2.00"');
    pilot.resolve(true);
    const clash = await pilot.send('label(3) => "$3"');
    expect(clash.status).toBe("failed");
    expect(clash.changes).toEqual([]);
    expect(readFileSync(join(dir, "one.test.ts"), "utf8")).toContain("$2.00");
  }, 60_000);

  test("asks which file when a name is in two", async () => {
    const dir = temp();
    writeFileSync(join(dir, "a.ts"), "export const one = () => 1;\n");
    writeFileSync(join(dir, "b.ts"), "export const one = () => 2;\n");
    const pilot = make(dir);
    expect((await pilot.send("one() => 2")).answer).toContain("use 2   b.ts");
    const turn = await pilot.send("use 2");
    expect(turn.status).toBe("done");
    expect(turn.changes[0]!.after).toContain('from "./b.ts"');
    pilot.dispose();
  }, 60_000);
});

describe.skipIf(!image)("no inputs (needs the sandbox)", () => {
  test("returns the value from the line without asking the model", async () => {
    const root = mkdtempSync(join(tmpdir(), "acts-noinput-"));
    const pilot = new Pilot({ root, memory: new Memory(root, mkdtempSync(join(tmpdir(), "acts-mem-"))), run: sandboxRunner(image!), solve: async () => { throw new Error("the model was asked"); } });
    const turn = await pilot.send('helloWorld() => "Hello world"');
    expect(turn.status).toBe("done");
    expect(turn.changes.find((c) => c.path === "one.ts")?.after).toContain('return "Hello world";');
    pilot.dispose();
  }, 60_000);
});

import { specFile } from "./prompt.ts";
test("a project that already saves its lines in an older file keeps that file; a new one gets one.test.ts", () => {
  const has = (...files: string[]) => ({ exists: (p: string) => files.includes(p) });
  expect(specFile(has())).toBe("one.test.ts");
  expect(specFile(has("acts.test.ts"))).toBe("acts.test.ts");
  expect(specFile(has("vyke.test.ts"))).toBe("vyke.test.ts");
  expect(specFile(has("acts.test.ts", "vyke.test.ts"))).toBe("vyke.test.ts");
  expect(specFile(has("acts.test.ts", "one.test.ts"))).toBe("one.test.ts");
});
