import { expect, test } from "bun:test";
import { Inbox } from "../ui/inbox";
test("badge and empty state", () => {
  const tree: any = Inbox({ rows: [{ id: "1", title: "a", unread: true }, { id: "2", title: "b", unread: false }] });
  expect(tree.tag).toBe("ul");
  const [first, second] = tree.children as any[];
  expect(first.children[0]).toBe("a");
  expect(first.children[1]).toMatchObject({ tag: "span", props: { className: "rounded-full bg-blue-600 px-2 text-white" }, children: ["new"] });
  expect(second.children).toEqual(["b"]);
  expect(Inbox({ rows: [] })).toMatchObject({ tag: "p", props: { className: "text-zinc-500" }, children: ["Nothing here"] });
});
