import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectFiles, STAGE_LIMITS } from "../src/stage.ts";

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
const git = (dir: string, ...args: string[]) => Bun.spawnSync(["git", "-C", dir, ...args], { stdout: "ignore", stderr: "ignore" });

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "one-stage-test-"));
  made.push(dir);
  git(dir, "init", "-q");
  writeFileSync(join(dir, ".gitignore"), "models/\nbuild/\n");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/a.ts"), "export const a = 1;\n");
  writeFileSync(join(dir, "README.md"), "hi\n");
  return dir;
}

test("in a git project, ignored folders are not walked or counted, however big they are", () => {
  const dir = repo();
  mkdirSync(join(dir, "models"));
  for (let i = 0; i < STAGE_LIMITS.files + 50; i++) writeFileSync(join(dir, "models", `w${i}.bin`), "x");
  expect(projectFiles(dir)).toEqual([".gitignore", "README.md", "src/a.ts"]);
});

test("new files that are not ignored count, ignored ones do not, and a big data file is left out", () => {
  const dir = repo();
  writeFileSync(join(dir, "src/new.ts"), "export const n = 2;\n");
  mkdirSync(join(dir, "build"));
  writeFileSync(join(dir, "build/out.js"), "x");
  writeFileSync(join(dir, "weights.bin"), Buffer.alloc(1_500_000));
  expect(projectFiles(dir)).toEqual([".gitignore", "README.md", "src/a.ts", "src/new.ts"]);
});

test("without git it still walks, skips dependency folders and refuses a folder that is too big", () => {
  const dir = mkdtempSync(join(tmpdir(), "one-stage-nogit-"));
  made.push(dir);
  mkdirSync(join(dir, "node_modules"));
  writeFileSync(join(dir, "node_modules/x.js"), "x");
  writeFileSync(join(dir, "a.ts"), "export {};\n");
  expect(projectFiles(dir)).toEqual(["a.ts"]);
  mkdirSync(join(dir, "many"));
  for (let i = 0; i <= STAGE_LIMITS.files; i++) writeFileSync(join(dir, "many", `f${i}.ts`), "x");
  expect(() => projectFiles(dir)).toThrow("too big");
});
