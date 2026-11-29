import { roundMoney } from "./round";

export function refund(paid: number, share: number): number {
  return roundMoney(paid * share);
}
