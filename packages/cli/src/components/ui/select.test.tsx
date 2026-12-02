import { expect, test } from "bun:test";
import { render } from "ink-testing-library";
import { Select } from "./select";

const items = [
  { value: "mini", label: "mini", hint: "ten" },
  { value: "small", label: "small", hint: "hundred" },
  { value: "pro", label: "pro", hint: "best" },
];
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

test("hints line up, the current value is marked and starts highlighted", () => {
  const { lastFrame } = render(<Select title="model" items={items} current="pro" onSelect={() => {}} />);
  const rows = (lastFrame() ?? "").split("\n").filter((l) => /ten|hundred|best/.test(l));
  expect(rows).toHaveLength(3);
  const columns = rows.map((r) => Math.max(r.indexOf("ten"), r.indexOf("hundred"), r.indexOf("best")));
  expect(new Set(columns).size).toBe(1);
  expect(rows[2]).toContain("› pro");
  expect(rows[2]).toContain("✓");
  expect(rows[0]).not.toContain("✓");
});

test("arrows move, enter picks, escape leaves, and a digit picks directly", async () => {
  const picked: string[] = [];
  let left = 0;
  const { stdin } = render(<Select title="model" items={items} current="mini" onSelect={(v) => picked.push(v)} onCancel={() => left++} />);
  await tick();
  stdin.write("\u001B[B");
  await tick();
  stdin.write("\r");
  await tick();
  stdin.write("3");
  await tick();
  stdin.write("\u001B");
  await tick(80);
  expect(picked).toEqual(["small", "pro"]);
  expect(left).toBe(1);
});
