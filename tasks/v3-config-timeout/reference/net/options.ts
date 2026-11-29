export type Options = {
  timeoutMs: number;
  retries: number;
  retryOn: number[];
};

export const defaultOptions: Options = {
  timeoutMs: 10000,
  retries: 2,
  retryOn: [429, 503],
};
