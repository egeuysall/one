import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dataDir, env } from "./index.ts";

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
const home = () => { const d = mkdtempSync(join(tmpdir(), "vyke-home-")); made.push(d); return d; };

test("the data folder is ~/.vyke, and a folder from before the rename is moved there, once, with everything in it", () => {
  const h = home();
  mkdirSync(join(h, ".vyke/projects"), { recursive: true });
  writeFileSync(join(h, ".vyke/settings.json"), '{"model":"small"}');
  expect(dataDir(h)).toBe(join(h, ".one"));
  expect(existsSync(join(h, ".vyke"))).toBe(false);
  expect(readFileSync(join(h, ".one/settings.json"), "utf8")).toBe('{"model":"small"}');
  expect(existsSync(join(h, ".one/projects"))).toBe(true);
  // A second call, or a new folder next to an old one, never overwrites.
  mkdirSync(join(h, ".acts"));
  expect(dataDir(h)).toBe(join(h, ".one"));
  expect(existsSync(join(h, ".acts"))).toBe(true);
});

test("the oldest folder (.acts) moves too, and a fresh machine has no folder yet and nothing is created", () => {
  const old = home();
  mkdirSync(join(old, ".acts"));
  expect(dataDir(old)).toBe(join(old, ".one"));
  expect(existsSync(join(old, ".one"))).toBe(true);
  const h = home();
  expect(dataDir(h)).toBe(join(h, ".one"));
  expect(existsSync(join(h, ".one"))).toBe(false);
});

test("settings come from ONE_ names, and the older VYKE_ and ACTS_ names still work, newest first", () => {
  expect(env("MODEL", { ACTS_MODEL: "mini" })).toBe("mini");
  expect(env("MODEL", { VYKE_MODEL: "small", ACTS_MODEL: "mini" })).toBe("small");
  expect(env("MODEL", { ONE_MODEL: "pro", VYKE_MODEL: "small", ACTS_MODEL: "mini" })).toBe("pro");
  expect(env("MODEL", {})).toBeUndefined();
});
