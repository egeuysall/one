import { expect, test } from "bun:test";
import { overlaps } from "../time/range";
test("half open", () => {
  const r = (start: number, end: number) => ({ start, end });
  expect([overlaps(r(0, 5), r(5, 9)), overlaps(r(0, 5), r(4, 9)), overlaps(r(2, 2), r(0, 9)), overlaps(r(0, 9), r(3, 4))]).toEqual([false, true, false, true]);
});
