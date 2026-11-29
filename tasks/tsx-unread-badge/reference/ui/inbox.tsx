import { h } from "./h";
import { Badge } from "./badge";

export type Row = { id: string; title: string; unread: boolean };

export function Inbox(props: { rows: Row[] }) {
  if (props.rows.length === 0) return <p className="text-zinc-500">Nothing here</p>;
  return (
    <ul className="divide-y">
      {props.rows.map((r) => (
        <li className="py-2">
          {r.title}
          {r.unread && <Badge />}
        </li>
      ))}
    </ul>
  );
}
