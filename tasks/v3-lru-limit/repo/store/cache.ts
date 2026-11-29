export class Cache {
  private data = new Map<string, number>();

  set(key: string, value: number): void {
    this.data.set(key, value);
  }

  get(key: string): number | undefined {
    return this.data.get(key);
  }
}
