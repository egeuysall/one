import { expect, test } from "bun:test";
import { writerPath } from "./weights.ts";

test("uses the chosen model, else the next smaller one that is here, and obeys an override", () => {
  expect(writerPath("", () => true, "pro")).toEndWith("100m/stage3/weights-q8.bin");
  expect(writerPath("", () => true, "small")).toEndWith("30m/weights-q8.bin");
  expect(writerPath("", () => true, "mini")).toEndWith("ckpt/writer/weights.bin");
  expect(writerPath("", (path) => path.includes("30m"), "pro")).toEndWith("30m/weights-q8.bin");
  expect(writerPath("", () => false, "pro")).toEndWith("ckpt/writer/weights.bin");
  expect(writerPath("/somewhere/else.bin", () => true, "pro")).toBe("/somewhere/else.bin");
});
