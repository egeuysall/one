import { expect, test } from "bun:test";
import { defaults } from "../server/config";
import { load } from "../server/load";
import { toUrl } from "../server/url";
test("renamed property", () => {
  expect(Object.keys(defaults).sort()).toEqual(["hostname", "port"]);
  expect(toUrl(load({ port: 3000 }))).toBe("http://localhost:3000");
});
