import { settings } from "./settings";

export function delays(): number[] {
  return Array.from({ length: settings.retries }, () => 0);
}
