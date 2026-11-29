import { slugify } from "./slug";

export function route(title: string): string {
  return `/posts/${slugify(title)}`;
}
