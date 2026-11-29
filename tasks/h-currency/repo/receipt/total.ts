import type { Line } from "./line";
import { formatCents } from "./money";

export const renderTotal = (lines: Line[]) => `Total: ${formatCents(lines.reduce((s, l) => s + l.cents, 0))}`;
