import { expect, test } from "bun:test";
import { VOCAB } from "./bpe.ts";
import { pack } from "./standalone-rows.ts";

test("packs whole functions after end tokens, closes each row, pads, and skips what cannot fit", () => {
  const E = VOCAB.end;
  const rows = pack([[1, 2, 3], [4, 5], [6, 7, 8, 9], Array(20).fill(1), [10]], 10);
  expect(rows).toEqual([
    { ids: [E, 1, 2, 3, E, 4, 5, E, E, E], real: 8 },
    { ids: [E, 6, 7, 8, 9, E, 10, E, E, E], real: 8 },
  ]);
  expect(pack([], 10)).toEqual([]);
});
