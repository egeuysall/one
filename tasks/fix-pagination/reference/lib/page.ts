export type Page<T> = { items: T[]; pages: number };

/** Pages are numbered from 1. */
export function paginate<T>(all: T[], page: number, size: number): Page<T> {
  const start = (Math.max(1, page) - 1) * size;
  return { items: all.slice(start, start + size), pages: Math.ceil(all.length / size) };
}
