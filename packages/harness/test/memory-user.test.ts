import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Memory } from "../src/memory.ts";

test("two people on the same project and the same data folder never share memory", () => {
  const root = mkdtempSync(join(tmpdir(), "one-mem-root-"));
  const home = mkdtempSync(join(tmpdir(), "one-mem-home-"));
  const before = process.env.ONE_USER;
  try {
    process.env.ONE_USER = "alice";
    const a = new Memory(root, home);
    a.remember("alice's secret");
    process.env.ONE_USER = "bob";
    const b = new Memory(root, home);
    expect(b.notes).toEqual([]);
    expect(b.path).not.toBe(a.path);
    process.env.ONE_USER = "alice";
    expect(new Memory(root, home).notes).toEqual(["alice's secret"]);
  } finally { if (before === undefined) delete process.env.ONE_USER; else process.env.ONE_USER = before; }
});
