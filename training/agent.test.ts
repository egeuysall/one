import { expect, test } from "bun:test";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localImports, parseExample, replaceFunction, scan, targetsIn, typeErrors } from "./agent.ts";

const project = (files: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), "agent-test-"));
  for (const [path, text] of Object.entries(files)) writeFileSync(join(dir, path), text);
  return dir;
};

test("examples take a full call or only the arguments", () => {
  expect(parseExample("sum([1, 2]) => 3", "sum")).toEqual({ call: "sum([1, 2])", expected: "3" });
  expect(parseExample("[1, 2] => 3", "sum")).toEqual({ call: "sum([1, 2])", expected: "3" });
  expect(parseExample("2, 3 => 5", "add")).toEqual({ call: "add(2, 3)", expected: "5" });
  expect(parseExample("sum([1,", "sum")).toBeNull();
  expect(parseExample("sum([]) => ", "sum")).toBeNull();
});

test("finds stubs, descriptions and @example lines", () => {
  const code = "/**\n * adds\n * @example add(1, 2) => 3\n */\nexport function add(a: number, b: number): number {\n}\nfunction done() { return 1; }\nfunction later(): number { throw new Error('TODO'); }\nfunction guard() { throw new Error('bad input'); }\n";
  const found = targetsIn("a.ts", code);
  expect(found.map((t) => [t.name, t.stub])).toEqual([["add", true], ["done", false], ["later", true], ["guard", false]]);
  expect(found[0]).toMatchObject({ doc: "adds", examples: [{ call: "add(1, 2)", expected: "3" }], head: "export function add(a: number, b: number): number {" });
});

test("scan skips tests, links and node_modules, and lists unfinished first", () => {
  const dir = project({ "a.ts": "function ready() { return 1; }\nfunction todo() {}\n", "a.test.ts": "function inTest() {}\n" });
  symlinkSync("/etc/hosts", join(dir, "link.ts"));
  expect(scan(dir).map((t) => t.name)).toEqual(["todo", "ready"]);
});

test("replaceFunction keeps the rest of the file and does not expand $", () => {
  const code = "const x = 1;\n/** doc */\nexport function f(): string {\n}\nconst y = 2;\n";
  expect(replaceFunction(code, "f", "export function f(): string { return '$&'; }")).toBe("const x = 1;\n/** doc */\nexport function f(): string { return '$&'; }\nconst y = 2;\n");
});

test("local imports come along, and type errors see them", () => {
  const dir = project({ "a.ts": "import { n } from './b';\nexport function f(): number { return n; }\n", "b.ts": "export const n = 'text';\n" });
  expect([...localImports(dir, "a.ts").keys()].sort()).toEqual(["a.ts", "b.ts"]);
  expect(typeErrors(dir, "a.ts", localImports(dir, "a.ts").get("a.ts")!)).toHaveLength(1);
});
