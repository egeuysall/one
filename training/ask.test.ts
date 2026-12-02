import { expect, test } from "bun:test";
import { bind, otherNames, paramsOf, renameBack, wordsOf } from "./ask.ts";

test("other input names, and the real ones back", () => {
  const asked = otherNames("export function square(n: number): number {");
  expect(asked.head).toBe("export function square(x: number): number {");
  expect(renameBack(`${asked.head}\n  return x * x + Math.x\n}`, asked.names)).toBe("export function square(n: number): number {\n  return n * n + Math.x\n}");
  // The code already uses the real name for something else.
  expect(renameBack(`${asked.head}\n  const n = 1\n  return x * n\n}`, asked.names)).toBeNull();
  const two = otherNames("export function max(a: number, b: number): number {");
  expect(paramsOf(two.head).map((p) => p.name)).toEqual(["x", "y"]);
  expect(otherNames("export function f(x: number, y: number): number {").names).toEqual([]);
});

test("binds names that were never declared, and leaves properties and locals alone", () => {
  const code = "export function negate(n: number): number {\n  const c = 1\n  return -a * c + Math.a\n}";
  expect(bind(code, ["n"])).toEqual(["export function negate(n: number): number {\n  const c = 1\n  return -n * c + Math.a\n}"]);
  expect(bind("export function f(n: number) { return n }", ["n"])).toEqual([]);
});

test("a name in words", () => expect(wordsOf("isPositive")).toBe("is positive"));
