// The controller with a stand-in for the model and the sandbox, so no weights or Docker are needed.
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Runner } from "../packages/harness/src/agent.ts";
import { Memory } from "../packages/harness/src/memory.ts";
import { counts, Pilot, type Proposer, type Scorer } from "./pilot.ts";

const made: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), "acts-pilot-")); made.push(d); return d; };
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

const A = "export function add(a: number, b: number): number {\n  return a - b;\n}\n";
const B = "export function isAdult(age: number): boolean {\n  return age > 18;\n}\n";
function project() {
  const dir = temp();
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/a.ts"), A);
  writeFileSync(join(dir, "src/b.ts"), B);
  writeFileSync(join(dir, "src/x.test.ts"), 'import { test } from "bun:test";\nimport { add } from "./a.ts";\nimport { isAdult } from "./b.ts";\ntest("add", () => { add(1, 2); isAdult(18); });\n');
  return dir;
}
/** Two "tests": one passes when add adds, one when 18 counts as adult. */
const grade = (dir: string, file?: string, version?: string) => {
  const text = (path: string) => (path === file ? version! : readFileSync(join(dir, path), "utf8"));
  const pass = Number(text("src/a.ts").includes("a + b")) + Number(text("src/b.ts").includes(">="));
  return { ok: pass === 2, pass, fail: 2 - pass };
};
const run: Runner = async (dir) => { const g = grade(dir); return { ok: g.ok, output: ` ${g.pass} pass\n ${g.fail} fail` }; };
const score: Scorer = async (dir, file, versions) => versions.map((v) => grade(dir, file, v));
const propose: Proposer = async (fn) => [fn.text.replace("a - b", "a + b"), fn.text.replace("age > 18", "age >= 18"), fn.text];
const make = (dir: string, p: Proposer = propose) => new Pilot({ root: dir, memory: new Memory(dir, temp()), run, score, propose: p, load: async () => [] });

test("reads bun's counts", () => expect(counts(" 3 pass\n 1 fail\n")).toEqual({ pass: 3, fail: 1 }));

test("fix repairs two files, verifies with a real run, and writes only after yes", async () => {
  const dir = project();
  const pilot = make(dir);
  const turn = await pilot.send("fix");
  expect(turn.status).toBe("done");
  expect(turn.changes.map((c) => c.path)).toEqual(["src/a.ts", "src/b.ts"]);
  expect(turn.commands.at(-1)).toEqual({ command: "bun test", ok: true, current: true });
  expect(readFileSync(join(dir, "src/a.ts"), "utf8")).toBe(A);
  pilot.resolve(true);
  expect(readFileSync(join(dir, "src/b.ts"), "utf8")).toContain(">=");
  expect(pilot.options.memory.turns.at(-1)).toMatchObject({ request: "fix", answer: "done", applied: true });
});

test("a model with no answer changes nothing and says so", async () => {
  const turn = await make(project(), async (fn) => [fn.text]).send("fix");
  expect(turn.status).toBe("failed");
  expect(turn.changes).toEqual([]);
  expect(turn.answer).toContain("could not fix anything");
});

test("a partial fix is reported as unfinished", async () => {
  const pilot = make(project(), async (fn) => [fn.text.replace("a - b", "a + b")]);
  const turn = await pilot.send("fix");
  expect(turn.status).toBe("failed");
  expect(turn.answer).toContain("tests: 1 failing");
  expect(turn.changes.map((c) => c.path)).toEqual(["src/a.ts"]);
  pilot.dispose();
});

test("rename reaches every file, and english is refused", async () => {
  const pilot = make(project());
  const turn = await pilot.send("rename add sum");
  expect(turn.changes.map((c) => c.path)).toEqual(["src/a.ts", "src/x.test.ts"]);
  expect(turn.changes[1]!.after).toContain('import { sum } from "./a.ts"');
  expect(turn.newTypeErrors).toEqual([]);
  pilot.resolve(false);
  expect((await pilot.send("rename nothing x")).answer).toContain("no top-level");
  expect((await pilot.send("rename add isAdult")).answer).toContain("already exists");
});

test("a command word before something that is not a file is english, and a skill makes the whole request english", async () => {
  const seen: string[] = [];
  const director = { name: "fake", model: "fake", generate: async (r: { instructions?: string; messages: { content: string }[] }) => { seen.push(`${r.instructions ?? ""}\n${r.messages.map((m) => m.content).join("\n")}`); return { text: "ok, what should it check?", toolCalls: [] }; } };
  const pilot = new Pilot({ root: project(), memory: new Memory(project(), temp()), run, score, propose, load: async () => [], director });
  const first = await pilot.send("check this");
  expect(first.answer).toBe("ok, what should it check?");
  expect(first.answer).not.toContain("no file");
  const second = await pilot.send("fix whatever is wrong with the cart");
  expect(second.answer).toBe("ok, what should it check?");
  expect(seen).toHaveLength(2);
  // A real file still works as a command.
  expect((await pilot.send("read src/a.ts")).answer).toContain("export function add");
  expect(seen).toHaveLength(2);
  // With a skill attached, even `read` is a request for the director.
  const skill = { name: "tiny", description: "", body: "plan tiny", from: "" };
  await pilot.send("read the docs", { skills: [skill] });
  expect(seen).toHaveLength(3);
  expect(seen[2]).toContain("plan tiny");
  pilot.dispose();
});

test("the director sees the project's notes and recent requests, and stops seeing them once they are forgotten", async () => {
  const seen: string[] = [];
  const director = { name: "fake", model: "fake", generate: async (r: { instructions?: string; messages: { content: string }[] }) => { seen.push(`${r.instructions ?? ""}\n${r.messages.map((m) => m.content).join("\n")}`); return { text: "ok", toolCalls: [] }; } };
  const dir = project();
  const memory = new Memory(dir, temp());
  memory.remember("we use bun, not npm");
  memory.record({ request: "make a tax helper", answer: "done", files: ["src/tax.ts"], applied: true });
  const pilot = new Pilot({ root: dir, memory, run, score, propose, load: async () => [], director });
  await pilot.send("add a function that doubles a number");
  expect(seen[0]).toContain("we use bun, not npm");
  expect(seen[0]).toContain("make a tax helper (written) [src/tax.ts]");
  memory.forget();
  memory.clearTurns();
  await pilot.send("add another one");
  expect(seen[1]).not.toContain("we use bun");
  expect(seen[1]).not.toContain("make a tax helper");
  expect(seen[1]).not.toContain("doubles a number");
  pilot.dispose();
});

test("english goes to the director, which only plans", async () => {
  const asked: string[] = [];
  const director = { name: "fake", model: "fake", generate: async (r: { messages: { content: string }[] }) => { asked.push(r.messages.map((m) => m.content).join("\n")); return { text: "Sure. What should it do with the number?", toolCalls: [] }; } };
  const pilot = new Pilot({ root: project(), memory: new Memory(project(), temp()), run, score, propose, load: async () => [], director });
  const turn = await pilot.send("please add a function that doubles a number");
  expect(asked.length).toBe(1);
  expect(asked[0]).toContain("doubles a number");
  // Nothing to build and the director spoke: its words are the answer, not a complaint.
  expect(turn.answer).toBe("Sure. What should it do with the number?");
  expect(turn.status).toBe("done");
  pilot.dispose();
});

test("looking and notes", async () => {
  const pilot = make(project());
  expect((await pilot.send("search age > 18")).answer).toContain("src/b.ts:2");
  expect((await pilot.send("read src/a.ts")).answer).toContain("a - b");
  expect((await pilot.send("read .env")).status).toBe("failed");
  await pilot.send("note uses bun");
  expect(pilot.options.memory.notes).toEqual(["uses bun"]);
});

test("with no tests or file names, finds a renamed function and a typo and fixes every use", async () => {
  const dir = temp();
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/cart.ts"), "export function cartTotal(prices: number[]): number {\n  let sum = 0;\n  for (const price of prices) sum += prise;\n  return sum;\n}\n");
  writeFileSync(join(dir, "src/receipt.ts"), 'import { cartTotl } from "./cart.ts";\nexport const receipt = (prices: number[]) => cartTotl(prices);\n');
  const pilot = make(dir, async () => []);
  const turn = await pilot.send("");
  expect(turn.status).toBe("done");
  expect(turn.changes.map((c) => c.path)).toEqual(["src/cart.ts", "src/receipt.ts"]);
  expect(turn.changes[0]!.after).toContain("sum += price;");
  expect(turn.changes[1]!.after).not.toContain("cartTotl");
  expect(turn.answer).toContain("cannot be seen");
  pilot.dispose();
});

test("never silences an error, and reports what it cannot know", async () => {
  const dir = temp();
  writeFileSync(join(dir, "a.ts"), 'export const n: number = "five";\nexport function later(): number {\n  throw new Error("not implemented");\n}\n');
  const turn = await make(dir, async () => []).send("fix");
  expect(turn.status).toBe("failed");
  expect(turn.changes).toEqual([]);
  expect(turn.answer).toContain("is unfinished and has no test");
  expect(turn.answer).toContain("not assignable");
});
