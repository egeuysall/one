import type { Options } from "./options";

export function shouldRetry(status: number, attempt: number, options: Options): boolean {
  return options.retryOn.includes(status) && attempt < options.retries;
}
