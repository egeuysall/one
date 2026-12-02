import { expect, test } from "bun:test";
import { mentionItems, slashItems, trailingSlash } from "./menu";

const skills = [{ name: "humanizer", description: "Write like a person", body: "b", from: "" }, { name: "review", description: "Review a diff", body: "b", from: "" }];
const servers = [{ name: "docs", connected: false, tools: 0 }, { name: "git", connected: true, tools: 5 }];

test("a slash at the start offers commands, servers and skills that match", () => {
  const all = slashItems("/", true, skills, servers).map((i) => i.label);
  expect(all.slice(0, 8)).toEqual(["/model", "/effort", "/permissions", "/theme", "/mcp", "/skills", "/note", "/memory"]);
  expect(all).toContain("/mcp docs");
  expect(all.slice(-2)).toEqual(["/humanizer", "/review"]);
  const m = slashItems("/m", true, skills, servers).map((i) => i.label);
  expect(m).toEqual(["/model", "/mcp", "/memory", "/mcp docs", "/mcp git"]);
  const h = slashItems("/h", true, skills, servers);
  expect(h.map((i) => i.label)).toEqual(["/help", "/humanizer"]);
  expect(h[1]!.action).toEqual({ kind: "insert", text: "/humanizer " });
  expect(slashItems("/mcp d", true, skills, servers).map((i) => i.label)).toEqual(["/mcp docs"]);
  expect(slashItems("/model p", true, skills, servers)).toEqual([]);
  expect(slashItems("/mcp", true, skills, servers).find((i) => i.label === "/mcp git")!.what).toBe("disconnect (5 tools)");
});

test("a slash in the middle of a sentence offers only skills, so use /name works anywhere", () => {
  expect(slashItems("/h", false, skills, servers).map((i) => i.label)).toEqual(["/humanizer"]);
  expect(slashItems("/m", false, skills, servers)).toEqual([]);
});

test("finds the slash being typed and whether it starts the line", () => {
  expect(trailingSlash("/mo")).toEqual({ start: 0, typed: "/mo", atStart: true });
  expect(trailingSlash("please use /hum")).toEqual({ start: 11, typed: "/hum", atStart: false });
  expect(trailingSlash("/mcp d")).toEqual({ start: 0, typed: "/mcp d", atStart: true });
  expect(trailingSlash("a/b")).toBeNull();
  expect(trailingSlash("done /x and")).toBeNull();
});

test("an @ offers the files and folders that match, folders with a slash", () => {
  const all = [{ path: "src", kind: "dir" as const }, { path: "src/a.ts", kind: "file" as const }];
  const got = mentionItems(all, "src");
  expect(got.map((i) => i.label)).toEqual(["src/", "src/a.ts"]);
  expect(got[0]!.action).toEqual({ kind: "insert", text: "@src/ " });
  expect(got[1]!.tag).toBe("file");
});
