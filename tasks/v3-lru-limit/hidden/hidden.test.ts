import { expect, test } from "bun:test";
import { Cache } from "../store/cache";
test("limit", () => {
  const c: any = new (Cache as any)(2);
  c.set("a", 1); c.set("b", 2); c.set("a", 3); c.set("c", 4);
  expect([c.get("a"), c.get("b"), c.get("c")]).toEqual([3, undefined, 4]);
  const d: any = new Cache();
  for (let i = 0; i < 101; i++) d.set("k" + i, i);
  expect([d.get("k0"), d.get("k1"), d.get("k100")]).toEqual([undefined, 1, 100]);
});
