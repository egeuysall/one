export type Listener = (value: string) => void;

export class Emitter {
  private listeners: Listener[] = [];

  on(listener: Listener): void {
    this.listeners.push(listener);
  }

  emit(value: string): void {
    for (const l of this.listeners) l(value);
  }
}
