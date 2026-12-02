import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULTS, load } from "./settings.ts";

const saved = { ...process.env };
afterEach(() => { for (const k of ["ONE_SETTINGS", "ONE_MODEL", "ONE_EFFORT", "ONE_PERMISSIONS", "ONE_THEME"]) delete process.env[k]; Object.assign(process.env, saved); });

const file = (text?: string) => {
  const path = join(mkdtempSync(join(tmpdir(), "acts-settings-")), "settings.json");
  if (text !== undefined) writeFileSync(path, text);
  process.env.ONE_SETTINGS = path;
  return path;
};

test("defaults are the best model, the most effort, and no questions", () => {
  file();
  expect(load()).toEqual(DEFAULTS);
  expect(DEFAULTS).toEqual({ model: "pro", effort: "high", permissions: "bypass", theme: "brand" });
});

test("reads the file, ignores values it does not know, and the environment wins for one run", () => {
  file(JSON.stringify({ model: "small", effort: "extreme", permissions: "ask", theme: "nord" }));
  expect(load()).toEqual({ model: "small", effort: "high", permissions: "ask", theme: "nord" });
  process.env.ONE_MODEL = "mini";
  process.env.ONE_PERMISSIONS = "nope";
  expect(load()).toEqual({ model: "mini", effort: "high", permissions: "bypass", theme: "nord" });
  process.env.ONE_THEME = "pink";
  expect(load().theme).toBe("brand");
});

test("a broken file is the defaults", () => {
  file("{not json");
  expect(load()).toEqual(DEFAULTS);
  expect(readFileSync(process.env.ONE_SETTINGS!, "utf8")).toBe("{not json");
});
