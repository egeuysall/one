import type { Todo } from "./types";

let next = 1;
export function createTodo(title: string): Todo {
  return { id: String(next++), title, done: false };
}
