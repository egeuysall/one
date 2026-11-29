import { expect, test } from "bun:test";
import { defaultOptions } from "../net/options";
import { shouldRetry } from "../net/retry";
test("retry", () => {
  expect(defaultOptions as any).toEqual({ timeoutMs: 10000, retries: 2, retryOn: [429, 503] });
  const o: any = { ...defaultOptions, retryOn: [500] };
  expect([shouldRetry(429, 0, defaultOptions), shouldRetry(503, 2, defaultOptions), shouldRetry(500, 0, o), shouldRetry(503, 0, o)]).toEqual([true, false, true, false]);
});
