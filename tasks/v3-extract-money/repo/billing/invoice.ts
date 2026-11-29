export function invoice(amounts: number[]): number {
  const total = amounts.reduce((a, b) => a + b, 0);
  return Math.round(total * 100) / 100;
}
