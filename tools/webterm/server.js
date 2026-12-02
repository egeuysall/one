// A web page with a real terminal in it. It runs `one` (and nothing else) on a throwaway copy of a project, so a
// phone or any browser can use it. Meant to sit behind a Cloudflare quick tunnel:
//   bun tools/webterm/server.ts      then      cloudflared tunnel --url http://127.0.0.1:7681
// Whoever has the link can type into `one`, so the link carries a secret and only one connection runs at a time (a new one replaces the old).
import { cpSync, mkdirSync, mkdtempSync } from "node:fs";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { CLI_NAME } from "../../packages/config/src/index.ts";
import { join } from "node:path";
const PORT = Number(process.env.PORT ?? 7681);
const TOKEN = process.env.WEBTERM_TOKEN ?? randomBytes(18).toString("base64url");
const SOURCE = process.env.WEBTERM_PROJECT ?? join(homedir(), "Developer/one/sandbox/one-try");
const COMMAND = process.env.WEBTERM_COMMAND ?? CLI_NAME;
const IDLE_MS = 15 * 60_000, MAX_MS = 3 * 3_600_000;
const here = import.meta.dir;
const modules = join(here, "node_modules/@xterm");
const ASSETS = {
    "/assets/xterm.js": join(modules, "xterm/lib/xterm.js"),
    "/assets/xterm.css": join(modules, "xterm/css/xterm.css"),
    "/assets/addon-fit.js": join(modules, "addon-fit/lib/addon-fit.js"),
};
const allowed = (given) => {
    const a = Buffer.from(given ?? ""), b = Buffer.from(TOKEN);
    return a.length === b.length && timingSafeEqual(a, b);
};
let active = null;
/** Only what `one` needs. None of this machine's keys or tokens reach it, and its memory goes in the session folder. */
function sessionEnv(home) {
    // `one` looks for the director's SDK under HOME, and HOME is the throwaway folder, so it is named here (read only).
    // Skills and MCP servers are only offered if the person running this site chose some for it.
    const offered = {};
    if (process.env.WEBTERM_SKILLS_DIR)
        offered.ONE_SKILLS_DIR = process.env.WEBTERM_SKILLS_DIR;
    if (process.env.WEBTERM_MCP_CONFIG)
        offered.ONE_MCP_CONFIG = process.env.WEBTERM_MCP_CONFIG;
    // This site is public: the agent in it must never run commands on this machine.
    offered.ONE_COMMANDS = "off";
    return { ...offered, HOME: home, ONE_SDK_DIR: join(homedir(), "Developer/sdk"), PATH: `${homedir()}/.bun/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`, TERM: "xterm-256color", LANG: "en_US.UTF-8", COLORTERM: "truecolor" };
}
function start(ws, cols, rows) {
    const dir = mkdtempSync(join(tmpdir(), "webterm-"));
    const project = join(dir, "project"), home = join(dir, "home");
    mkdirSync(home);
    cpSync(SOURCE, project, { recursive: true });
    const decoder = new TextDecoder();
    const proc = Bun.spawn([COMMAND], {
        cwd: project,
        env: sessionEnv(home),
        terminal: { cols, rows, data: (_t, data) => { try {
                ws.send(decoder.decode(data, { stream: true }));
            }
            catch { /* the page went away */ } } },
    });
    const session = { proc, ws, last: Date.now(), started: Date.now() };
    void proc.exited.then(() => {
        if (active === session)
            active = null;
        try {
            ws.send(JSON.stringify({ ended: true }));
            ws.close();
        }
        catch { /* already closed */ }
    });
    return session;
}
setInterval(() => {
    if (!active)
        return;
    const now = Date.now();
    if (now - active.last > IDLE_MS || now - active.started > MAX_MS)
        active.proc.kill();
}, 30_000);
const server = Bun.serve({
    hostname: "127.0.0.1",
    port: PORT,
    async fetch(req, server) {
        const url = new URL(req.url);
        const asset = ASSETS[url.pathname];
        if (asset)
            return new Response(Bun.file(asset));
        if (!allowed(url.searchParams.get("t")))
            return new Response("not found", { status: 404 });
        if (url.pathname === "/")
            return new Response(Bun.file(join(here, "public/index.html")), { headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } });
        if (url.pathname === "/ws") {
            const cols = Math.min(300, Math.max(20, Number(url.searchParams.get("c")) || 100));
            const rows = Math.min(100, Math.max(5, Number(url.searchParams.get("r")) || 30));
            return server.upgrade(req, { data: { cols, rows } }) ? undefined : new Response("upgrade failed", { status: 400 });
        }
        return new Response("not found", { status: 404 });
    },
    websocket: {
        open(ws) {
            // Only someone with the secret gets here, so a new connection takes over. A phone that went to sleep must not lock you out.
            if (active) {
                const old = active;
                active = null;
                old.proc.kill();
                try {
                    old.ws.close();
                }
                catch { /* gone already */ }
            }
            const { cols, rows } = ws.data;
            console.log(`session start ${cols}x${rows}`);
            active = start(ws, cols, rows);
            ws.session = active;
        },
        message(ws, raw) {
            const session = ws.session;
            if (!session || active !== session)
                return;
            let msg;
            try {
                msg = JSON.parse(String(raw));
            }
            catch {
                return;
            }
            session.last = Date.now();
            if (typeof msg.i === "string")
                session.proc.terminal?.write(msg.i.slice(0, 4096));
            if (typeof msg.cols === "number" && typeof msg.rows === "number")
                console.log(`resize ${msg.cols}x${msg.rows}`);
            if (typeof msg.cols === "number" && typeof msg.rows === "number")
                session.proc.terminal?.resize(Math.min(300, Math.max(20, msg.cols)), Math.min(100, Math.max(5, msg.rows)));
        },
        close(ws) {
            const session = ws.session;
            if (session && active === session)
                session.proc.kill();
        },
    },
});
console.log(`webterm listening on http://127.0.0.1:${server.port}`);
console.log(`path with the secret: /?t=${TOKEN}`);
