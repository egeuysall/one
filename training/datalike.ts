// Tells files that are mostly data (translations, tables, card lists, icon sets) from files that are mostly code.
// They pass the other filters but teach a code model little.

/** A line that only states a value: `name: "x",` or `"x",` or `[1, 2],` or a lone bracket. */
const VALUE_LINE = /^\s*(?:(?:["'`]?[\w$.\- ]+["'`]?|\[[^\]]*\])\s*:\s*)?(?:(?:["'`](?:\\.|[^"'`\\])*["'`]|-?\d[\d_.]*|true|false|null|undefined)\s*,?|[\[{(]|[\]})]+[,;]?)\s*$|^\s*(?:\[|\{)(?:[^()=>]*)(?:\]|\}),?\s*$/;

/** True when most of a file's lines only state values. Short files are never called data. */
export function dataLike(text: string, share = 0.7, minimum = 60): boolean {
  const lines = text.split("\n").filter((line) => line.trim() && !/^\s*(\/\/|\/\*|\*)/.test(line));
  if (lines.length < minimum) return false;
  return lines.filter((line) => VALUE_LINE.test(line)).length / lines.length > share;
}
