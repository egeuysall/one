// Checks the agent never sees. Written before any agent run on these cases. "call => expected".
export const HIDDEN: Record<string, string[]> = {
  add: ["add(10, 20) => 30", "add(0, 7) => 7"], isEven: ["isEven(0) => true", "isEven(11) => false"],
  max: ["max(10, 3) => 10", "max(-7, -2) => -2"], reverse: ["reverse('hello') => 'olleh'", "reverse('a') => 'a'"],
  sum: ["sum([10, -4, 1]) => 7", "sum([5]) => 5"], last: ["last(['a', 'b', 'c']) => 'c'", "last([9]) => 9"],
  isString: ["isString('') => true", "isString(null) => false"], capitalize: ["capitalize('hello world') => 'Hello world'", "capitalize('z') => 'Z'"],
  clamp: ["clamp(10, 2, 8) => 8", "clamp(1, 2, 8) => 2"], unique: ["unique(['b', 'a', 'b']) => ['b', 'a']", "unique([]) => []"],
  subtract: ["subtract(100, 1) => 99", "subtract(0, 0) => 0"], multiply: ["multiply(7, 6) => 42", "multiply(9, 0) => 0"],
  isOdd: ["isOdd(1) => true", "isOdd(0) => false"], min: ["min(10, 3) => 3", "min(-7, -2) => -7"],
  isEmpty: ["isEmpty(' ') => false", "isEmpty('hello') => false"], first: ["first(['x', 'y']) => 'x'", "first([0, 1]) => 0"],
  isNumber: ["isNumber(0) => true", "isNumber(null) => false"], lower: ["lower('HELLO') => 'hello'", "lower('') => ''"],
  double: ["double([0, -3, 10]) => [0, -6, 20]", "double([7]) => [14]"], positives: ["positives([5, -5, 1]) => [5, 1]", "positives([0, -1]) => []"],
  contains: ["contains(['a'], 'a') => true", "contains([], 1) => false"], joinPath: ["joinPath(['x', 'y', 'z']) => 'x/y/z'", "joinPath([]) => ''"],
  isArray: ["isArray([1, 2]) => true", "isArray('ab') => false"], abs: ["abs(0) => 0", "abs(-100) => 100"],
  average: ["average([1, 2, 3, 4]) => 2.5", "average([7]) => 7"], trimAll: ["trimAll([]) => []", "trimAll(['  x  y  ']) => ['x  y']"],
  identity: ["identity('a') => 'a'", "identity(null) => null"], isDefined: ["isDefined('') => true", "isDefined(false) => true"],
  getKeys: ["getKeys({}) => []", "getKeys({ z: 0 }) => ['z']"], repeatText: ["repeatText('xy', 2) => 'xyxy'", "repeatText('q', 1) => 'q'"],
};
