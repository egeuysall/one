import { expect, test } from "bun:test";
import { Queue } from "../jobs/queue";
test("fifo", () => {
  const q: any = new Queue();
  q.push("a"); q.push("b"); q.push("a");
  expect([q.size, q.peek(), q.size, q.pop(), q.pop(), q.pop()]).toEqual([2, "a", 2, "a", "b", undefined]);
});
