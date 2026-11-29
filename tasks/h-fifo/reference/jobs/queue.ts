export class Queue {
  private items: string[] = [];

  push(item: string): void {
    if (!this.items.includes(item)) this.items.push(item);
  }

  pop(): string | undefined {
    return this.items.shift();
  }

  peek(): string | undefined {
    return this.items[0];
  }

  get size(): number {
    return this.items.length;
  }
}
