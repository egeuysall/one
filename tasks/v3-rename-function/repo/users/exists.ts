import { getUser } from "./store";

export function exists(id: number): boolean {
  return getUser(id) !== undefined;
}
