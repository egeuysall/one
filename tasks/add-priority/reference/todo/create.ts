import type { Todo } from "./types";

let next = 1;
export function createTodo(title: string, priority: Todo["priority"] = "low"): Todo {
  return { id: String(next++), title, done: false, priority };
}
