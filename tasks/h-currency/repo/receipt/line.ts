import { formatCents } from "./money";

export type Line = { name: string; cents: number };
export const renderLine = (l: Line) => `${l.name}: ${formatCents(l.cents)}`;
