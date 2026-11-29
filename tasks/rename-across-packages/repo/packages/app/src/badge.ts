import { getUser } from "../../core/src/users";

export const initials = (id: string) => getUser(id)?.name.slice(0, 1) ?? "?";
export const exists = (id: string) => getUser(id) !== undefined;
