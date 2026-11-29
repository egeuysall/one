import { expect, test } from "bun:test";
import { Avatar } from "../ui/avatar";
const classes = (v: any) => String(v.props.className).split(/\s+/).filter(Boolean).sort();
test("sizes", () => {
  const a: any = (Avatar as any)({ src: "x.png", name: "Ada" });
  const b: any = (Avatar as any)({ src: "x.png", name: "Ada", size: "lg" });
  expect([a.tag, a.props.src, a.props.alt]).toEqual(["img", "x.png", "Ada"]);
  expect(classes(a)).toEqual(["h-8", "rounded-full", "w-8"]);
  expect(classes(b)).toEqual(["h-12", "rounded-full", "w-12"]);
});
