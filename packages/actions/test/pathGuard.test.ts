import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import fc from "fast-check";
import { PathDenied, readFileSafe, resolveInRoot, writeFileSafe } from "../src/index.ts";

let base: string;
let root: string;
let outside: string;

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "guard-")));
  root = join(base, "repo");
  outside = join(base, "outside");
  for (const d of [join(root, "src"), join(root, ".git"), outside]) mkdirSync(d, { recursive: true });
  writeFileSync(join(root, "src/a.ts"), "a");
  writeFileSync(join(root, ".env"), "SECRET=fake");
  writeFileSync(join(root, ".env.example"), "SECRET=");
  writeFileSync(join(outside, "secret.txt"), "outside");
  symlinkSync(outside, join(root, "linkdir"));
  symlinkSync(join(outside, "secret.txt"), join(root, "linkfile"));
  symlinkSync(join(outside, "nothing"), join(root, "dangling"));
  linkSync(join(outside, "secret.txt"), join(root, "hard.txt"));
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

describe("denied", () => {
  const cases = ["", "/etc/passwd", "../outside/secret.txt", "src/../../outside/secret.txt", "src//a.ts", "./src/a.ts", "src\\a.ts", "src/a.ts\0",
    ".env", ".ENV", ".Env.local", ".env.production", ".envrc", "src/.env", ".env.example/x", ".env_local", ".env-production", ".envfoo/x", ".git/config", ".GIT/config",
    "linkdir/secret.txt", "linkdir/new.txt", "linkfile", "dangling", "hard.txt", "src", "src/a.ts/x"];
  for (const rel of cases) {
    for (const access of ["read", "write"] as const) {
      test(`${access} ${JSON.stringify(rel)}`, () => {
        expect(() => resolveInRoot(root, rel, access)).toThrow(PathDenied);
      });
    }
  }
  test(".env.example is read-only", () => {
    expect(readFileSafe(root, ".env.example")).toBe("SECRET=");
    expect(() => writeFileSafe(root, ".env.example", "x")).toThrow(PathDenied);
  });
});

test("writes never touch files outside the root", () => {
  for (const rel of ["linkfile", "hard.txt", "dangling", "linkdir/secret.txt"]) {
    expect(() => writeFileSafe(root, rel, "pwned")).toThrow(PathDenied);
  }
  expect(readFileSync(join(outside, "secret.txt"), "utf8")).toBe("outside");
  expect(existsSync(join(outside, "nothing"))).toBe(false);
});

test("dependency and build folders are readable but not writable", () => {
  mkdirSync(join(root, "node_modules/p"), { recursive: true });
  writeFileSync(join(root, "node_modules/p/i.d.ts"), "t");
  expect(readFileSafe(root, "node_modules/p/i.d.ts")).toBe("t");
  for (const rel of ["node_modules/p/i.d.ts", "Node_Modules/x.ts", "dist/a.js", "a/.next/b.js"]) {
    expect(() => writeFileSafe(root, rel, "x")).toThrow(PathDenied);
  }
});

test("reads, creates nested files, and keeps the file mode", () => {
  expect(readFileSafe(root, "src/a.ts")).toBe("a");
  writeFileSafe(root, "src/new/deep/b.ts", "b");
  expect(readFileSafe(root, "src/new/deep/b.ts")).toBe("b");
  writeFileSync(join(root, "run.sh"), "x");
  chmodSync(join(root, "run.sh"), 0o775);
  writeFileSafe(root, "run.sh", "y");
  expect(statSync(join(root, "run.sh")).mode & 0o777).toBe(0o775);
});

test("property: any accepted path stays under the root", () => {
  const segment = fc.constantFrom("..", ".", "", "src", "a.ts", "linkdir", "linkfile", ".env", ".git", "new", "secret.txt", "~", "%2e%2e", "…");
  fc.assert(
    fc.property(fc.array(segment, { minLength: 1, maxLength: 6 }), fc.constantFrom("read" as const, "write" as const), (parts, access) => {
      try {
        expect(resolveInRoot(root, parts.join("/"), access).startsWith(root + sep)).toBe(true);
      } catch (error) {
        expect(error).toBeInstanceOf(PathDenied);
      }
    }),
    { numRuns: 5000, seed: 20261127 },
  );
});
