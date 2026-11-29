import { expect, test } from "bun:test";
import { buildArgv, createArgs } from "../src/index.ts";

const allow = { test: ["bun", "test"] };

test("allowed command with a path argument", () => {
  expect(buildArgv(allow, "test", ["packages/engine"])).toEqual(["bun", "test", "packages/engine"]);
});

test.each(["rm", "constructor", "__proto__", "toString"])("rejects command %s", (name) => {
  expect(() => buildArgv(allow, name, [])).toThrow();
});

test.each(["--preload=x", "-e", "a;rm", "$(id)", "a b", "../x", "a/../../x", "/etc/passwd", ""])("rejects argument %p", (arg) => {
  expect(() => buildArgv(allow, "test", [arg])).toThrow();
});

test("create arguments never mount, forward env, or grant network", () => {
  const args = createArgs("img:1");
  for (const bad of ["-v", "--volume", "--mount", "--privileged", "--env-file", "--add-host", "--device"]) expect(args).not.toContain(bad);
  expect(args[args.indexOf("--network") + 1]).toBe("none");
  expect(args.filter((a) => a === "--env")).toHaveLength(1);
  expect(() => createArgs("--privileged")).toThrow();
});
