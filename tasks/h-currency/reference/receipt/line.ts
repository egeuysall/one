import { formatCents, type Currency } from "./money";

export type Line = { name: string; cents: number };
export const renderLine = (l: Line, currency?: Currency) => `${l.name}: ${formatCents(l.cents, currency)}`;
