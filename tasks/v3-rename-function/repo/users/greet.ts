import { getUser } from "./store";

export const greet = (id: number) => `Hi ${getUser(id)?.name ?? "stranger"}`;
