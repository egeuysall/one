import { settings } from "./settings";

export function delays(): number[] {
  return Array.from({ length: settings.retries }, (_, i) => (settings.backoff === "linear" ? (i + 1) * 100 : 0));
}
