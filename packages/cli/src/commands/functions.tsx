import { AgentSession } from "@/components/agent-session";
import { Themed } from "@/components/shell";

export const description = "write one function from examples, using only the from-scratch model";

export default function Functions() {
  return <Themed><AgentSession dir={process.cwd()} /></Themed>;
}
