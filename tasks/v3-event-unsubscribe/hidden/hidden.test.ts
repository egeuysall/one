import { expect, test } from "bun:test";
import { Emitter } from "../core/emitter";
test("unsubscribe", () => {
  const e: any = new Emitter();
  const got: string[] = [];
  const offA = e.on((v: string) => got.push("a" + v));
  e.on((v: string) => got.push("b" + v));
  e.emit("1"); offA(); offA(); e.emit("2");
  expect([got, e.count()]).toEqual([["a1", "b1", "b2"], 1]);
});
