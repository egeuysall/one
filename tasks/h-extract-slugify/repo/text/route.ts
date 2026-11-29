export function route(title: string): string {
  const slug = title.trim().toLowerCase().replace(/\s+/g, "-");
  return `/posts/${slug}`;
}
