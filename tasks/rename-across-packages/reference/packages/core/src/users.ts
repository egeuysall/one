export type User = { id: string; name: string };
const USERS: User[] = [{ id: "1", name: "Ada" }, { id: "2", name: "Lin" }];

export function findUser(id: string): User | undefined {
  return USERS.find((u) => u.id === id);
}
