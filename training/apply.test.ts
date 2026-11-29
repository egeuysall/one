import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyCommand, readCommand } from "./apply.ts";

const SOURCE = `export function under(n: number, max: number): boolean {\n  return n <= max;\n}\nexport const other = (n: number) => n <= 3;\n`;
const repo = () => { const dir = mkdtempSync(join(tmpdir(), "apply-")); writeFileSync(join(dir, "a.ts"), SOURCE); return dir; };

test("only a well-formed sub command is accepted", () => {
  expect(readCommand('{"do":"sub","old":"a","new":"b"}')).toEqual({ do: "sub", old: "a", new: "b" });
  for (const bad of ["", "null", "{}", '{"do":"run","old":"a","new":"b"}', '{"do":"sub","old":"","new":"b"}', '{"do":"sub","old":"a"}']) expect(readCommand(bad)).toBeNull();
});

test("the edit stays inside the named function", async () => {
  const dir = repo();
  const r = await applyCommand(dir, "a.ts", "under", { do: "sub", old: "n <= ", new: "n < " });
  expect(r.status).toBe("applied");
  expect(readFileSync(join(dir, "a.ts"), "utf8")).toBe(SOURCE.replace("return n <= max", "return n < max"));
});

test("a type error or a missing match leaves the file unchanged", async () => {
  for (const command of [{ do: "sub", old: "n <= max", new: "n + max" }, { do: "sub", old: "n <= 3", new: "n < 3" }] as const) {
    const dir = repo();
    expect((await applyCommand(dir, "a.ts", "under", command)).status).toBe("rolledBack");
    expect(readFileSync(join(dir, "a.ts"), "utf8")).toBe(SOURCE);
  }
});
