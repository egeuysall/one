import { expect, test } from "bun:test";
import ts from "typescript";
import { outsideNames, standalone } from "./standalone.ts";

const outside = (code: string) => outsideNames(ts.createSourceFile("x.ts", code, ts.ScriptTarget.Latest, true).statements[0] as ts.FunctionDeclaration);

test("inputs, locals, destructured names and loop names are the function's own", () => {
  expect(outside("function f(rate: number) { return rate * 2; }")).toEqual([]);
  expect(outside("function f({ a, b: c }: { a: number; b: number }, [d]: number[]) { let t = 0; for (const x of [a, c, d]) t += x; return [t].map((y) => y + a); }")).toEqual([]);
  expect(outside("function f(xs: number[]) { function g(n: number) { return n; } return xs.map(g); }")).toEqual([]);
});

test("helpers, globals and the function's own name come from outside; property and type names do not", () => {
  expect(outside("function f(a: Shape): Other { return helper(a.width) + limit; }")).toEqual(["helper", "limit"]);
  expect(outside("function greeting(text: string) { return greeting(text); }")).toEqual(["greeting"]);
  expect(outside("function f(a: string) { return { key: a }.key.length; }")).toEqual([]);
});

test("keeps a documented function that stands on its own, without what was around it", () => {
  const row = standalone('// src/a.ts\nimport { x } from "y";\n\n/** Adds the prices. */\nfunction total(prices: number[]): number {\n  return prices.reduce((sum, p) => sum + Math.abs(p), 0);\n}\n');
  expect(row).toEqual({ name: "total", text: "/** Adds the prices. */\nexport function total(prices: number[]): number {\n  return prices.reduce((sum, p) => sum + Math.abs(p), 0);\n}\n" });
});

test("drops functions that need helpers, outside types, a comment, or that only throw nothing", () => {
  expect(standalone("/** Greets. */\nexport function greet(a: string) {\n  return format(a);\n}\n")).toBeNull();
  expect(standalone("/** Uses a type. */\nexport function id(a: Account): string {\n  return a.id;\n}\n")).toBeNull();
  expect(standalone("export function one() {\n  return 1;\n}\n")).toBeNull();
  expect(standalone("/** Empty. */\nexport function none() {}\n")).toBeNull();
  expect(standalone("/** Writes a log. */\nexport function log(a: string) {\n  console.log(a);\n}\n")).toBeNull();
});

test("rewrites arrow constants and object-free methods as functions, and leaves the rest out", () => {
  expect(standalone("/** Doubles. */\nconst double = (n: number): number => n * 2;\n")?.text).toBe("/** Doubles. */\nexport function double(n: number): number {\n  return n * 2;\n}\n");
  expect(standalone("class A {\n/** Halves. */\nhalf(n: number) {\n    return n / 2;\n  }\n}\n")?.text).toContain("/** Halves. */\nexport function half(n: number) {");
  expect(standalone("class A {\n/** Reads. */\nread() {\n    return this.value;\n  }\n}\n")).toBeNull();
  expect(standalone("/** Typed. */\nexport const f: Handler = (a) => a;\n")).toBeNull();
});
