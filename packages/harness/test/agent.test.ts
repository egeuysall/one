import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { commandArgv, typeCheck } from "../src/agent.ts";
import { Memory } from "../src/memory.ts";
import { Stage } from "../src/stage.ts";

const made: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), "acts-test-")); made.push(d); return d; };
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

function project() {
  const dir = temp();
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/a.ts"), "export const double = (n: number) => n + n + 1;\n");
  writeFileSync(join(dir, ".env"), "SECRET=1\n");
  writeFileSync(join(dir, "package.json"), '{"scripts":{"build":"echo hi"}}');
  return dir;
}
describe("stage", () => {
  test("hides .env and symlinks, and refuses unsafe writes", () => {
    const dir = project();
    const outside = temp();
    writeFileSync(join(outside, "x"), "x");
    symlinkSync(join(outside, "x"), join(dir, "link.ts"));
    const s = new Stage(dir);
    expect(s.files()).toEqual(["package.json", "src/a.ts"]);
    for (const bad of [".env", "../x.ts", "/etc/hosts", "link.ts", ".git/config", "node_modules/a.js"]) expect(() => s.write(bad, "x")).toThrow();
    s.dispose();
  });
  test("applies nothing if any file changed meanwhile", () => {
    const dir = project();
    const s = new Stage(dir);
    s.write("src/a.ts", "export const a = 1;\n");
    s.write("src/new.ts", "export const b = 2;\n");
    writeFileSync(join(dir, "src/a.ts"), "mine\n");
    expect(() => s.apply()).toThrow("changed while");
    expect(existsSync(join(dir, "src/new.ts"))).toBe(false);
    s.dispose();
  });
  test("refuses the home folder", () => expect(() => new Stage(homedir())).toThrow("project folder"));
});

describe("tools", () => {
  test("ignores missing installed packages, but not a missing local file", () => {
    const s = new Stage(project());
    s.write("src/c.test.ts", 'import { test } from "bun:test";\nimport z from "zod";\ntest("x", () => { z; process.cwd(); Bun.version; });\n');
    expect(typeCheck(s)).toEqual([]);
    s.write("src/d.ts", 'import { y } from "./missing.ts";\nexport const v = y;\n');
    expect(typeCheck(s)!.length).toBe(1);
    s.dispose();
  });
  test("only listed commands with plain paths", () => {
    const s = new Stage(project());
    expect(commandArgv(s, "test", "")).toEqual(["bun", "test"]);
    expect(commandArgv(s, "file", "src/a.ts")).toEqual(["bun", "./src/a.ts"]);
    expect(commandArgv(s, "script", "build")).toEqual(["bun", "run", "build"]);
    for (const [kind, target] of [["test", "--preload=x"], ["test", "a; rm -rf /"], ["file", "-e"], ["file", "../a.ts"], ["script", "rm"], ["shell", "ls"]] as const) {
      expect(() => commandArgv(s, kind as "test", target)).toThrow();
    }
    s.dispose();
  });
});

describe("memory", () => {
  test("survives a restart, stays private, and forgets", () => {
    const dir = temp(), home = temp();
    const a = new Memory(dir, home);
    a.remember("uses bun");
    a.remember("uses bun");
    expect(new Memory(dir, home).notes).toEqual(["uses bun"]);
    expect(statSync(a.path).mode & 0o777).toBe(0o600);
    a.forget(1);
    expect(new Memory(dir, home).notes).toEqual([]);
    writeFileSync(a.path, "not json");
    expect(new Memory(dir, home).notes).toEqual([]);
    expect(existsSync(`${a.path}.broken`)).toBe(true);
  });
});
