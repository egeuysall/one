import { expect, test } from "bun:test";
import { render } from "ink-testing-library";
import { Answer, FileDiff, Menu, StatusBar, UserLine } from "./transcript";
import { slashItems } from "@/lib/menu";

const strip = (text: string | undefined) => (text ?? "").replace(/\u001B\[[0-9;]*m/g, "");

test("a new file shows its name, how much was added, and numbered lines", () => {
  const { lastFrame } = render(<FileDiff change={{ path: "src/a.ts", before: null, after: "export const a = 1;\nexport const b = 2;\n" }} />);
  const frame = strip(lastFrame());
  expect(frame).toContain("src/a.ts");
  expect(frame).toContain("new file");
  expect(frame).toContain("+2");
  expect(frame).toMatch(/1 \+ export const a = 1;/);
  expect(frame).toMatch(/2 \+ export const b = 2;/);
});

test("a changed file counts what was removed too, and keeps old line numbers for removed lines", () => {
  const { lastFrame } = render(<FileDiff change={{ path: "src/a.ts", before: "one\ntwo\nthree\n", after: "one\n2\nthree\n" }} />);
  const frame = strip(lastFrame());
  expect(frame).toContain("changed");
  expect(frame).toContain("+1");
  expect(frame).toContain("-1");
  expect(frame).toMatch(/2 - two/);
  expect(frame).toMatch(/2 \+ 2/);
});

test("the status bar names the model, effort and permissions, and drops the hints when narrow", () => {
  const wide = strip(render(<StatusBar model="pro" effort="high" permissions="bypass" width={90} held={0} cwd="~/Developer/one" />).lastFrame());
  expect(wide).toContain("~/Developer/one");
  expect(wide).toContain("pro");
  expect(wide).toContain("high");
  expect(wide).toContain("bypass");
  expect(wide).toContain("shift+tab");
  const narrow = strip(render(<StatusBar model="mini" effort="low" permissions="plan" width={30} held={0} />).lastFrame());
  expect(narrow).toContain("plan");
  expect(narrow).not.toContain("shift+tab");
  expect(strip(render(<StatusBar model="pro" effort="high" permissions="ask" width={80} held={2} />).lastFrame())).toContain("2 lines held");
});

test("the menu marks the highlighted row, shows tags, and says nothing when empty", () => {
  const items = slashItems("/m", true, [{ name: "mentor", description: "teach me", body: "b", from: "" }], [{ name: "docs", connected: true, tools: 3 }]);
  const frame = strip(render(<Menu items={items} selected={0} hint="up and down choose" />).lastFrame());
  expect(frame).toContain("/model");
  expect(frame).toContain("/mcp docs");
  expect(frame).toContain("disconnect (3 tools)");
  expect(frame).toMatch(/\/mentor\s+skill\s+teach me/);
  expect(frame).not.toContain("/quit");
  expect(strip(render(<Menu items={[]} selected={0} hint="x" />).lastFrame())).toBe("");
});

test("your message has an accent bar and no background colour", () => {
  const frame = render(<UserLine width={30}>make a function</UserLine>).lastFrame() ?? "";
  expect(strip(frame)).toContain("▌ make a function");
  // No background escape codes (48;...) anywhere: it sits on the terminal's own background.
  expect(frame).not.toMatch(/\u001B\[(48|4[0-7])/);
});

test("the status bar shows connected servers and the skills waiting for the next request", () => {
  const frame = strip(render(<StatusBar model="pro" effort="high" permissions="bypass" width={90} held={0} mcp={2} skills={["humanizer"]} />).lastFrame());
  expect(frame).toContain("mcp 2");
  expect(frame).toContain("/humanizer");
});

test("an answer marks success, failure or plain talk, and keeps control codes off the screen", () => {
  expect(strip(render(<Answer tone="ok">built 2</Answer>).lastFrame())).toContain("✓ built 2");
  expect(strip(render(<Answer tone="failed">no</Answer>).lastFrame())).toContain("✗ no");
  expect(strip(render(<Answer tone="plain">Hello!</Answer>).lastFrame())).toContain("◆ Hello!");
  expect(strip(render(<Answer tone="plain">{"a\u001B[31mred"}</Answer>).lastFrame())).toContain("a[31mred");
});
