import { expect, test } from "bun:test";
import { settings } from "../net/settings";
import { delays } from "../net/retry";
test("backoff", () => {
  expect([settings.retries, settings.timeoutMs, settings.backoff]).toEqual([3, 5000, "linear"]);
  expect(delays()).toEqual([100, 200, 300]);
  settings.backoff = "none";
  expect(delays()).toEqual([0, 0, 0]);
});
