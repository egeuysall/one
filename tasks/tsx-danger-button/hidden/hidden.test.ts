import { expect, test } from "bun:test";
import { Button } from "../ui/button";
const classes = (v: any) => String(v.props.className).split(/\s+/).filter(Boolean);
test("danger and disabled", () => {
  const d: any = Button({ variant: "danger", label: "x" });
  expect(classes(d)).toEqual(expect.arrayContaining(["bg-red-600", "text-white", "px-6", "py-2"]));
  expect(classes(d)).not.toContain("px-4");
  expect(classes(d)).not.toContain("opacity-50");
  expect(d.props.disabled).toBeFalsy();
  const off: any = Button({ variant: "primary", label: "x", disabled: true });
  expect(off.props.disabled).toBe(true);
  expect(classes(off)).toContain("opacity-50");
});
