import { expect, test } from "bun:test";
import { statusLabel } from "../board/label";
import { isOpen } from "../board/open";
test("archived", () => {
  const all: any[] = ["todo", "doing", "done", "archived"];
  expect(all.map((s) => statusLabel(s))).toEqual(["To do", "In progress", "Done", "Archived"]);
  expect(all.map((s) => isOpen(s))).toEqual([true, true, false, false]);
});
