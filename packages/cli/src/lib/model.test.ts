import { expect, test } from "bun:test";
import { changedLines } from "../components/results.tsx";
import { clean, functionNames, loopStart, splitDescription } from "./model.ts";

test("terminal escape codes in model output are removed", () => {
  expect(clean("a\u001b[2Jb\u0007c\r\n\td\u009b1m")).toBe("a[2Jbc\n  d1m");
});

test("function and method names are found", () => {
  expect(functionNames("function a() { return 1; }\nclass C { b() { return 2; } }")).toEqual(["a", "b"]);
});

test("only the changed lines are marked", () => {
  expect(changedLines("a\nb\nc", "a\nB\nc")).toEqual({ same: ["a"], removed: ["b"], added: ["B"], rest: ["c"] });
});

test("runaway repetition is found, ordinary code is not", () => {
  const text = "throw new Error('own data" + " brand".repeat(40);
  expect(loopStart(text)).toBeGreaterThan(0);
  expect(text.slice(0, loopStart(text)).length).toBeLessThan(60);
  expect(loopStart("  const a = first(values);\n  const b = second(values);\n  return a + b;\n}")).toBe(-1);
});

test("a trailing comment is read as the description", () => {
  expect(splitDescription("function f(): void { // does it ")).toEqual({ head: "function f(): void {", doc: "does it" });
  expect(splitDescription('function f(u = "http://x") {')).toEqual({ head: 'function f(u = "http://x") {' });
});

// The installer once emptied string literals in these files ("\n" and " " became ""). The component must split lines.
test("the code component still splits on newlines", async () => {
  const source = await Bun.file(new URL("../components/ui/code.tsx", import.meta.url)).text();
  expect(source).toContain('children.split("\\n")');
});
