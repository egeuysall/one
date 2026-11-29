import { expect, test } from "bun:test";
import { Player } from "../audio/player";
test("clamp", () => {
  const p = new Player();
  const seen: number[] = [];
  for (const v of [120, -3, 41.6, NaN]) { p.setVolume(v); seen.push(p.volume); }
  expect(seen).toEqual([100, 0, 42, 42]);
});
