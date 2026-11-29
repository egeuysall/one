import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ARMS, type ArmName } from "../src/arms.ts";
import { runLoop } from "../src/loop.ts";
import { scripted } from "../src/model.ts";

const SOURCE = "export const one = () => 1;\n";
async function run(arm: ArmName, commands: object[][], guards = true, rangeEdits = false) {
  const root = mkdtempSync(join(tmpdir(), "guards-"));
  writeFileSync(join(root, "a.ts"), SOURCE);
  try {
    const replies = commands.map((c) => JSON.stringify({ commands: c }));
    const result = await runLoop({ arm: ARMS[arm], model: scripted(replies), root, instruction: "x", budget: { steps: replies.length, inputTokens: 100_000, wallMs: 60_000 }, history: "transcript", seed: 0, replies: "constrained", guards, rangeEdits, typeCheck: false });
    return { result, file: readFileSync(join(root, "a.ts"), "utf8") };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const textEdit = { do: "edit", path: "a.ts", old: "=> 1", new: "=> 2" };
// @1 is the file handle in the action arms' opening map.
const actionEdit = { do: "sub", target: "@1", old: "=> 1", new: "=> 2" };

for (const [arm, edit] of [["text", textEdit], ["map-only", textEdit], ["full", actionEdit], ["actions-only", actionEdit]] as const) {
  test(`${arm}: an edit to unshown code is not run, shows the code, and works when sent again after another reply`, async () => {
    const setup: object[][] = arm === "actions-only" ? [[{ do: "find", query: "one" }]] : [];
    const blocked = await run(arm, [...setup, [edit]]);
    expect(blocked.file).toBe(SOURCE);
    expect(blocked.result.blockedUnseen).toBe(1);
    expect(blocked.result.log.at(-1)!.observation).toContain("=> 1");
    const allowed = await run(arm, [...setup, [edit], [{ do: "run_test" }], [edit]]);
    expect(allowed.file).toBe("export const one = () => 2;\n");
  });
}

test("a failed match returns the current text", async () => {
  const { result } = await run("text", [[{ do: "read", path: "a.ts" }], [{ ...textEdit, old: "nope" }]]);
  expect(result.log.at(-1)!.observation).toContain("noMatch");
  expect(result.log.at(-1)!.observation).toContain("Current code:\na.ts\nexport const one");
});

test("an identical reply is not run twice in a row", async () => {
  const { result } = await run("text", [[{ do: "run_test" }], [{ do: "run_test" }]]);
  expect(result.blockedRepeat).toBe(1);
  expect(result.log[1]!.observation).toContain("identical");
});

test("without guards the old behaviour is unchanged", async () => {
  const { result, file } = await run("text", [[textEdit]], false);
  expect(file).toBe("export const one = () => 2;\n");
  expect(result.blockedUnseen + result.blockedRepeat).toBe(0);
});

test("optional range edits work in the text arm and follow the same guard", async () => {
  const read = [{ do: "read", path: "a.ts" }];
  const put = await run("text", [read, [{ do: "insert_at", path: "a.ts", position: "after", anchor: "=> 1", code: " + 1" }]], true, true);
  expect(put.file).toBe("export const one = () => 1 + 1;\n");
  const cut = await run("text", [read, [{ do: "replace_range", path: "a.ts", from: "() ", to: " 1", code: "() => 3" }]], true, true);
  expect(cut.file).toBe("export const one = () => 3;\n");
  const blind = await run("text", [[{ do: "replace_range", path: "a.ts", from: "() ", to: " 1", code: "() => 3" }]], true, true);
  expect(blind.file).toBe(SOURCE);
  expect(blind.result.blockedUnseen).toBe(1);
});
