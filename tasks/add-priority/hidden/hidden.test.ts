import { expect, test } from "bun:test";
import { createTodo } from "../todo/create";
import { openTodos } from "../todo/list";
test("priority", () => {
  const a = createTodo("a"), b = createTodo("b", "high"), c = createTodo("c"), d = createTodo("d", "high");
  expect(a.priority).toBe("low");
  expect(openTodos([a, b, c, d]).map((t) => t.title)).toEqual(["b", "d", "a", "c"]);
});
