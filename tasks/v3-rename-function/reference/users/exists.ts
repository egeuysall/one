import { findUserById } from "./store";

export function exists(id: number): boolean {
  return findUserById(id) !== undefined;
}
