import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { label } from "../text/label";
import { route } from "../text/route";
import { slugify } from "../text/slug";
test("shared slug", () => {
  expect(slugify(" - Hello  World - ")).toBe("hello-world");
  expect(label("A B")).toBe("tag:a-b");
  expect(route("A B")).toBe("/posts/a-b");
  for (const f of ["text/label.ts", "text/route.ts"]) expect(readFileSync(f, "utf8")).not.toContain("toLowerCase");
});
