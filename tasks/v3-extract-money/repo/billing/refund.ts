export function refund(paid: number, share: number): number {
  return Math.round(paid * share * 100) / 100;
}
