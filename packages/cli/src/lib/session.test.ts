import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scan } from "../../../../training/agent.ts";
import { choose, save, type Chosen } from "./session.ts";

const project = () => {
  const dir = mkdtempSync(join(tmpdir(), "session-test-"));
  writeFileSync(join(dir, "a.ts"), "export function isEven(n: number): boolean {\n}\nexport function max(a: number, b: number): number { return a; }\n");
  return dir;
};

test("picks by number, name or a sentence naming one function", () => {
  const dir = project(), targets = scan(dir);
  for (const input of ["1", "isEven", "please finish isEven for me"]) expect((choose(dir, targets, input) as Chosen).target.name).toBe("isEven");
  expect(choose(dir, targets, "make the even checker work")).toHaveProperty("problem");
  expect(choose(dir, targets, "isEven and max")).toHaveProperty("problem");
});

test("a new function reaches disk only on save, and not over a changed file", () => {
  const dir = project();
  const chosen = choose(dir, [], "function half(n: number): number { // half of n") as Chosen;
  expect(chosen.target).toMatchObject({ file: "one.ts", name: "half", stub: true, doc: "half of n" });
  expect(chosen.disk).toBeNull();
  save(dir, chosen, "export function half(n: number): number { return n / 2; }");
  expect(readFileSync(join(dir, "one.ts"), "utf8")).toBe("/** half of n */\nexport function half(n: number): number { return n / 2; }\n");
  expect(() => save(dir, chosen, "export function half(n: number): number { return 0; }")).toThrow("changed while");
});
