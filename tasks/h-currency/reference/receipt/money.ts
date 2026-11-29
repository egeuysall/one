export type Currency = "USD" | "EUR";

export function formatCents(cents: number, currency: Currency = "USD"): string {
  const amount = (cents / 100).toFixed(2);
  return currency === "EUR" ? `${amount} €` : `$${amount}`;
}
