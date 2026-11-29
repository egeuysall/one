import type { Line } from "./line";
import { formatCents, type Currency } from "./money";

export const renderTotal = (lines: Line[], currency?: Currency) => `Total: ${formatCents(lines.reduce((s, l) => s + l.cents, 0), currency)}`;
