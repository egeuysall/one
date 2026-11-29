import { findUser } from "../../core/src/users";

export function greet(id: string): string {
  return `Hello, ${findUser(id)?.name ?? "stranger"}`;
}
