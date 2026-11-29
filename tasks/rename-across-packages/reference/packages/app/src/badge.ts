import { findUser } from "../../core/src/users";

export const initials = (id: string) => findUser(id)?.name.slice(0, 1) ?? "?";
export const exists = (id: string) => findUser(id) !== undefined;
