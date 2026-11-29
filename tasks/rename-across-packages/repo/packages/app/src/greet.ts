import { getUser } from "../../core/src/users";

export function greet(id: string): string {
  return `Hello, ${getUser(id)?.name ?? "stranger"}`;
}
