import { findUserById } from "./store";

export const greet = (id: number) => `Hi ${findUserById(id)?.name ?? "stranger"}`;
