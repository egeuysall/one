/** `run <name> [args]`: the name picks a fixed argv from the task. Args can only be plain relative paths. */
const SAFE_ARG = /^[A-Za-z0-9_@][A-Za-z0-9_@./-]*$/;

export function buildArgv(allowlist: Readonly<Record<string, readonly string[]>>, name: string, args: readonly string[]): string[] {
  const base = Object.hasOwn(allowlist, name) ? allowlist[name] : undefined;
  if (!base) throw new Error(`command not allowed: ${name.slice(0, 40)}`);
  for (const arg of args) {
    if (!SAFE_ARG.test(arg) || arg.split("/").includes("..")) throw new Error("argument not allowed: only plain relative paths");
  }
  return [...base, ...args];
}
