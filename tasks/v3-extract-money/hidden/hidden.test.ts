import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { invoice } from "../billing/invoice";
import { refund } from "../billing/refund";
import { roundMoney } from "../billing/round";
test("shared rounding", () => {
  expect([roundMoney(1.234), roundMoney(NaN), roundMoney(Infinity), invoice([0.1, 0.2]), refund(10, 1 / 3)]).toEqual([1.23, 0, 0, 0.3, 3.33]);
  for (const f of ["billing/invoice.ts", "billing/refund.ts"]) expect(readFileSync(f, "utf8")).not.toContain("Math.round");
});
