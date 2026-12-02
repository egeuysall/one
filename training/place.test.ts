// Where new functions go. No model and no sandbox. The temporary projects are left for the system to clean up.
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Stage } from "../packages/harness/src/stage.ts";
import { canHold, chooseHome } from "./prompt.ts";

function stage(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "acts-home-"));
  for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
  return new Stage(root);
}
const NEXT = {
  "package.json": '{"dependencies":{"next":"16.0.0"}}',
  "app/page.tsx": "export default function Page() {\n  return null;\n}\n",
  "app/api/shipping/route.ts": "export function GET() {\n  return new Response();\n}\n",
  "app/actions/shipping.ts": '"use server";\nexport async function saveShipping() {}\n',
  "lib/cart.ts": "export function cartTotal(prices: number[]): number {\n  return prices.reduce((sum, price) => sum + price, 0);\n}\n",
  "lib/dates.ts": "export function formatDate(date: string): string {\n  return date.slice(0, 10);\n}\n",
};
const home = (files: Record<string, string>, head: string, doc = "") => chooseHome(stage(files), { head, doc });

describe("choosing a file", () => {
  test("goes to the file that talks about the same thing", () => {
    expect(home(NEXT, "export function cartCount(prices: number[]): number {", "How many prices are in the cart.").file).toBe("lib/cart.ts");
    expect(home(NEXT, "export function formatYear(date: string): string {").file).toBe("lib/dates.ts");
  });
  test("never a page, a route or a server action, even when the words match", () => {
    expect(home(NEXT, "export function hasFreeShipping(total: number): boolean {", "Free shipping from 50.").file).toBe("lib/free-shipping.ts");
  });
  test("a new Next.js project gets a lib folder", () => {
    const files = { "package.json": NEXT["package.json"], "src/app/page.tsx": NEXT["app/page.tsx"] };
    expect(home(files, "export function slugify(text: string): string {").file).toBe("src/lib/slugify.ts");
  });
  test("uses the helper folder a project already has, wherever it is", () => {
    const files = { "apps/web/src/lib/auth.ts": "export const role = 1;\n" };
    expect(home(files, "export function square(n: number): number {").file).toBe("apps/web/src/lib/square.ts");
  });
  test("an empty project gets one.ts", () => expect(home({}, "export function square(n: number): number {").file).toBe("one.ts"));
});

describe("files that cannot take a function", () => {
  test("packages, aliases, directives and code that runs on import", () => {
    expect(canHold("lib/a.ts", 'import type { X } from "zod";\nimport { y } from "./y.ts";\nexport const a = y;\n')).toBe(true);
    for (const code of ['import { z } from "zod";\n', 'import { db } from "@/lib/db";\n', '"use client";\n', 'console.log("starting");\n']) expect(canHold("lib/a.ts", code)).toBe(false);
    for (const path of ["middleware.ts", "app/x/route.ts", "convex/users.ts", "pages/index.ts", "components/a.tsx"]) expect(canHold(path, "export const a = 1;\n")).toBe(false);
  });
});
