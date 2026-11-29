import { expect, test } from "bun:test";
import { compare, gateC, gateE1, type Row } from "../src/index.ts";
const rows = (n: number, cost: number, solved: (i: number) => boolean, wall = 100): Row[] => Array.from({ length: n }, (_, i) => ({ taskId: `t${i}`, solved: solved(i), costUsd: cost, wallMs: wall }));

test("clear saving with equal success passes only with enough tasks agreeing", () => {
  expect(gateC(compare(rows(40, 1, () => true), rows(40, 0.5, () => true, 90)))).toBe("pass");
});
test("small saving fails, slower fails, lower success fails", () => {
  const base = rows(40, 1, () => true);
  expect(gateC(compare(base, rows(40, 0.9, () => true)))).toBe("fail");
  expect(gateC(compare(base, rows(40, 0.5, () => true, 130)))).toBe("fail");
  expect(gateC(compare(base, rows(40, 0.5, (i) => i > 5)))).toBe("fail");
});
test("a good point estimate with wide uncertainty is inconclusive, and so is solving nothing", () => {
  const base = rows(8, 1, (i) => i % 2 === 0);
  const noisy = rows(8, 0.6, (i) => i % 2 === 1 || i === 0);
  expect(gateC(compare(base, noisy))).toBe("inconclusive");
  expect(gateC(compare(rows(6, 1, () => false), rows(6, 1, () => false)))).toBe("inconclusive");
  const onlyCandidateSolves = compare(rows(6, 1, () => false), rows(6, 1, (i) => i === 0));
  expect(onlyCandidateSolves.costRatio).toBeNaN();
  expect(gateC(onlyCandidateSolves)).toBe("inconclusive");
});
test("E1 kill rule", () => {
  expect(gateE1({ success: 0.8, meanSteps: 4 }, { success: 0.75, meanSteps: 5 })).toBe("not killed");
  expect(gateE1({ success: 0.8, meanSteps: 4 }, { success: 0.6, meanSteps: 4 })).toBe("killed");
  expect(gateE1({ success: 0.8, meanSteps: 4 }, { success: 0.8, meanSteps: 5.1 })).toBe("killed");
});
