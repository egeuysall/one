export type Item = { name: string; price: number; quantity: number };

export const makeItem = (name: string, price: number, quantity = 1): Item => ({ name, price, quantity });
