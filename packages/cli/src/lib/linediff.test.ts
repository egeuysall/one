import { expect, test } from "bun:test";
import { lineDiff } from "./linediff.ts";

test("every added and removed line is present", () => {
  const before = Array.from({ length: 30 }, (_, i) => `l${i}`).join("\n") + "\n";
  const after = before.replace("l3\n", "x\n").replace("l25\n", "l25\ny\n");
  const d = lineDiff(before, after);
  expect(d.filter((l) => l.kind === "add").map((l) => l.text)).toEqual(["x", "y"]);
  expect(d.filter((l) => l.kind === "del").map((l) => l.text)).toEqual(["l3"]);
  expect(d.some((l) => l.kind === "gap")).toBe(true);
  expect(lineDiff("", "a\nb\n").map((l) => l.kind)).toEqual(["add", "add"]);
});
