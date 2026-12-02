// Written before any model run on them. `lines` are the prompt. `hidden` are checked afterwards and never shown.
export type PromptTask = { id: string; kind: "new" | "one-bug" | "two-files"; files: Record<string, string>; lines: string[]; hidden: string[] };

const fresh = (id: string, lines: string[], hidden: string[]): PromptTask => ({ id, kind: "new", files: {}, lines, hidden });
const bug = (id: string, code: string, lines: string[], hidden: string[]): PromptTask => ({ id, kind: "one-bug", files: { "src/main.ts": code }, lines, hidden });
const two = (id: string, helper: string, main: string, lines: string[], hidden: string[]): PromptTask => ({ id, kind: "two-files", files: { "src/helper.ts": helper, "src/main.ts": main }, lines, hidden });

export const PROMPT_TASKS: PromptTask[] = [
  fresh("square", ["square(3) => 9", "square(0) => 0", "square(-4) => 16"], ["square(10) => 100", "square(-1) => 1"]),
  fresh("isPositive", ["isPositive(5) => true", "isPositive(-2) => false", "isPositive(0) => false"], ["isPositive(100) => true", "isPositive(-100) => false"]),
  fresh("upper", ['upper("abc") => "ABC"', 'upper("Hi There") => "HI THERE"', 'upper("") => ""'], ['upper("z9") => "Z9"', 'upper("ok") => "OK"']),
  fresh("negate", ["negate(5) => -5", "negate(-3) => 3", "negate(12) => -12"], ["negate(1) => -1", "negate(-40) => 40"]),
  fresh("countItems", ["countItems([1, 2, 3]) => 3", "countItems([]) => 0", "countItems([7]) => 1"], ["countItems([4, 4]) => 2", "countItems([1, 2, 3, 4, 5]) => 5"]),
  fresh("triple", ["triple(2) => 6", "triple(0) => 0", "triple(-1) => -3"], ["triple(7) => 21", "triple(100) => 300"]),
  fresh("evens", ["evens([1, 2, 3, 4]) => [2, 4]", "evens([5, 7]) => []", "evens([6, 8, 9]) => [6, 8]"], ["evens([]) => []", "evens([0, 1, 10]) => [0, 10]"]),
  fresh("greet", ['greet("Ana") => "Hello, Ana"', 'greet("Bo") => "Hello, Bo"', 'greet("Sam") => "Hello, Sam"'], ['greet("Lee") => "Hello, Lee"', 'greet("x") => "Hello, x"']),
  fresh("product", ["product([2, 3, 4]) => 24", "product([5]) => 5", "product([]) => 1"], ["product([10, 10]) => 100", "product([7, 0, 3]) => 0"]),
  fresh("isShort", ['isShort("hi") => true', 'isShort("a very long sentence") => false', 'isShort("") => true'], ['isShort("ok") => true', 'isShort("another long line of text") => false']),

  bug("adult", "export function isAdult(age: number): boolean {\n  return age > 18;\n}\n",
    ["isAdult(18) => true", "isAdult(17) => false", "isAdult(40) => true"], ["isAdult(19) => true", "isAdult(0) => false"]),
  bug("between", "export function between(value: number, min: number, max: number): boolean {\n  return value >= min || value <= max;\n}\n",
    ["between(5, 0, 10) => true", "between(15, 0, 10) => false", "between(-1, 0, 10) => false"], ["between(0, 0, 10) => true", "between(11, 0, 10) => false"]),
  bug("total", "export function total(prices: number[]): number {\n  let sum = 0;\n  for (const price of prices) {\n    sum -= price;\n  }\n  return sum;\n}\n",
    ["total([1, 2]) => 3", "total([]) => 0", "total([10]) => 10"], ["total([5, 5, 5]) => 15", "total([100, 1]) => 101"]),
  bug("lastItem", "export function lastItem(items: number[]): number | undefined {\n  return items[items.length];\n}\n",
    ["lastItem([1, 2, 3]) => 3", "lastItem([9]) => 9", "lastItem([]) => undefined"], ["lastItem([4, 8]) => 8", "lastItem([0, 0, 6]) => 6"]),
  bug("smaller", "export function smaller(a: number, b: number): number {\n  return Math.max(a, b);\n}\n",
    ["smaller(2, 9) => 2", "smaller(7, 3) => 3", "smaller(-5, -2) => -5"], ["smaller(0, 1) => 0", "smaller(100, 99) => 99"]),

  two("sumReceipt", "export function sum(values: number[]): number {\n  return values.reduce((a, b) => a - b, 0);\n}\n",
    'import { sum } from "./helper.ts";\nexport function receipt(prices: number[]): string {\n  return `$${sum(prices).toFixed(2)}`;\n}\n',
    ['receipt([2, 3]) => "$5.00"', 'receipt([]) => "$0.00"', 'receipt([10]) => "$10.00"'], ['receipt([1, 1, 1]) => "$3.00"', 'receipt([2.5, 2.5]) => "$5.00"']),
  two("vote", "export function oldEnough(age: number): boolean {\n  return age > 18;\n}\n",
    'import { oldEnough } from "./helper.ts";\nexport function canVote(age: number, citizen: boolean): boolean {\n  return oldEnough(age) && citizen;\n}\n',
    ["canVote(18, true) => true", "canVote(17, true) => false", "canVote(30, false) => false"], ["canVote(19, true) => true", "canVote(18, false) => false"]),
  two("tax", "export function addTax(price: number, rate: number): number {\n  return price - price * rate;\n}\n",
    'import { addTax } from "./helper.ts";\nexport function checkout(price: number): number {\n  return addTax(price, 0.5);\n}\n',
    ["checkout(10) => 15", "checkout(0) => 0", "checkout(4) => 6"], ["checkout(100) => 150", "checkout(2) => 3"]),
  two("passing", "export function isPassing(score: number): boolean {\n  return score <= 60;\n}\n",
    'import { isPassing } from "./helper.ts";\nexport function countPassing(scores: number[]): number {\n  return scores.filter(isPassing).length;\n}\n',
    ["countPassing([90, 50]) => 1", "countPassing([60, 70, 80]) => 3", "countPassing([]) => 0"], ["countPassing([10, 20, 30]) => 0", "countPassing([61, 59, 100]) => 2"]),
  two("initials", "export function firstLetter(word: string): string {\n  return word.charAt(1);\n}\n",
    'import { firstLetter } from "./helper.ts";\nexport function initials(first: string, last: string): string {\n  return firstLetter(first) + firstLetter(last);\n}\n',
    ['initials("Ada", "Byron") => "AB"', 'initials("Grace", "Hopper") => "GH"', 'initials("Al", "Ko") => "AK"'], ['initials("Tim", "Lee") => "TL"', 'initials("Xu", "Yi") => "XY"']),
];
