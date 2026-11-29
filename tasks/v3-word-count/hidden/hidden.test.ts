import { expect, test } from "bun:test";
import * as s from "../text/stats";
test("words", () => {
  expect([s.countWords("  a  bb\n\tccc "), s.countWords(""), s.countWords("   ")]).toEqual([3, 0, 0]);
  const longest = (s as any).longestWord;
  expect([longest("aa b cc"), longest("a bbb cc"), longest("  ")]).toEqual(["aa", "bbb", ""]);
});
