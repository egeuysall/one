import { expect, test } from "bun:test";
import { CHAT } from "./chat-tasks.ts";
import { FRESH } from "./fresh-tasks.ts";
import { parseLine } from "./prompt.ts";
import { YARD } from "./yard-tasks.ts";

test("the fresh tasks are 24 well-formed tasks with names no earlier set used", () => {
  expect(FRESH).toHaveLength(24);
  const earlier = new Set([...YARD, ...CHAT].map((t) => t.id));
  expect(new Set(FRESH.map((t) => t.id)).size).toBe(24);
  for (const task of FRESH) {
    expect(earlier.has(task.id)).toBe(false);
    expect(task.lines).toHaveLength(5);
    expect(task.hidden).toHaveLength(3);
    for (const line of [...task.lines, ...task.hidden]) expect("problem" in parseLine(line)).toBe(false);
  }
});
