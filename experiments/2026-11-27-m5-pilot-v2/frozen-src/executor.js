/**
 * Atomic program execution: apply in memory, parse, type check affected files, then commit or roll back.
 * Handle bookkeeping is exact for every edit made here. Files are only written on commit.
 * The type check here uses the pinned compiler on the host (parse only, nothing executes). Final grading runs
 * the repository's own compiler inside the sandbox.
 */
import { existsSync, realpathSync, rmSync } from "node:fs";
import { join, posix } from "node:path";
import { LIMITS } from "@repo/config";
import { isSourcePath, loadProjects, Service, syntaxErrors, ts, walkRepo } from "@repo/ts";
import { HandleError, Tracker } from "@repo/pointers";
import { PathDenied, readFileSafe, resolveInRoot, writeFileSafe } from "./pathGuard.ts";
export class Fail extends Error {
    code;
    handle;
    constructor(code, message, handle) {
        super(message);
        this.code = code;
        this.handle = handle;
    }
}
const isTs = (f) => /\.[cm]?tsx?$/.test(f);
const READ_ONLY = new Set(["find", "open", "run"]);
const TRAILING = new Set(["check", "done", "say"]);
export class Workspace {
    options;
    tracker = new Tracker();
    /** In-memory text of loaded files. `null` marks a deleted file. */
    texts = new Map();
    services;
    /** Content of every file this session changed, as it was before the first change (`null`: did not exist). */
    originals = new Map();
    root;
    constructor(root, options = { typeCheck: true }) {
        this.options = options;
        this.root = realpathSync(root);
    }
    read(file) {
        let text = this.texts.get(file);
        if (text === undefined) {
            text = readFileSafe(this.root, file);
            this.texts.set(file, text);
            this.tracker.load(file, text);
        }
        return text;
    }
    items(file) { this.read(file); return this.tracker.items(file); }
    handle(file, item) { return this.tracker.handle(file, item); }
    fileHandle(file) { return this.handle(file, this.items(file)[0]); }
    sourceFiles() { return walkRepo(this.root, isSourcePath); }
    tsServices() {
        if (!this.services) {
            const registry = ts.createDocumentRegistry();
            this.services = loadProjects(this.root).map((p) => new Service(this.root, p, registry));
        }
        return this.services;
    }
    sync(file, text) {
        for (const s of this.services ?? []) {
            const owns = s.has(file) || (text !== null && !existsSync(join(this.root, file)) && (s.project.tsconfig === "" || file.startsWith(posix.dirname(s.project.tsconfig) === "." ? "" : `${posix.dirname(s.project.tsconfig)}/`)));
            if (owns)
                s.set(file, text);
        }
    }
    /** Files whose types can be affected: the changed ones and everything that imports them. */
    affected(changed) {
        const importers = new Map();
        for (const s of this.tsServices()) {
            const program = s.program();
            for (const rel of s.project.files) {
                const sf = program.getSourceFile(join(this.root, rel));
                if (!sf)
                    continue;
                for (const imp of ts.preProcessFile(sf.text, true, true).importedFiles) {
                    const target = ts.resolveModuleName(imp.fileName, sf.fileName, program.getCompilerOptions(), ts.sys).resolvedModule?.resolvedFileName;
                    if (target?.startsWith(this.root + "/")) {
                        const t = target.slice(this.root.length + 1);
                        importers.set(t, [...(importers.get(t) ?? []), rel]);
                    }
                }
            }
        }
        const out = new Set();
        const queue = [...changed];
        while (queue.length) {
            const f = queue.pop();
            if (out.has(f))
                continue;
            out.add(f);
            queue.push(...(importers.get(f) ?? []));
        }
        return [...out].filter(isSourcePath).sort();
    }
    /** Diagnostics keyed without positions, so lines moving does not make an old error look new. */
    diagnostics(files) {
        const out = new Map();
        for (const s of this.tsServices())
            for (const f of files) {
                if (!s.has(f))
                    continue;
                for (const d of s.ls.getSemanticDiagnostics(join(this.root, f))) {
                    const key = `${f}: TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`;
                    out.set(key, (out.get(key) ?? 0) + 1);
                }
            }
        return out;
    }
    /**
     * Errors present now that were absent when `earlier` file contents were in place. The earlier state is only
     * rebuilt when there is something to explain.
     */
    introducedSince(earlier, current) {
        const files = this.affected([...earlier.keys()]);
        const now = this.diagnostics(files);
        if (!now.size)
            return [];
        for (const [f, text] of earlier)
            this.sync(f, text);
        const before = this.diagnostics(files);
        for (const f of earlier.keys())
            this.sync(f, current.get(f) ?? null);
        return [...now].filter(([k, n]) => n > (before.get(k) ?? 0)).map(([k]) => k);
    }
    /** Text of a file as this program or session currently sees it. */
    currentText(f, changed) {
        if (changed.has(f))
            return changed.get(f);
        return this.texts.get(f) ?? (existsSync(join(this.root, f)) ? readFileSafe(this.root, f) : null);
    }
    async execute(program) {
        const fail = (errors) => ({ status: "rolledBack", errors });
        const err = (code, actionIndex, message, handle) => ({ code, actionIndex, message: message.slice(0, LIMITS.errorMessageChars), ...(handle ? { handle } : {}) });
        const readers = program.actions.filter((a) => READ_ONLY.has(a.verb)).length;
        const writers = program.actions.filter((a) => !READ_ONLY.has(a.verb) && !TRAILING.has(a.verb)).length;
        if (readers && writers)
            return fail([err("notAllowed", 0, "find, open and run cannot share a program with edits")]);
        const restoreHandles = this.tracker.snapshot();
        const savedTexts = new Map(this.texts);
        const changed = new Map();
        const created = new Set();
        const output = [];
        const firstNew = this.nextHandle();
        const rollback = (errors) => {
            restoreHandles();
            this.texts = savedTexts;
            for (const f of changed.keys())
                this.sync(f, savedTexts.get(f) ?? (existsSync(join(this.root, f)) ? readFileSafe(this.root, f) : null));
            return fail(errors);
        };
        // The compiler must see the repo before this program's edits to know which errors are new.
        const wantsTypes = this.options.typeCheck && (writers > 0 || program.actions.some((a) => a.verb === "check" || a.verb === "done"));
        if (wantsTypes)
            this.tsServices();
        /** Content of each changed file just before this program. */
        const prior = new Map();
        let index = 0;
        try {
            for (const action of program.actions) {
                await this.step(action, changed, created, output, prior);
                index++;
            }
            for (const [f, text] of changed) {
                if (text === null || !isTs(f))
                    continue;
                const bad = syntaxErrors(f, text)[0];
                if (bad)
                    return rollback([err("syntax", program.actions.length - 1, `${f}: ${ts.flattenDiagnosticMessageText(bad.messageText, " ")}`)]);
            }
            for (const [f, text] of changed) {
                if (text !== null && /(^|\/)package\.json$/.test(f)) {
                    try {
                        JSON.parse(text);
                    }
                    catch {
                        return rollback([err("syntax", program.actions.length - 1, `${f}: invalid JSON`)]);
                    }
                }
            }
            const mustBeClean = program.actions.some((a) => a.verb === "done");
            if (wantsTypes) {
                const current = new Map([...new Set([...prior.keys(), ...this.originals.keys()])].map((f) => [f, this.currentText(f, changed)]));
                const fromProgram = prior.size ? this.introducedSince(prior, current) : [];
                if (fromProgram.length && !program.wip)
                    return rollback(fromProgram.slice(0, 5).map((m) => err("typeCheck", program.actions.length - 1, m)));
                // `done` and `check` look at the whole session, so errors left by an earlier `wip` still count.
                if (program.actions.some((x) => x.verb === "done" || x.verb === "check")) {
                    const session = new Map([...prior, ...this.originals]);
                    const left = session.size ? this.introducedSince(session, current) : [];
                    if (left.length && mustBeClean)
                        return rollback(left.slice(0, 5).map((m) => err("typeCheck", program.actions.length - 1, m)));
                    if (program.actions.some((x) => x.verb === "check"))
                        output.push(left.length ? left.slice(0, 5).join("\n") : "check: no new errors");
                }
                else if (fromProgram.length)
                    output.push(`wip: ${fromProgram.length} new type error(s) allowed`);
            }
        }
        catch (error) {
            const at = Math.min(index, program.actions.length - 1);
            if (error instanceof HandleError)
                return rollback([err(error.code, at, error.message, error.handle)]);
            if (error instanceof Fail)
                return rollback([err(error.code, at, error.message, error.handle)]);
            if (error instanceof PathDenied)
                return rollback([err("pathDenied", at, error.message)]);
            return rollback([err("internal", at, error instanceof Error ? error.message : "unknown")]);
        }
        // Check every destination and size before writing anything, so a refusal cannot leave a half-written program.
        try {
            for (const [f, text] of changed) {
                resolveInRoot(this.root, f, text === null ? "read" : "write");
                if (text !== null && Buffer.byteLength(text) > LIMITS.maxFileBytes)
                    throw new PathDenied(`file too large: ${f}`);
            }
        }
        catch (error) {
            if (!(error instanceof PathDenied))
                throw error;
            return rollback([err("pathDenied", program.actions.length - 1, error.message)]);
        }
        for (const [f, text] of changed) {
            if (text === null) {
                rmSync(resolveInRoot(this.root, f, "read"));
                this.texts.delete(f);
            }
            else
                writeFileSafe(this.root, f, text);
            if (!this.originals.has(f))
                this.originals.set(f, prior.get(f) ?? null);
        }
        return { status: "applied", changedFiles: [...changed.keys()].sort(), newHandles: this.handlesSince(firstNew), output: output.join("\n") };
    }
    /** Every handle id handed out so far, live or not. */
    issuedHandles() { return this.handlesSince(1); }
    nextHandle() { return this.tracker.next; }
    handlesSince(n) { return Array.from({ length: this.nextHandle() - n }, (_, i) => `@${n + i}`); }
    async step(a, changed, created, output, prior) {
        const commit = (changes, opts = {}) => {
            for (const f of changes.keys())
                if (!prior.has(f))
                    prior.set(f, created.has(f) ? null : this.currentText(f, changed));
            const texts = this.tracker.apply(changes, opts);
            for (const [f, text] of texts) {
                const deleted = opts?.deleted?.has(f);
                if (deleted)
                    this.texts.delete(f);
                else
                    this.texts.set(f, text);
                changed.set(f, deleted ? null : text);
                this.sync(f, deleted ? null : text);
            }
        };
        const at = (id) => this.tracker.resolve(id);
        /** Expands %{@n} and records which stretches of the result are exact copies. */
        const splice = (code) => {
            const carries = [];
            let text = "", last = 0;
            for (const m of code.matchAll(/%\{(@\d+)\}/g)) {
                text += code.slice(last, m.index);
                const source = at(m[1]);
                carries.push({ file: source.file, start: source.item.start, end: source.item.end, edit: 0, offset: text.length });
                text += source.text;
                last = m.index + m[0].length;
            }
            return { text: text + code.slice(last), carries };
        };
        /** Removing an item also removes what only existed to hold it: its separator, or the line it was alone on. */
        const removal = (id) => {
            const { file, item } = at(id);
            const text = this.read(file);
            let { start, end } = item;
            if (item.syntax === "ClassItem") {
                if (text[start - 1] === " ")
                    start--;
                else if (text[end] === " ")
                    end++;
            }
            else {
                let e = end;
                while (text[e] === " " || text[e] === "\t")
                    e++;
                if (text[e] === "," || text[e] === ";")
                    e++;
                let s = start;
                while (text[s - 1] === " " || text[s - 1] === "\t")
                    s--;
                let tail = e;
                while (text[tail] === " " || text[tail] === "\t")
                    tail++;
                const aloneAfter = text[tail] === "\n" || tail === text.length;
                if ((s === 0 || text[s - 1] === "\n") && aloneAfter) {
                    start = s;
                    end = Math.min(text.length, tail + 1);
                }
                else
                    end = e > end && (text[e - 1] === "," || text[e - 1] === ";") ? e : end;
            }
            return { file, edit: { start, end, text: "" } };
        };
        switch (a.verb) {
            case "replace": {
                const t = at(a.target);
                const body = a.splice ? splice(a.code) : { text: a.code, carries: [] };
                commit(new Map([[t.file, [{ start: t.item.start, end: t.item.end, text: body.text }]]]), { targets: new Map([[a.target, 0]]), carries: new Map([[t.file, body.carries]]) });
                return;
            }
            case "sub": {
                const t = at(a.target);
                const hits = [];
                for (let i = t.text.indexOf(a.old); i >= 0; i = t.text.indexOf(a.old, i + a.old.length))
                    hits.push(i);
                if (hits.length === 0)
                    throw new Fail("noMatch", "sub text not found in target", a.target);
                if (hits.length > 1 && !a.all)
                    throw new Fail("ambiguousMatch", `sub text matches ${hits.length} times`, a.target);
                commit(new Map([[t.file, hits.map((i) => ({ start: t.item.start + i, end: t.item.start + i + a.old.length, text: a.new }))]]));
                return;
            }
            case "insert": {
                const t = at(a.anchor);
                const text = this.read(t.file);
                const inside = a.position === "start" || a.position === "end";
                let pos = a.position === "before" ? t.item.start : a.position === "after" ? t.item.end : t.item.kind === "file" ? (a.position === "start" ? 0 : text.length) : a.position === "start" ? t.item.start + 1 : t.item.end - 1;
                if (inside && t.item.kind !== "file" && t.item.syntax !== "ClassString" && !/^[{(\[]/.test(t.text)) {
                    const open = t.text.indexOf("{");
                    if (open < 0)
                        throw new Fail("wrongKind", "target has no inside", a.anchor);
                    pos = a.position === "start" ? t.item.start + open + 1 : t.item.start + t.text.lastIndexOf("}");
                }
                let body, carries = [];
                if (a.body.type === "copy") {
                    const s = at(a.body.from);
                    body = s.text;
                }
                else if (a.body.type === "string") {
                    const isClass = t.item.syntax === "ClassItem" || t.item.syntax === "ClassString";
                    if (!isClass)
                        body = a.body.value;
                    else if (a.position === "before" && t.item.syntax === "ClassItem")
                        body = `${a.body.value} `;
                    else if (a.position === "after" && t.item.syntax === "ClassItem")
                        body = ` ${a.body.value}`;
                    else if (a.position === "start")
                        body = `${a.body.value} `;
                    else if (a.position === "end")
                        body = ` ${a.body.value}`;
                    else
                        throw new Fail("wrongKind", "use start or end to add to a class string", a.anchor);
                }
                else if (a.body.splice)
                    ({ text: body, carries } = splice(a.body.code));
                else
                    body = a.body.code;
                commit(new Map([[t.file, [{ start: pos, end: pos, text: body }]]]), { carries: new Map([[t.file, carries]]) });
                return;
            }
            case "delete": {
                for (const id of a.targets) {
                    const t = at(id);
                    if (t.item.kind === "file")
                        commit(new Map([[t.file, []]]), { deleted: new Set([t.file]) });
                    else {
                        const r = removal(id);
                        commit(new Map([[r.file, [r.edit]]]));
                    }
                }
                return;
            }
            case "move": {
                const t = at(a.target);
                if (a.destination.type === "path") {
                    if (t.item.kind !== "file")
                        throw new Fail("wrongKind", "only a file handle can move to a path", a.target);
                    return this.moveFile(t.file, a.destination.path, commit, created);
                }
                const dest = at(a.destination.anchor);
                const r = removal(a.target);
                const position = a.destination.position;
                if (position === "start" || position === "end")
                    throw new Fail("notAllowed", "move takes before or after", a.target);
                if (dest.file === t.file && dest.item.start < r.edit.end && dest.item.end > r.edit.start)
                    throw new Fail("notAllowed", "destination overlaps the moved text", a.destination.anchor);
                const sep = t.item.syntax === "ClassItem" ? " " : "\n";
                const pos = position === "before" ? dest.item.start : dest.item.end;
                const insert = { start: pos, end: pos, text: position === "before" ? t.text + sep : sep + t.text };
                const carry = { file: t.file, start: t.item.start, end: t.item.end, edit: dest.file === t.file ? 1 : 0, offset: position === "before" ? 0 : sep.length };
                const changes = dest.file === t.file ? new Map([[t.file, [r.edit, insert]]]) : new Map([[t.file, [r.edit]], [dest.file, [insert]]]);
                commit(changes, { carries: new Map([[dest.file, [carry]]]) });
                return;
            }
            case "set": {
                const t = at(a.target);
                const render = (quote) => {
                    if (a.value.type !== "string")
                        throw new Fail("wrongKind", "this target takes a string", a.target);
                    if (a.value.value.includes(quote) || a.value.value.includes("\\") || a.value.value.includes("\n"))
                        throw new Fail("notAllowed", "value needs escaping; use replace", a.target);
                    return a.value.value;
                };
                const one = (start, end, text, rebind = false) => commit(new Map([[t.file, [{ start, end, text }]]]), rebind ? { targets: new Map([[a.target, 0]]) } : {});
                if (a.attribute) {
                    const node = t.item.node;
                    const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined;
                    if (!opening)
                        throw new Fail("wrongKind", "only JSX elements have attributes", a.target);
                    const sf = opening.getSourceFile();
                    const value = a.value.type === "true" ? "" : a.value.type === "expression" ? `={${a.value.value}}` : `="${render('"')}"`;
                    const existing = opening.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText(sf) === a.attribute);
                    if (existing)
                        one(existing.getStart(sf), existing.getEnd(), `${a.attribute}${value}`);
                    else {
                        const end = opening.attributes.getEnd();
                        one(end, end, ` ${a.attribute}${value}`);
                    }
                    return;
                }
                if (t.item.syntax === "ClassItem") {
                    if (a.value.type !== "string" || /[\s"'`$]/.test(a.value.value))
                        throw new Fail("wrongKind", "a class item takes one class", a.target);
                    one(t.item.start, t.item.end, a.value.value, true);
                    return;
                }
                if (t.item.syntax === "ClassString" || t.item.syntax === "StringLiteral") {
                    one(t.item.start + 1, t.item.end - 1, render(t.text[0]));
                    return;
                }
                const node = t.item.node;
                const init = ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node) || ts.isJsxAttribute(node) ? node.initializer : undefined;
                if (!init)
                    throw new Fail("wrongKind", "target has no value to set", a.target);
                const text = a.value.type === "string" ? JSON.stringify(a.value.value) : a.value.type === "true" ? "true" : ts.isJsxAttribute(node) ? `{${a.value.value}}` : a.value.value;
                one(init.getStart(init.getSourceFile()), init.getEnd(), text);
                return;
            }
            case "rename": return this.rename(a.target, a.name, commit, output);
            case "use": {
                const symbol = at(a.symbol), file = at(a.file);
                const name = symbol.item.name;
                if (!name || file.item.kind !== "file")
                    throw new Fail("wrongKind", "use takes a symbol and a file", a.symbol);
                const text = this.read(file.file);
                let spec = posix.relative(posix.dirname(file.file), symbol.file.replace(/\.tsx?$/, ""));
                if (!spec.startsWith("."))
                    spec = `./${spec}`;
                const sf = ts.createSourceFile(file.file, text, ts.ScriptTarget.Latest, true);
                const existing = sf.statements.find((s) => ts.isImportDeclaration(s) && s.moduleSpecifier.text === spec && !!s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings) && !s.importClause.isTypeOnly);
                if (existing) {
                    const named = existing.importClause.namedBindings;
                    if (named.elements.some((e) => e.name.text === name))
                        return;
                    const pos = named.elements.at(-1).getEnd();
                    commit(new Map([[file.file, [{ start: pos, end: pos, text: `, ${name}` }]]]));
                }
                else {
                    const lastImport = sf.statements.filter(ts.isImportDeclaration).at(-1);
                    const pos = lastImport?.getEnd() ?? 0;
                    const line = `import { ${name} } from "${spec}";`;
                    commit(new Map([[file.file, [{ start: pos, end: pos, text: pos ? `\n${line}` : `${line}\n` }]]]));
                }
                return;
            }
            case "create": {
                resolveInRoot(this.root, a.path, "write");
                if (this.texts.has(a.path) || existsSync(join(this.root, a.path)))
                    throw new Fail("notAllowed", "file already exists");
                created.add(a.path);
                this.tracker.load(a.path, "");
                this.texts.set(a.path, "");
                commit(new Map([[a.path, [{ start: 0, end: 0, text: a.code }]]]));
                return;
            }
            case "run": {
                if (!this.options.run)
                    throw new Fail("notAllowed", "no command runner is configured");
                const r = await this.options.run(a.name, a.args);
                output.push(`${a.name}: ${r.ok ? "ok" : "failed"}\n${r.output}`);
                return;
            }
            case "say":
                output.push(a.message);
                return;
            case "done":
            case "check": return;
            case "find":
            case "open": throw new Fail("notAllowed", "find and open are answered by the harness");
        }
    }
    rename(id, name, commit, output) {
        const t = this.tracker.resolve(id);
        const node = t.item.node;
        if (t.item.kind !== "symbol" || !node.name)
            throw new Fail("wrongKind", "rename takes a symbol", id);
        const position = node.name.getStart(node.getSourceFile());
        const oldName = t.item.name;
        const found = new Map();
        // Each project sees only its own files, so ask every project that contains the declaration.
        for (const s of this.tsServices()) {
            if (!s.program().getSourceFile(join(this.root, t.file)))
                continue;
            for (const loc of s.ls.findRenameLocations(join(this.root, t.file), position, false, false, { providePrefixAndSuffixTextForRename: true }) ?? []) {
                const rel = loc.fileName.startsWith(this.root + "/") ? loc.fileName.slice(this.root.length + 1) : undefined;
                if (!rel || !isSourcePath(rel))
                    throw new Fail("notAllowed", "rename would touch files outside the editable source", id);
                this.read(rel);
                const edits = found.get(rel) ?? new Map();
                edits.set(loc.textSpan.start, { start: loc.textSpan.start, end: loc.textSpan.start + loc.textSpan.length, text: `${loc.prefixText ?? ""}${name}${loc.suffixText ?? ""}` });
                found.set(rel, edits);
            }
        }
        if (!found.size)
            throw new Fail("noMatch", "the language service found nothing to rename", id);
        const changes = new Map([...found].map(([f, e]) => [f, [...e.values()]]));
        const plain = [...changes.values()].flat().every((e) => e.text === name);
        commit(changes, plain ? { identifiersOnly: true } : {});
        const word = new RegExp(`(?<![\\w$])${oldName.replace(/\$/g, "\\$")}(?![\\w$])`, "g");
        const left = this.sourceFiles().map((f) => [f, (this.read(f).match(word) ?? []).length]).filter(([, n]) => n > 0);
        output.push(left.length ? `rename: not changed (strings, comments, dynamic or unrelated uses of "${oldName}"): ${left.slice(0, 8).map(([f, n]) => `${f} x${n}`).join(", ")}` : "rename: no other mentions of the old name");
    }
    moveFile(from, to, commit, created) {
        resolveInRoot(this.root, to, "write");
        if (this.texts.has(to) || existsSync(join(this.root, to)))
            throw new Fail("notAllowed", "destination exists");
        const importEdits = new Map();
        for (const s of this.tsServices()) {
            if (!s.has(from))
                continue;
            for (const change of s.ls.getEditsForFileRename(join(this.root, from), join(this.root, to), ts.getDefaultFormatCodeSettings(), {})) {
                const rel = change.fileName.slice(this.root.length + 1);
                if (!isSourcePath(rel))
                    continue;
                this.read(rel);
                importEdits.set(rel, change.textChanges.map((c) => ({ start: c.span.start, end: c.span.start + c.span.length, text: c.newText })));
            }
        }
        const own = importEdits.get(from);
        if (own) {
            commit(new Map([[from, own]]));
            importEdits.delete(from);
        }
        if (importEdits.size)
            commit(importEdits);
        const body = this.read(from);
        created.add(to);
        this.tracker.load(to, "");
        this.texts.set(to, "");
        commit(new Map([[from, []], [to, [{ start: 0, end: 0, text: body }]]]), { deleted: new Set([from]), carries: new Map([[to, [{ file: from, start: 0, end: body.length, edit: 0, offset: 0 }]]]) });
    }
}
