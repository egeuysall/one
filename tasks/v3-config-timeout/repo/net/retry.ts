import type { Options } from "./options";

export function shouldRetry(status: number, attempt: number, options: Options): boolean {
  return status === 503 && attempt < options.retries;
}
