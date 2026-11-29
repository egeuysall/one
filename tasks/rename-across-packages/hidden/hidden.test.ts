import { expect, test } from "bun:test";
import * as users from "../packages/core/src/users";
import { greet } from "../packages/app/src/greet";
import { exists, initials } from "../packages/app/src/badge";
test("renamed", () => {
  expect((users as any).getUser).toBeUndefined();
  expect((users as any).findUser("1").name).toBe("Ada");
  expect([greet("2"), initials("1"), exists("9")]).toEqual(["Hello, Lin", "A", false]);
});
