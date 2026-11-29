export class Cache {
  private data = new Map<string, number>();

  constructor(private max = 100) {}

  set(key: string, value: number): void {
    this.data.delete(key);
    this.data.set(key, value);
    if (this.data.size > this.max) this.data.delete(this.data.keys().next().value!);
  }

  get(key: string): number | undefined {
    return this.data.get(key);
  }
}
