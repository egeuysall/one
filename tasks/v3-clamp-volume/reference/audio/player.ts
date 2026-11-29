export class Player {
  volume = 50;

  setVolume(value: number): void {
    if (Number.isNaN(value)) return;
    this.volume = Math.round(Math.min(100, Math.max(0, value)));
  }
}
