// Bundles the agent SDK into .work/navo.mjs. It comes from the npm package `@runto/core` installed in this repo
// (`bun add @runto/core`). If `ONE_SDK_DIR` is set it comes from that folder's built packages instead, and with no
// npm package installed the folder `~/Developer/sdk` is the fallback (read only). The SDK's SQLite cache needs Node,
// and bundling is what lets Bun load it; `one` does not use the cache.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { env } from "../packages/config/src/index.ts";
import { join } from "node:path";

export const SDK = env("SDK_DIR") ?? join(homedir(), "Developer/sdk");
export const OUT = join(import.meta.dir, "../.work/navo.mjs");

/** The installed npm package's entry file, or null when it is not installed. */
function installed(): string | null {
  try { return Bun.resolveSync("@runto/core", join(import.meta.dir, "..")); } catch { return null; }
}

/** Where the SDK comes from, for messages: the npm package, or a folder. */
export const sdkSource = () => (!env("SDK_DIR") && installed() ? "npm @runto/core" : SDK);

export async function buildSdk(): Promise<string> {
  const npm = env("SDK_DIR") ? null : installed();
  const dist = (name: string) => join(SDK, "packages", name, "dist/index.js");
  if (!npm && !existsSync(dist("core"))) throw new Error(`the SDK is not installed. run: bun add @runto/core (or set ONE_SDK_DIR to a built SDK folder)`);
  const result = await Bun.build({
    // The package finds its own dependencies. A folder has no node_modules of its own, so its packages and the few
    // outside ones are pointed at by hand.
    entrypoints: [npm ?? dist("core")],
    target: "bun",
    // The published `@runto/cache` loads `node:sqlite` as soon as it is imported (`createRequire(...)("node:sqlite")`), and Bun
    // does not have it. `one` never uses the cache, so that line is replaced by a class that fails loudly if anything does.
    // The SDK repo already loads it lazily; that fix is not published yet, and once it is this replacement finds nothing to change.
    ...(npm ? { plugins: [{
      name: "no-sqlite",
      setup(build: import("bun").PluginBuilder) {
        build.onLoad({ filter: /cache[\\/]dist[\\/].*\.js$/ }, async (args) => ({
          loader: "js",
          contents: (await Bun.file(args.path).text()).replace(/var \{ DatabaseSync \} = createRequire\(import\.meta\.url\)\(\s*"node:sqlite"\s*\);/, "var DatabaseSync = class { constructor() { throw new Error(\"node:sqlite is not available in Bun: the SDK cache is not used by one\"); } };"),
        }));
      },
    }] } : { plugins: [{
      name: "navo",
      setup(build: import("bun").PluginBuilder) {
        build.onResolve({ filter: /^@runto\// }, (a) => ({ path: dist(a.path.slice("@runto/".length)) }));
        build.onResolve({ filter: /^(ajv($|\/)|@opentelemetry\/api$|zod($|\/))/ }, (a) => ({ path: Bun.resolveSync(a.path, join(import.meta.dir, a.path.startsWith("zod") ? "../packages/harness" : "..")) }));
      },
    }] }),
  });
  if (!result.success) throw new Error(result.logs.map(String).join("\n"));
  await Bun.write(OUT, result.outputs[0]!);
  return OUT;
}

if (import.meta.main) console.log(await buildSdk());
