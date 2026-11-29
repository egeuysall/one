import { expect, test } from "bun:test";
import { List } from "../ui/list";
test("empty and spacing", () => {
  expect(List({ items: [] })).toMatchObject({ tag: "p", props: { className: "text-zinc-500" }, children: ["Nothing yet"] });
  const u: any = List({ items: ["a", "b"] });
  expect([u.tag, u.props.className, u.children.length]).toEqual(["ul", "space-y-2", 2]);
});
