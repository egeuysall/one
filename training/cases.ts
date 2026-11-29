// Fixed writing test cases. FRESH was written before any M6b model output.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import ts from "typescript";

export type Case = { name: string; head: string; test: string };

// M6 measure 5, written before any model output was seen.
export const TINY: Case[] = [
  { name: "add", head: "export function add(a: number, b: number): number {", test: "expect(add(2, 3)).toBe(5); expect(add(-1, 1)).toBe(0);" },
  { name: "isEven", head: "/** True when n is even. */\nexport function isEven(n: number): boolean {", test: "expect(isEven(4)).toBe(true); expect(isEven(7)).toBe(false);" },
  { name: "max", head: "/** Returns the larger of a and b. */\nexport function max(a: number, b: number): number {", test: "expect(max(2, 9)).toBe(9); expect(max(5, -5)).toBe(5);" },
  { name: "reverse", head: "/** Returns the string reversed. */\nexport function reverse(text: string): string {", test: "expect(reverse('abc')).toBe('cba'); expect(reverse('')).toBe('');" },
  { name: "sum", head: "/** Adds all numbers in the array. */\nexport function sum(values: number[]): number {", test: "expect(sum([1, 2, 3])).toBe(6); expect(sum([])).toBe(0);" },
  { name: "last", head: "/** Returns the last element, or undefined. */\nexport function last<T>(items: T[]): T | undefined {", test: "expect(last([1, 2])).toBe(2); expect(last([])).toBe(undefined);" },
  { name: "isString", head: "export function isString(value: unknown): value is string {", test: "expect(isString('a')).toBe(true); expect(isString(1)).toBe(false);" },
  { name: "capitalize", head: "/** Upper-cases the first character. */\nexport function capitalize(text: string): string {", test: "expect(capitalize('abc')).toBe('Abc'); expect(capitalize('')).toBe('');" },
  { name: "clamp", head: "/** Limits value to the range [min, max]. */\nexport function clamp(value: number, min: number, max: number): number {", test: "expect(clamp(5, 0, 3)).toBe(3); expect(clamp(-1, 0, 3)).toBe(0); expect(clamp(2, 0, 3)).toBe(2);" },
  { name: "unique", head: "/** Removes duplicates, keeping the first occurrence. */\nexport function unique<T>(items: T[]): T[] {", test: "expect(unique([1, 2, 1, 3, 2])).toEqual([1, 2, 3]);" },
];
export function heldOutHeaders(limit = 100): { context: string; head: string }[] {
  const root = join(import.meta.dir, "..");
  const manifest = readFileSync(join(root, ".work/data/manifest.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { split: string; file: string; sha1: string });
  const perFile: { context: string; head: string }[][] = [];
  for (const f of manifest.filter((m) => m.split === "val" && m.file.endsWith(".ts") && !m.file.endsWith(".d.ts")).sort((a, b) => a.sha1.localeCompare(b.sha1))) {
    const text = readFileSync(join(homedir(), ".bun/install/cache", f.file), "utf8");
    const source = ts.createSourceFile("x.ts", text, ts.ScriptTarget.Latest, true);
    const list = source.statements.filter((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && !!s.body && !!s.name && s.body.statements.length > 0)
      .map((fn) => { const start = fn.getStart(source); return { context: text.slice(Math.max(0, start - 600), start), head: text.slice(start, fn.body!.getStart(source) + 1) }; });
    if (list.length) perFile.push(list);
  }
  // Round robin over files: every file's first function, then every file's second.
  const headers: { context: string; head: string }[] = [];
  for (let k = 0; headers.length < limit && perFile.some((l) => l.length > k); k++) for (const l of perFile) if (l[k] && headers.length < limit) headers.push(l[k]!);
  return headers;
}

const c = (name: string, doc: string, signature: string, test: string): Case => ({ name, head: `/** ${doc} */\nexport function ${signature} {`, test });
export const FRESH: Case[] = [
  c("subtract", "Returns a minus b.", "subtract(a: number, b: number): number", "expect(subtract(5, 3)).toBe(2); expect(subtract(1, 4)).toBe(-3);"),
  c("multiply", "Returns the product of a and b.", "multiply(a: number, b: number): number", "expect(multiply(3, 4)).toBe(12); expect(multiply(-2, 5)).toBe(-10);"),
  c("isOdd", "True when n is odd.", "isOdd(n: number): boolean", "expect(isOdd(3)).toBe(true); expect(isOdd(8)).toBe(false);"),
  c("min", "Returns the smaller of a and b.", "min(a: number, b: number): number", "expect(min(2, 9)).toBe(2); expect(min(5, -5)).toBe(-5);"),
  c("isEmpty", "True when the string has no characters.", "isEmpty(text: string): boolean", "expect(isEmpty('')).toBe(true); expect(isEmpty('a')).toBe(false);"),
  c("first", "Returns the first element, or undefined.", "first<T>(items: T[]): T | undefined", "expect(first([7, 8])).toBe(7); expect(first([])).toBe(undefined);"),
  c("isNumber", "True when value is a number.", "isNumber(value: unknown): value is number", "expect(isNumber(1)).toBe(true); expect(isNumber('1')).toBe(false);"),
  c("lower", "Returns the text in lower case.", "lower(text: string): string", "expect(lower('AbC')).toBe('abc');"),
  c("double", "Returns every number doubled.", "double(values: number[]): number[]", "expect(double([1, 2])).toEqual([2, 4]); expect(double([])).toEqual([]);"),
  c("positives", "Keeps only numbers greater than zero.", "positives(values: number[]): number[]", "expect(positives([-1, 0, 2, 3])).toEqual([2, 3]);"),
  c("contains", "True when items includes item.", "contains<T>(items: T[], item: T): boolean", "expect(contains([1, 2], 2)).toBe(true); expect(contains([1], 5)).toBe(false);"),
  c("joinPath", "Joins the parts with a slash.", "joinPath(parts: string[]): string", "expect(joinPath(['a', 'b'])).toBe('a/b'); expect(joinPath(['a'])).toBe('a');"),
  c("isArray", "True when value is an array.", "isArray(value: unknown): boolean", "expect(isArray([])).toBe(true); expect(isArray({})).toBe(false);"),
  c("abs", "Returns the absolute value.", "abs(n: number): number", "expect(abs(-3)).toBe(3); expect(abs(4)).toBe(4);"),
  c("average", "Returns the mean, or 0 for an empty array.", "average(values: number[]): number", "expect(average([2, 4])).toBe(3); expect(average([])).toBe(0);"),
  c("trimAll", "Trims whitespace from every string.", "trimAll(values: string[]): string[]", "expect(trimAll([' a ', 'b '])).toEqual(['a', 'b']);"),
  c("noop", "Returns the value unchanged.", "identity<T>(value: T): T", "expect(identity(5)).toBe(5);"),
  c("isDefined", "True when value is neither null nor undefined.", "isDefined(value: unknown): boolean", "expect(isDefined(0)).toBe(true); expect(isDefined(null)).toBe(false); expect(isDefined(undefined)).toBe(false);"),
  c("getKeys", "Returns the keys of an object.", "getKeys(obj: Record<string, unknown>): string[]", "expect(getKeys({ a: 1, b: 2 })).toEqual(['a', 'b']);"),
  c("repeatText", "Repeats text count times.", "repeatText(text: string, count: number): string", "expect(repeatText('ab', 3)).toBe('ababab'); expect(repeatText('a', 0)).toBe('');"),
];
// The case named "noop" asks for a function called identity.
FRESH.find((f) => f.name === "noop")!.name = "identity";
