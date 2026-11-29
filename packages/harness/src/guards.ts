/**
 * Three rules a normal coding agent has, applied to every arm alike (pilot v3). In pilot v2 the text arm mostly edited
 * files it had never been shown and then repeated the same failing reply, so v2 compared against a weak baseline.
 */
import type { Workspace } from "@repo/actions";
import type { Program } from "@repo/schema";

export const GUARD_PROMPT = `You can only change a file after its code has been shown to you. Sending the same reply twice in a row does nothing.`;
export const REPEATED = "error: this reply is identical to your last one, so it was not run. Do something different.";

/** The existing file a handle points into. A handle that does not resolve is left for the executor to report. */
export function fileOf(ws: Workspace, handle: string): string | undefined {
  try { return ws.tracker.resolve(handle).file; } catch { return undefined; }
}

/** Handles through which a program changes or copies existing code. */
export function editTargets(program: Program): string[] {
  return program.actions.flatMap((a): string[] => {
    switch (a.verb) {
      case "replace": case "sub": case "put": case "cut": case "set": case "rename": return [a.target];
      case "delete": return a.targets;
      case "insert": return [a.anchor, ...(a.body.type === "copy" ? [a.body.from] : [])];
      case "move": return [a.target, ...(a.destination.type === "handle" ? [a.destination.anchor] : [])];
      case "use": return [a.file];
      default: return [];
    }
  });
}

/** First target whose file has not been shown. */
export function unseenTarget(ws: Workspace, program: Program, seen: ReadonlySet<string>): { handle: string; file: string } | undefined {
  for (const handle of editTargets(program)) {
    const file = fileOf(ws, handle);
    if (file !== undefined && !seen.has(file)) return { handle, file };
  }
  return undefined;
}
