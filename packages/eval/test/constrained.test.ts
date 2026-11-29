import { expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ARMS, replySchema, runLoop, type Model } from "@repo/harness";
import { loadTask, workspaceCopy } from "../src/index.ts";

const task = loadTask(join(import.meta.dir, "../../../tasks/fix-pagination"));
const budget = { steps: 6, inputTokens: 100_000, wallMs: 30_000 };
const json = (...commands: object[]) => JSON.stringify({ commands });

test("the schema only offers targets that exist, and handle commands only once handles exist", () => {
  const without = JSON.stringify(replySchema(ARMS.full, ["a.ts"], []));
  expect(without).not.toContain('"sub"');
  const withHandles = JSON.stringify(replySchema(ARMS.full, ["a.ts"], ["@1", "@2"]));
  expect(withHandles).toContain('"enum":["@1","@2"]');
  const text = JSON.stringify(replySchema(ARMS.text, ["a.ts"], []));
  expect(text).toContain('"enum":["a.ts"]');
  expect(text).not.toContain('"show"');
  expect(text).not.toContain('"rename"');
});

test.each(["text", "full"] as const)("%s arm solves the task through constrained replies", async (name) => {
  const root = workspaceCopy(task);
  let step = 0;
  const schemas: unknown[] = [];
  const model: Model = { name: "s", async chat(messages, _seed, schema) {
    schemas.push(schema);
    const n = step++;
    const handle = /(@\d+) export fn paginate/.exec(messages.map((m) => m.content).join("\n"))?.[1] ?? "";
    const edit = (old: string, next: string) => (name === "text" ? { do: "edit", path: "lib/page.ts", old, new: next } : { do: "sub", target: handle, old, new: next });
    const text = n === 0 ? json(name === "text" ? { do: "read", path: "lib/page.ts" } : { do: "find", query: "paginate" }) : json(edit("page * size", "(Math.max(1, page) - 1) * size"), edit("Math.floor", "Math.ceil"), { do: "done", summary: "fixed" });
    return { text, inputTokens: 0, outputTokens: 1, ms: 1 };
  } };
  const r = await runLoop({ arm: ARMS[name], model, root, instruction: task.text, budget, history: "transcript", seed: 1, replies: "constrained" });
  expect(r).toMatchObject({ finished: true, rejected: 0, rolledBack: 0, steps: 2 });
  expect(schemas.every(Boolean)).toBe(true);
  expect(readFileSync(join(root, "lib/page.ts"), "utf8")).toBe(readFileSync(join(task.dir, "reference/lib/page.ts"), "utf8"));
  rmSync(root, { recursive: true, force: true });
});
