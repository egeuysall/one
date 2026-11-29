import { expect, test } from "bun:test";
import { Table } from "../ui/table";
const classes = (v: any) => String(v.props.className).split(/\s+/).filter(Boolean).sort();
test("loading and classes", () => {
  expect(Table({ rows: ["a"], loading: true })).toMatchObject({ tag: "div", props: { className: "animate-pulse text-zinc-400" }, children: ["Loading"] });
  const t: any = Table({ rows: ["a", "b"] });
  expect(t.tag).toBe("table");
  expect(t.children).toHaveLength(2);
  expect(classes(t.children[0])).toEqual(["border-b", "even:bg-zinc-50"]);
  expect(classes(t.children[1].children[0])).toEqual(["px-3"]);
});
