export type Item = { name: string; price: number };

export const makeItem = (name: string, price: number): Item => ({ name, price });
