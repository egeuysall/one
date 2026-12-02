import { Box, Text, useApp, useInput, useStdout } from "ink";
import { useEffect, useMemo, useRef, useState } from "react";
import { Code } from "@/components/ui/code";
import { Spinner } from "@/components/ui/spinner";
import { StatusMessage } from "@/components/ui/status-message";
import { TextInput } from "@/components/ui/text-input";
import { clean } from "@/lib/model";
import { choose, save, type Chosen } from "@/lib/session";
import { parseExample, scan, solve, type Example, type Outcome } from "../../../../training/agent.ts";
import { CLI_NAME } from "../../../config/src/index.ts";

type Phase =
  | { at: "pick" }
  | { at: "examples"; chosen: Chosen; examples: Example[] }
  | { at: "working"; chosen: Chosen; examples: Example[]; now: string; log: string[] }
  | { at: "review"; chosen: Chosen; outcome: Outcome; examples: Example[] };

type Note = { tone: "success" | "warning" | "error" | "info"; text: string };

const SHOWN = 8;

export function AgentSession({ dir }: { dir: string }) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const width = Math.max(30, Math.min(100, (stdout.columns || 80) - 2));
  const [round, setRound] = useState(0);
  const targets = useMemo(() => scan(dir), [dir, round]);
  const [phase, setPhase] = useState<Phase>({ at: "pick" });
  const [value, setValue] = useState("");
  const [note, setNote] = useState<Note | null>(null);
  const stop = useRef<AbortController | null>(null);
  // Leaving by any route (including ctrl+c) stops the search after the step in progress.
  useEffect(() => () => stop.current?.abort(), []);

  const go = (next: Phase, message: Note | null = null) => { setPhase(next); setNote(message); setValue(""); };
  const problem = (e: unknown): Note => ({ tone: "error", text: e instanceof Error ? e.message : String(e) });

  const run = async (chosen: Chosen, examples: Example[]) => {
    const controller = (stop.current = new AbortController());
    const log: string[] = [];
    let now = "starting the sandbox";
    const show = () => { if (!controller.signal.aborted) setPhase({ at: "working", chosen, examples, now, log: [...log] }); };
    setNote(null);
    show();
    try {
      const outcome = await solve(dir, chosen.target, examples, {
        source: chosen.source,
        signal: controller.signal,
        seed: Date.now() % 100_000,
        onStep: (s) => {
          if (s.kind === "batch") now = `round ${s.round} of ${s.rounds}: asking the ${s.label} for 20 attempts`;
          else log.push(s.fresh ? `tested ${s.fresh} new. best so far passes ${s.best} of ${s.of}.` : "nothing new that was a complete function.");
          show();
        },
      });
      if (controller.signal.aborted) return;
      if (outcome.alreadyPasses) go({ at: "pick" }, { tone: "success", text: `${chosen.target.name} already passes your examples. nothing to change.` });
      else go({ at: "review", chosen, outcome, examples });
    } catch (e) {
      if (!controller.signal.aborted) go({ at: "examples", chosen, examples }, problem(e));
    }
  };

  const submit = (text: string) => {
    const line = text.trim();
    if (line === "quit" || line === "exit") return exit();
    try {
      if (phase.at === "pick") {
        if (!line) return;
        if (line === "list") { setRound((r) => r + 1); return go({ at: "pick" }); }
        const picked = choose(dir, targets, line);
        if ("problem" in picked) return setNote({ tone: "warning", text: picked.problem });
        go({ at: "examples", chosen: picked, examples: picked.target.examples });
      } else if (phase.at === "examples") {
        if (!line) {
          if (phase.examples.length) return void run(phase.chosen, phase.examples);
          return setNote({ tone: "warning", text: "i need at least one example. it is how i know an attempt is right." });
        }
        const example = parseExample(line, phase.chosen.target.name);
        if (!example) return setNote({ tone: "warning", text: `write it like: ${phase.chosen.target.name}(input) => output` });
        go({ ...phase, examples: [...phase.examples, example] });
      }
    } catch (e) {
      setNote(problem(e));
    }
  };

  useInput((input, key) => {
    if (key.escape) {
      if (phase.at === "pick") return exit();
      stop.current?.abort();
      return go({ at: "pick" }, phase.at === "working" ? { tone: "info", text: "stopped. nothing written." } : null);
    }
    if (phase.at !== "review") return;
    const { chosen, outcome, examples } = phase;
    if (!outcome.code) {
      if (input === "r") void run(chosen, examples);
      else if (input === "e") go({ at: "examples", chosen, examples });
      else if (input === "n") go({ at: "pick" });
      return;
    }
    if (input === "y") {
      try {
        save(dir, chosen, outcome.code);
        setRound((r) => r + 1);
        go({ at: "pick" }, { tone: "success", text: `wrote ${chosen.target.name} to ${chosen.target.file}` });
      } catch (e) {
        go({ at: "pick" }, problem(e));
      }
    } else if (input === "n") go({ at: "pick" }, { tone: "info", text: "nothing written." });
    else if (input === "r") void run(chosen, examples);
  });

  const name = phase.at === "pick" ? "" : phase.chosen.target.name;
  const ask = (hint: string, placeholder: string) => (
    <Box flexDirection="column">
      <TextInput key={phase.at} value={value} onValueChange={setValue} onSubmit={submit} placeholder={placeholder} width={width} autoFocus />
      <Text dimColor>{hint}</Text>
    </Box>
  );
  const exampleList = (examples: Example[]) => examples.map((e, i) => <Text key={i}>{"  "}{clean(e.call)} <Text dimColor>=&gt;</Text> {clean(e.expected)}</Text>);

  return (
    <Box flexDirection="column" gap={1}>
      <Box columnGap={1} flexWrap="wrap">
        <Text bold>{CLI_NAME} functions</Text>
        <Text dimColor>the planner runs on our server, the code model on your machine. the code model can't read english: your examples are the task.</Text>
      </Box>
      {note && <StatusMessage variant={note.tone}>{clean(note.text)}</StatusMessage>}

      {phase.at === "pick" && (
        <>
          {targets.length > 0 && (
            <Box flexDirection="column">
              {targets.slice(0, SHOWN).map((t, i) => (
                <Box key={`${t.file}:${t.name}`} columnGap={1}>
                  <Text>{String(i + 1).padStart(2)} {clean(t.name)}</Text>
                  <Text dimColor wrap="truncate">{clean(t.file)}{t.stub ? ", unfinished" : ""}</Text>
                </Box>
              ))}
              {targets.length > SHOWN && <Text dimColor>   and {targets.length - SHOWN} more. type a name.</Text>}
            </Box>
          )}
          <Box flexDirection="column">
            <Text>{targets.length ? "Pick a function by number or name, or start a new one:" : "No functions here yet. Type the first line of a new one:"}</Text>
            {ask("add // and a description after {. list, quit, or esc.", "function isEven(n: number): boolean { // true when n is even")}
          </Box>
        </>
      )}

      {phase.at === "examples" && (
        <Box flexDirection="column">
          <Text>Examples for <Text bold>{clean(name)}</Text>. 3 or more, including an edge case, works best.</Text>
          {exampleList(phase.examples)}
          {ask(phase.examples.length ? "add another, or press enter on an empty line to start. esc goes back." : "one per line. esc goes back.", `${name}(input) => output`)}
        </Box>
      )}

      {phase.at === "working" && (
        <Box flexDirection="column">
          {phase.log.map((line, i) => <Text key={i} dimColor>  {line}</Text>)}
          <Spinner label={phase.now} />
          <Text dimColor>esc to stop.</Text>
        </Box>
      )}

      {phase.at === "review" && phase.outcome.code && (
        <Box flexDirection="column" gap={1}>
          <Code>{clean(phase.outcome.code)}</Code>
          <Box flexDirection="column">
            <StatusMessage variant="warning">passes your {phase.examples.length} examples and the type check. that is not proof it is right.</StatusMessage>
            <Text dimColor>  {phase.outcome.passing} version(s) passed after {phase.outcome.tried} attempts, {phase.outcome.seconds.toFixed(0)}s. showing the shortest.</Text>
          </Box>
          <Text>y write to {clean(phase.chosen.target.file)}, n discard, r search again</Text>
        </Box>
      )}

      {phase.at === "review" && !phase.outcome.code && (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="column">
            <StatusMessage variant="error">no answer. none of {phase.outcome.tested} different attempts passed everything.</StatusMessage>
            <Text dimColor>  best passed {phase.outcome.best} of {phase.examples.length}. nothing written.</Text>
          </Box>
          <Text>r search again, e edit examples, n pick another</Text>
        </Box>
      )}
    </Box>
  );
}
