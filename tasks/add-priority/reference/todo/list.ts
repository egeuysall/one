import type { Todo } from "./types";

export function openTodos(all: Todo[]): Todo[] {
  const open = all.filter((t) => !t.done);
  return [...open.filter((t) => t.priority === "high"), ...open.filter((t) => t.priority === "low")];
}
