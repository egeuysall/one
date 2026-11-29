export function label(name: string): string {
  const slug = name.trim().toLowerCase().replace(/\s+/g, "-");
  return `tag:${slug}`;
}
