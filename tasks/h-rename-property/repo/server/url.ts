import type { Cfg } from "./config";

export const toUrl = (c: Cfg) => `http://${c.host}:${c.port}`;
