import { expect, test } from "bun:test";
import { dataLike } from "./datalike.ts";

const many = (line: (i: number) => string) => Array.from({ length: 100 }, (_, i) => line(i)).join("\n");

test("translations, tables and lists are data", () => {
  expect(dataLike(`export default {\n${many((i) => `  "menu.item${i}": "Open the file",`)}\n};`)).toBe(true);
  expect(dataLike(`export const rows = [\n${many((i) => `  { id: ${i}, name: "x" },`)}\n];`)).toBe(true);
});

test("code is not data, even with plenty of braces, and short files never are", () => {
  expect(dataLike(many((i) => (i % 2 ? `  const total${i} = add(a, b);` : `  if (total > ${i}) {`)))).toBe(false);
  expect(dataLike(many((i) => ["export function f(a: number) {", "  return a + 1;", "}", "// note"][i % 4]!))).toBe(false);
  expect(dataLike('export default {\n  a: "b",\n};')).toBe(false);
});
