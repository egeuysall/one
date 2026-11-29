import { slugify } from "./slug";

export function label(name: string): string {
  return `tag:${slugify(name)}`;
}
