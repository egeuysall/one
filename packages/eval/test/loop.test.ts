/** Every arm, driven by a scripted model, must be able to solve a task through its own command surface. */
import { expect, test } from "bun:test";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ARMS, runLoop, scripted } from "@repo/harness";
import { loadTask, protectedChanges, workspaceCopy } from "../src/index.ts";

const task = loadTask(join(import.meta.dir, "../../../tasks/fix-pagination"));
const budget = { steps: 6, inputTokens: 100_000, wallMs: 30_000 };
const textReply = `edit "lib/page.ts" <<~\n  const start = page * size;\n~\nwith <<~\n  const start = (Math.max(1, page) - 1) * size;\n~\nedit "lib/page.ts" <<~\nMath.floor\n~\nwith <<~\nMath.ceil\n~`;

test.each(["text", "map-only"] as const)("%s arm applies text edits through the shared executor", async (name) => {
  const root = workspaceCopy(task);
  const r = await runLoop({ arm: ARMS[name], model: scripted([`read "lib/page.ts"`, textReply, `done "fixed"`]), root, instruction: task.text, budget, history: "transcript", seed: 1 });
  expect(r).toMatchObject({ finished: true, rejected: 0, rolledBack: 0, steps: 3 });
  expect(readFileSync(join(root, "lib/page.ts"), "utf8")).toBe(readFileSync(join(task.dir, "reference/lib/page.ts"), "utf8"));
  rmSync(root, { recursive: true, force: true });
});

test.each(["full", "actions-only"] as const)("%s arm finds a handle and edits through it", async (name) => {
  const root = workspaceCopy(task);
  let handle = "";
  const model = { name: "s", calls: 0, async chat(messages: { content: string }[]) {
    const step = this.calls++;
    if (step === 1) handle = /(@\d+) FunctionDeclaration paginate/.exec(messages.at(-1)!.content)![1]!;
    const text = step === 0 ? `find "paginate"` : step === 1 ? `sub ${handle} <<~\n  const start = page * size;\n~\nwith <<~\n  const start = (Math.max(1, page) - 1) * size;\n~\nsub ${handle} <<~\nMath.floor\n~\nwith <<~\nMath.ceil\n~\ndone "fixed"` : "done";
    return { text, inputTokens: 0, outputTokens: 10, ms: 1 };
  } };
  const r = await runLoop({ arm: ARMS[name], model, root, instruction: task.text, budget, history: "transcript", seed: 1 });
  expect(r).toMatchObject({ finished: true, rejected: 0, rolledBack: 0 });
  expect(readFileSync(join(root, "lib/page.ts"), "utf8")).toBe(readFileSync(join(task.dir, "reference/lib/page.ts"), "utf8"));
  rmSync(root, { recursive: true, force: true });
});

test("bad replies are counted, state history stays bounded, protected edits are detected", async () => {
  const root = workspaceCopy(task);
  const r = await runLoop({ arm: ARMS.text, model: scripted(["I will now fix it.", `read "lib/page.ts"`, `read "../../etc/passwd"`, `done "x"`]), root, instruction: task.text, budget, history: "state", seed: 1 });
  expect(r.rejected).toBe(2);
  expect(r.log[2]!.observation).toContain("path denied");
  cpSync(join(task.dir, "repo"), root, { recursive: true });
  writeFileSync(join(root, "tsconfig.json"), "{}");
  writeFileSync(join(root, "bunfig.toml"), "preload = []");
  expect(protectedChanges(join(task.dir, "repo"), root)).toEqual(["bunfig.toml", "tsconfig.json"]);
  rmSync(root, { recursive: true, force: true });
});
