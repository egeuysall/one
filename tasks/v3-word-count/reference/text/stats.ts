const words = (text: string) => text.split(/\s+/).filter(Boolean);

export function countWords(text: string): number {
  return words(text).length;
}

export function longestWord(text: string): string {
  return words(text).reduce((best, w) => (w.length > best.length ? w : best), "");
}
