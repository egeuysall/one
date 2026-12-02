import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverSkills, parseSkill, shorten, skillBrief, skillDirs, skillsIn } from "./skills.ts";

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
const skill = (dir: string, folder: string, text: string) => { mkdirSync(join(dir, folder), { recursive: true }); writeFileSync(join(dir, folder, "SKILL.md"), text); };
const temp = () => { const d = mkdtempSync(join(tmpdir(), "acts-skills-")); made.push(d); return d; };

test("reads the name and description from the front matter, else the folder and first line", () => {
  expect(parseSkill('---\nname: humanizer\ndescription: "Write like a person."\n---\n# Steps\nDo it.', "x")).toMatchObject({ name: "humanizer", description: "Write like a person.", body: "# Steps\nDo it." });
  expect(parseSkill("# Title\nPlan small functions first.\n", "tiny")).toMatchObject({ name: "tiny", description: "Plan small functions first." });
  expect(parseSkill("---\nname: bad name!\n---\nbody", "x")).toBeNull();
  expect(parseSkill("---\nname: empty\n---\n", "x")).toBeNull();
});

test("finds skills in the folders given, the first folder wins, and a folder without SKILL.md is ignored", () => {
  const a = temp(), b = temp();
  skill(a, "review", "---\nname: review\ndescription: from a\n---\nA body");
  skill(b, "review", "---\nname: review\ndescription: from b\n---\nB body");
  skill(b, "docs", "---\nname: docs\ndescription: write docs\n---\nbody");
  mkdirSync(join(b, "empty"));
  const found = discoverSkills([a, b]);
  expect(found.map((s) => s.name)).toEqual(["docs", "review"]);
  expect(found.find((s) => s.name === "review")!.description).toBe("from a");
  expect(discoverSkills([join(a, "nope")])).toEqual([]);
});

test("only the user's own folders are searched, never the project's", () => {
  const dirs = skillDirs("/home/me", {});
  expect(dirs).toEqual(["/home/me/.one/skills", "/home/me/.skills", "/home/me/.claude/skills", "/home/me/.agents/skills", "/home/me/.codex/skills"]);
  expect(skillDirs("/home/me", { ONE_SKILLS_DIR: "/x" } as never)[0]).toBe("/x");
});

test("`use /name` finds the skill, takes the token out, and leaves other slashes alone", () => {
  const s = [{ name: "humanizer", description: "", body: "b", from: "" }, { name: "review", description: "", body: "b", from: "" }];
  expect(skillsIn("use /humanizer on a function that joins names", s)).toMatchObject({ rest: "use on a function that joins names" });
  expect(skillsIn("/review /humanizer add tax", s).used.map((x) => x.name)).toEqual(["review", "humanizer"]);
  expect(skillsIn("split a/b and /unknown here, /Review.", s)).toMatchObject({ rest: "split a/b and /unknown here, ." });
  expect(skillsIn("a path like src/humanizer is not a skill", s).used).toEqual([]);
});

test("the brief names each skill and is capped", () => {
  const long = { name: "big", description: "", body: "x".repeat(5_000), from: "" };
  const brief = skillBrief([long, { ...long, name: "second" }], 7_000);
  expect(brief).toContain('skill "big"');
  expect(brief.length).toBeLessThan(7_400);
  expect(skillBrief([])).toBe("");
});

test("a description written as a block (| or >) or folded onto several lines is read whole, not as the marker", () => {
  expect(parseSkill("---\nname: plan\ndescription: |\n  Preregister a paid eval\n  and run it.\nmetadata: x\n---\nbody", "x")?.description).toBe("Preregister a paid eval and run it.");
  expect(parseSkill("---\nname: plan\ndescription: >-\n  Folded text\n  here\n---\nbody", "x")?.description).toBe("Folded text here");
  expect(parseSkill("---\nname: plan\ndescription: starts here\n  and goes on\nother: 1\n---\nbody", "x")?.description).toBe("starts here and goes on");
});

test("descriptions are cut at a word with an ellipsis", () => {
  expect(shorten("short")).toBe("short");
  const long = "Translate Figma nodes into production-ready code with 1:1 visual fidelity using the Figma MCP workflow design context";
  const cut = shorten(long);
  expect(cut.length).toBeLessThanOrEqual(90);
  expect(cut.endsWith("…")).toBe(true);
  expect(long.startsWith(cut.slice(0, -1).trimEnd())).toBe(true);
  expect(cut.slice(0, -1).endsWith(" ")).toBe(false);
});
