import { expect, test } from "bun:test";
import { paginate } from "../lib/page";
test("first, partial and clamped pages", () => {
  const all = [1, 2, 3, 4, 5];
  expect(paginate(all, 1, 2)).toEqual({ items: [1, 2], pages: 3 });
  expect(paginate(all, 3, 2).items).toEqual([5]);
  expect(paginate(all, 0, 2).items).toEqual([1, 2]);
});
