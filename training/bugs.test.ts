import { expect, test } from "bun:test";
import { flip, makeBug, sites } from "./bugs.ts";

const code = "function f(a: number[], b: boolean) {\n  for (let i = 0; i < a.length; i++) {\n    if (b && a[i] === 1) return true;\n  }\n  return false;\n}";

test("every bug changes one token and its command restores the original", () => {
  expect(sites(code).filter((s) => makeBug(code, s) === null).length).toBe(1); // "return true;" would then occur twice
  for (const s of sites(code)) {
    const bug = makeBug(code, s);
    if (!bug) continue;
    expect(bug.broken).not.toBe(code);
    expect(bug.broken.replace(bug.old, () => bug.neu)).toBe(code);
    expect(flip(code, s)).toBe(bug.broken);
  }
  expect(sites(code).length).toBe(5);
});
test("an ambiguous broken line is refused", () => {
  const twice = "function g(a: number) {\n  a = a + 1;\n  a = a - 1;\n}";
  expect(makeBug(twice, sites(twice)[0]!)).toBeNull();
});

test("type brackets in a class method are not operators", () => {
  const method = "async isRoot(dir: string): Promise<boolean> {\n  return dir === '/';\n}";
  expect(sites(method).map((s) => method.slice(s.start, s.end))).toEqual(["==="]);
});
