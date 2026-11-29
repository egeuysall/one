import type { Status } from "./status";

const labels: Record<Status, string> = {
  todo: "To do",
  doing: "In progress",
  done: "Done",
  archived: "Archived",
};

export const statusLabel = (s: Status) => labels[s];
