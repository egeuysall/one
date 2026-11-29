import { expect, test } from "bun:test";
import { makeItem } from "../shop/item";
import { cartTotal } from "../shop/cart";
test("quantity", () => {
  expect(makeItem("a", 2)).toEqual({ name: "a", price: 2, quantity: 1 });
  expect(cartTotal([makeItem("a", 2, 3), makeItem("b", 5)])).toBe(11);
});
