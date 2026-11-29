import type { Cfg } from "./config";

export const toUrl = (c: Cfg) => `http://${c.hostname}:${c.port}`;
