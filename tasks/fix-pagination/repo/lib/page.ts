export type Page<T> = { items: T[]; pages: number };

/** Pages are numbered from 1. */
export function paginate<T>(all: T[], page: number, size: number): Page<T> {
  const start = page * size;
  return { items: all.slice(start, start + size), pages: Math.floor(all.length / size) };
}
