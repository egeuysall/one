import { expect, test } from "bun:test";
import { render } from "ink-testing-library";
import { Logo, logoFrame, LOGO_WIDTH, SPREAD } from "./logo";

test("one small dot splits into three and comes back, in a fixed width", () => {
  const frames = SPREAD.map((_, i) => logoFrame(i));
  expect(new Set(frames.map((f) => f.length))).toEqual(new Set([LOGO_WIDTH]));
  expect(frames[0]).toBe("  ∙  ");
  expect(frames[SPREAD.indexOf(1)]).toBe(" ∙∙∙ ");
  expect(frames[SPREAD.indexOf(2)]).toBe("∙ ∙ ∙");
  expect(new Set(frames.map((f) => [...f].filter((c) => c !== " ").length))).toEqual(new Set([1, 3]));
  const gaps = [...SPREAD];
  for (let i = 1; i < gaps.length; i++) expect(Math.abs(gaps[i]! - gaps[i - 1]!)).toBeLessThanOrEqual(1);
  expect(logoFrame(SPREAD.length)).toBe(logoFrame(0));
});

test("it draws", () => expect(render(<Logo />).lastFrame()?.trim()).toBe("∙"));
