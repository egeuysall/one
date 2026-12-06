import { expect, test } from "bun:test";
import ts from "typescript";
import { BENCH } from "./bench-tasks.ts";

test("every benchmark line holds for its reference solution", () => {
  for (const t of BENCH) {
    const js = ts.transpileModule(`${t.head.replace(/^export /, "")}\n${t.reference}\n}`, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
    const run = new Function(`${js}\nreturn (call) => eval(call);`)() as (call: string) => unknown;
    for (const line of [...t.lines, ...t.hidden]) {
      const [call, expected] = line.split(" => ") as [string, string];
      expect({ line, got: run(call) }).toEqual({ line, got: new Function(`return (${expected});`)() });
    }
  }
});
