import { defaults, type Cfg } from "./config";

export function load(over: Partial<Cfg>): Cfg {
  return { ...defaults, ...over };
}
