export type User = { id: number; name: string };

const users: User[] = [{ id: 1, name: "Ada" }, { id: 2, name: "Lin" }];

export function getUser(id: number): User | undefined {
  return users.find((u) => u.id === id);
}
