import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import * as store from "../users/store";
import { greet } from "../users/greet";
import { exists } from "../users/exists";
test("renamed", () => {
  expect((store as any).findUserById(2).name).toBe("Lin");
  expect([greet(1), greet(9), exists(1), exists(9)]).toEqual(["Hi Ada", "Hi stranger", true, false]);
  for (const f of ["store", "greet", "exists"]) expect(readFileSync(`users/${f}.ts`, "utf8")).not.toContain("getUser");
});
