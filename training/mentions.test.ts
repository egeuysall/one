import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { existing, insertMention, listPaths, mentionsIn, rank, trailingMention } from "./mentions.ts";

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
function project() {
  const dir = mkdtempSync(join(tmpdir(), "acts-mention-"));
  made.push(dir);
  mkdirSync(join(dir, "src/utils"), { recursive: true });
  mkdirSync(join(dir, "node_modules/x"), { recursive: true });
  writeFileSync(join(dir, "src/a.ts"), "export const a = 1;\n");
  writeFileSync(join(dir, "src/utils/format.ts"), "export const f = 1;\n");
  writeFileSync(join(dir, "node_modules/x/i.js"), "");
  writeFileSync(join(dir, ".env"), "SECRET=1\n");
  writeFileSync(join(dir, ".env.local"), "SECRET=2\n");
  return dir;
}

test("lists files and folders, and leaves out dependencies, secrets and symlinks", () => {
  const dir = project();
  symlinkSync("/etc", join(dir, "link"));
  const paths = listPaths(dir).map((m) => m.path);
  expect(paths).toContain("src");
  expect(paths).toContain("src/a.ts");
  expect(paths).toContain("src/utils/format.ts");
  expect(paths.some((p) => p.includes("node_modules") || p.startsWith(".env") || p === "link")).toBe(false);
});

test("ranks a name that starts with the query above one that merely contains it", () => {
  const all = [{ path: "src/reformat.ts", kind: "file" as const }, { path: "src/format.ts", kind: "file" as const }, { path: "format/notes.md", kind: "file" as const }];
  expect(rank(all, "format").map((m) => m.path)).toEqual(["src/format.ts", "src/reformat.ts", "format/notes.md"]);
  expect(rank(all, "fmt").map((m) => m.path)).toContain("src/format.ts");
  expect(rank(all, "zzz")).toEqual([]);
  const withDir = [{ path: "src/a.ts", kind: "file" as const }, { path: "src", kind: "dir" as const }];
  expect(rank(withDir, "src/").map((m) => m.path)).toEqual(["src", "src/a.ts"]);
  expect(rank(all, "")).toHaveLength(3);
});

test("finds the mention being typed, replaces it, and reads mentions back out of a sentence", () => {
  expect(trailingMention("fix @src/a")).toEqual({ start: 4, query: "src/a" });
  expect(trailingMention("@")).toEqual({ start: 0, query: "" });
  expect(trailingMention("mail me@home")).toBeNull();
  expect(trailingMention("done @a.ts and")).toBeNull();
  expect(insertMention("fix @sr", 4, { path: "src", kind: "dir" })).toBe("fix @src/ ");
  expect(insertMention("fix @a", 4, { path: "src/a.ts", kind: "file" })).toBe("fix @src/a.ts ");
  expect(mentionsIn("add tax in @src/a.ts, then use @src/utils/ and @src/a.ts.")).toEqual(["src/a.ts", "src/utils"]);
});

test("only real paths inside the project count", () => {
  const dir = project();
  symlinkSync("/etc", join(dir, "link"));
  const got = existing(dir, ["src/a.ts", "src", "nope.ts", "../x", "/etc/passwd", ".env", "link", "link/passwd"]);
  expect(got).toEqual([{ path: "src/a.ts", kind: "file" }, { path: "src", kind: "dir" }]);
});
