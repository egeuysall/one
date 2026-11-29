export class Queue {
  private items: string[] = [];

  push(item: string): void {
    this.items.push(item);
  }

  pop(): string | undefined {
    return this.items.pop();
  }

  get size(): number {
    return this.items.length;
  }
}
