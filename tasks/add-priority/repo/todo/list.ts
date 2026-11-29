import type { Todo } from "./types";

export function openTodos(all: Todo[]): Todo[] {
  return all.filter((t) => !t.done);
}
