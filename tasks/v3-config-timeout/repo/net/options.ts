export type Options = {
  timeoutMs: number;
  retries: number;
};

export const defaultOptions: Options = {
  timeoutMs: 1000,
  retries: 2,
};
