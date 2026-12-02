/** What the agent keeps between sessions. One file per project, outside the project, readable only by you. */
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dataDir, env } from "../../config/src/index.ts";
import { join } from "node:path";
import { z } from "zod";

const MAX_NOTES = 30;
const MAX_TURNS = 20;
const MAX_TEXT = 300;
const short = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);

const Saved = z.object({
  root: z.string(),
  notes: z.array(z.string()),
  turns: z.array(z.object({ at: z.string(), request: z.string(), answer: z.string(), files: z.array(z.string()), applied: z.boolean().nullable() })),
});
export type PastTurn = z.infer<typeof Saved>["turns"][number];

export class Memory {
  readonly path: string;
  private data: z.infer<typeof Saved>;

  constructor(projectRoot: string, home: string = dataDir()) {
    const root = realpathSync(projectRoot);
    const folder = join(home, "projects");
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    // One file per person and project. `ONE_USER` is the account id when one hosted copy serves many people, so two people
    // never share a file even with the same folder name. Without it the OS user is used.
    const who = env("USER") ?? (() => { try { return userInfo().username; } catch { return ""; } })();
    const key = (text: string) => join(folder, `${createHash("sha256").update(text).digest("hex").slice(0, 16)}.json`);
    this.path = key(`${who}\0${root}`);
    this.data = { root, notes: [], turns: [] };
    let text: string;
    // Files from before the user was part of the name belong to this home folder's owner, so they are read once and saved under the new name.
    try { text = readFileSync(this.path, "utf8"); } catch { try { text = readFileSync(key(root), "utf8"); } catch { return; } }
    try { this.data = Saved.parse(JSON.parse(text)); }
    catch { renameSync(this.path, `${this.path}.broken`); }
  }

  get notes(): readonly string[] { return this.data.notes; }
  get turns(): readonly PastTurn[] { return this.data.turns; }

  remember(note: string): void {
    const text = short(note);
    if (!text || this.data.notes.includes(text)) return;
    this.data.notes = [...this.data.notes, text].slice(-MAX_NOTES);
    this.save();
  }
  /** `number` counts from 1, as listed. Without it, every note goes. */
  forget(number?: number): void {
    this.data.notes = number === undefined ? [] : this.data.notes.filter((_, i) => i !== number - 1);
    this.save();
  }
  clearTurns(): void { this.data.turns = []; this.save(); }
  record(turn: Omit<PastTurn, "at">): void {
    this.data.turns = [...this.data.turns, { ...turn, request: short(turn.request), answer: short(turn.answer), at: new Date().toISOString() }].slice(-MAX_TURNS);
    this.save();
  }

  private save() {
    const temp = `${this.path}.tmp`;
    writeFileSync(temp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    chmodSync(temp, 0o600);
    renameSync(temp, this.path);
  }
}
