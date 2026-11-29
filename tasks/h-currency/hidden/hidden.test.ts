import { expect, test } from "bun:test";
import { renderLine } from "../receipt/line";
import { renderTotal } from "../receipt/total";
test("currency", () => {
  const lines = [{ name: "a", cents: 1250 }, { name: "b", cents: 50 }];
  expect(renderLine(lines[0]!)).toBe("a: $12.50");
  expect(renderLine(lines[0]!, "EUR")).toBe("a: 12.50 €");
  expect(renderTotal(lines, "EUR")).toBe("Total: 13.00 €");
  expect(renderTotal(lines)).toBe("Total: $13.00");
});
