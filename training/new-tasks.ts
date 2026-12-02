// New-function tasks written before any model run on them. Names do not repeat earlier tiny-task or prompt sets.
// `lines` are the prompt. `hidden` are checked afterwards and never shown to the agent.
export type NewTask = { id: string; lines: string[]; hidden: string[] };
const t = (id: string, lines: string[], hidden: string[]): NewTask => ({ id, lines, hidden });

export const NEW_TASKS: NewTask[] = [
  t("cube", ["cube(2) => 8", "cube(3) => 27", "cube(-1) => -1"], ["cube(0) => 0", "cube(4) => 64", "cube(-3) => -27"]),
  t("increment", ["increment(1) => 2", "increment(9) => 10", "increment(-5) => -4"], ["increment(0) => 1", "increment(100) => 101", "increment(-1) => 0"]),
  t("decrement", ["decrement(5) => 4", "decrement(0) => -1", "decrement(10) => 9"], ["decrement(1) => 0", "decrement(-4) => -5", "decrement(100) => 99"]),
  t("isZero", ["isZero(0) => true", "isZero(1) => false", "isZero(-3) => false"], ["isZero(2) => false", "isZero(100) => false", "isZero(-1) => false"]),
  t("isNegative", ["isNegative(-4) => true", "isNegative(7) => false", "isNegative(0) => false"], ["isNegative(-1) => true", "isNegative(1) => false", "isNegative(-100) => true"]),
  t("difference", ["difference(10, 3) => 7", "difference(3, 10) => -7", "difference(5, 5) => 0"], ["difference(100, 1) => 99", "difference(0, 8) => -8", "difference(-2, -6) => 4"]),
  t("isEqual", ["isEqual(1, 1) => true", "isEqual(2, 3) => false", "isEqual(0, 0) => true"], ["isEqual(-1, 1) => false", "isEqual(9, 9) => true", "isEqual(4, 2) => false"]),
  t("trimText", ['trimText("  hi  ") => "hi"', 'trimText("a ") => "a"', 'trimText("ok") => "ok"'], ['trimText("   x y   ") => "x y"', 'trimText("") => ""', 'trimText("  B") => "B"']),
  t("textLength", ['textLength("abc") => 3', 'textLength("") => 0', 'textLength("hello") => 5'], ['textLength("a b") => 3', 'textLength("z") => 1', 'textLength("1234567") => 7']),
  t("firstChar", ['firstChar("cat") => "c"', 'firstChar("Dog") => "D"', 'firstChar("x") => "x"'], ['firstChar("hello") => "h"', 'firstChar("9a") => "9"', 'firstChar("Zed") => "Z"']),
  t("exclaim", ['exclaim("hi") => "hi!"', 'exclaim("wow") => "wow!"', 'exclaim("") => "!"'], ['exclaim("a b") => "a b!"', 'exclaim("Yes") => "Yes!"', 'exclaim("!") => "!!"']),
  t("joinWords", ['joinWords(["a", "b"]) => "a b"', 'joinWords(["hello"]) => "hello"', 'joinWords([]) => ""'], ['joinWords(["x", "y", "z"]) => "x y z"', 'joinWords(["Hi", "Bo"]) => "Hi Bo"', 'joinWords(["1", "2"]) => "1 2"']),
  t("largest", ["largest([1, 5, 3]) => 5", "largest([9]) => 9", "largest([-4, -2, -8]) => -2"], ["largest([10, 20, 15]) => 20", "largest([0, -1]) => 0", "largest([7, 7, 2]) => 7"]),
  t("odds", ["odds([1, 2, 3, 4]) => [1, 3]", "odds([2, 4]) => []", "odds([7, 8, 9]) => [7, 9]"], ["odds([]) => []", "odds([5]) => [5]", "odds([10, 11, 12, 13]) => [11, 13]"]),
  t("hasItem", ["hasItem([1, 2, 3], 2) => true", "hasItem([1, 2, 3], 9) => false", "hasItem([], 1) => false"], ["hasItem([5], 5) => true", "hasItem([4, 4], 3) => false", "hasItem([0, 1], 0) => true"]),
  t("fullName", ['fullName("Ada", "Byron") => "Ada Byron"', 'fullName("Al", "Ko") => "Al Ko"', 'fullName("Mo", "Li") => "Mo Li"'], ['fullName("Grace", "Hopper") => "Grace Hopper"', 'fullName("x", "y") => "x y"', 'fullName("Tim", "Lee") => "Tim Lee"']),
];
