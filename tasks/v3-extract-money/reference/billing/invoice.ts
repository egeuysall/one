import { roundMoney } from "./round";

export function invoice(amounts: number[]): number {
  const total = amounts.reduce((a, b) => a + b, 0);
  return roundMoney(total);
}
