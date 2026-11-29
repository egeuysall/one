export type Listener = (value: string) => void;

export class Emitter {
  private listeners: Listener[] = [];

  on(listener: Listener): () => void {
    this.listeners.push(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.listeners.splice(this.listeners.indexOf(listener), 1);
    };
  }

  count(): number {
    return this.listeners.length;
  }

  emit(value: string): void {
    for (const l of this.listeners) l(value);
  }
}
