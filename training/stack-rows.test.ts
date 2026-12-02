import { expect, test } from "bun:test";
import { excludedRepo, pairsOf } from "./stack-rows.ts";

test("keeps a short doc comment and splits at the opening brace", () => {
  const [pair] = pairsOf('/**\n * Adds two numbers.\n * @param a first\n */\nexport function plus(a: number, b: number): number {\n  return a + b;\n}\n');
  expect(pair).toMatchObject({ name: "plus", before: "/** Adds two numbers. */\n" });
  expect(pair!.head).toBe("export function plus(a: number, b: number): number {");
  expect(pair!.body.trim()).toBe("return a + b;\n}");
});

test("leaves out evaluation repos, yardstick names, stubs and broken files", () => {
  expect(excludedRepo("honojs/hono")).toBe(true);
  expect(excludedRepo("someone/kaibo")).toBe(true);
  expect(excludedRepo("someone/honolulu")).toBe(false);
  expect(pairsOf("export function triple(n: number): number {\n  return n * 3;\n}\n")).toEqual([]);
  expect(pairsOf("export function later(n: number): number {\n  throw new Error('not implemented');\n}\n")).toEqual([]);
  expect(pairsOf("export function broken(n: number): number {\n  return n +* ;\n}\n")).toEqual([]);
});
