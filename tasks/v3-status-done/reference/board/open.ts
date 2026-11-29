import type { Status } from "./status";

export function isOpen(s: Status): boolean {
  return s !== "done" && s !== "archived";
}
