/**
 * Disposable, offline Docker container. Everything that executes repo or model code runs here.
 * No host mounts, no host environment, no network. Files go in as a tar stream of guard-checked paths.
 * The image must already exist locally (--pull never), so creating a sandbox cannot download anything.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { LIMITS, PRODUCT_NAME, SKIPPED_DIRS } from "@repo/config";
import { PathDenied, resolveInRoot } from "@repo/actions";

const L = LIMITS.sandbox;
const WORKDIR = "/work";

export function createArgs(image: string): string[] {
  if (!/^[a-z0-9][\w./:@-]*$/i.test(image)) throw new Error("invalid image name");
  const tmpfs = (path: string, size: string) => ["--tmpfs", `${path}:rw,exec,nosuid,nodev,size=${size},uid=1000,gid=1000,mode=0700`];
  return [
    "create", "--pull", "never", "--init",
    "--network", "none", "--ipc", "none",
    "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
    "--user", "1000:1000",
    "--pids-limit", String(L.pids), "--memory", L.memory, "--memory-swap", L.memory, "--cpus", L.cpus,
    ...tmpfs(WORKDIR, L.workTmpfs), ...tmpfs("/tmp", L.tmpTmpfs),
    "--workdir", WORKDIR, "--env", "HOME=/tmp",
    "--label", `${PRODUCT_NAME}.sandbox=1`,
    "--entrypoint", "sleep", image, "infinity",
  ];
}

/** The docker CLI gets only what it needs to find the daemon. */
const clientEnv = () => Object.fromEntries(["PATH", "HOME", "DOCKER_HOST", "DOCKER_CONTEXT"].flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : [])));

async function readCapped(stream: ReadableStream<Uint8Array>): Promise<{ text: string; truncated: boolean }> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for await (const chunk of stream) {
    const room = L.outputBytes - size;
    if (chunk.length > room) truncated = true;
    if (room > 0) chunks.push(chunk.subarray(0, room));
    size += Math.min(chunk.length, Math.max(room, 0));
  }
  return { text: Buffer.concat(chunks).toString("utf8"), truncated };
}

async function docker(args: string[]): Promise<string> {
  const child = Bun.spawn(["docker", ...args], { env: clientEnv(), stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: L.timeoutMs, killSignal: "SIGKILL" });
  const [out, err, code] = await Promise.all([readCapped(child.stdout), readCapped(child.stderr), child.exited]);
  if (code !== 0) throw new Error(`docker ${args[0]} failed (${code}): ${err.text.slice(0, 300)}`);
  return out.text.trim();
}

/** Regular files under root that may enter a sandbox. Anything refused is returned, never dropped silently. */
export function listCopyableFiles(root: string): { files: string[]; skipped: { path: string; reason: string }[] } {
  const files: string[] = [];
  const skipped: { path: string; reason: string }[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!(SKIPPED_DIRS as readonly string[]).includes(entry.name.toLowerCase())) walk(rel);
        continue;
      }
      try {
        resolveInRoot(root, rel, "read");
        files.push(rel);
      } catch (error) {
        if (!(error instanceof PathDenied)) throw error;
        skipped.push({ path: rel, reason: error.reason });
      }
    }
  };
  walk("");
  return { files: files.sort(), skipped };
}

export type ExecResult = { exitCode: number; stdout: string; stderr: string; timedOut: boolean; truncated: boolean };

export class Sandbox {
  private destroyed = false;
  private constructor(readonly id: string) {}
  /** True once destroyed, including by a command that ran out of time. */
  get gone(): boolean { return this.destroyed; }

  static async start(image: string): Promise<Sandbox> {
    const box = new Sandbox(await docker(createArgs(image)));
    try {
      await docker(["start", box.id]);
    } catch (error) {
      await box.destroy();
      throw error;
    }
    return box;
  }

  async copyIn(root: string): Promise<ReturnType<typeof listCopyableFiles>> {
    const listing = listCopyableFiles(root);
    if (listing.files.length === 0) return listing;
    // COPYFILE_DISABLE and the flags stop macOS tar from adding AppleDouble files or xattrs.
    const pack = Bun.spawn(["tar", "--no-xattrs", "--no-mac-metadata", "-cf", "-", "-C", root, "--null", "-T", "-"], {
      env: { ...clientEnv(), COPYFILE_DISABLE: "1" },
      stdin: new TextEncoder().encode(listing.files.map((f) => `./${f}\0`).join("")),
      stdout: "pipe",
      stderr: "pipe",
      timeout: L.timeoutMs,
      killSignal: "SIGKILL",
    });
    const unpack = Bun.spawn(["docker", "exec", "-i", this.id, "tar", "-xf", "-", "-C", WORKDIR], { env: clientEnv(), stdin: pack.stdout, stdout: "ignore", stderr: "pipe", timeout: L.timeoutMs, killSignal: "SIGKILL" });
    const [packCode, unpackCode, packErr, unpackErr] = await Promise.all([pack.exited, unpack.exited, readCapped(pack.stderr), readCapped(unpack.stderr)]);
    if (packCode !== 0 || unpackCode !== 0) throw new Error(`copy into sandbox failed: ${(packErr.text + unpackErr.text).slice(0, 300)}`);
    return listing;
  }

  /** Runs a fixed argv with no shell. A timeout destroys the container, because killing the client leaves the process running. */
  async exec(argv: readonly string[], timeoutMs: number = L.timeoutMs): Promise<ExecResult> {
    if (this.destroyed) throw new Error("sandbox already destroyed");
    if (argv.length === 0 || argv[0]!.startsWith("-")) throw new Error("invalid argv");
    const child = Bun.spawn(["docker", "exec", this.id, ...argv], { env: clientEnv(), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    let timedOut = false;
    let killing: Promise<void> | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      // If removal fails, still stop waiting on the client, then surface the removal error.
      killing = this.destroy().finally(() => child.kill("SIGKILL"));
    }, timeoutMs);
    try {
      const [out, err, exitCode] = await Promise.all([readCapped(child.stdout), readCapped(child.stderr), child.exited]);
      return { exitCode, stdout: out.text, stderr: err.text, timedOut, truncated: out.truncated || err.truncated };
    } finally {
      clearTimeout(timer);
      await killing;
    }
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    await docker(["rm", "-f", this.id]);
    this.destroyed = true;
  }
}
