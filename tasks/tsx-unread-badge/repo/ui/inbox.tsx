import { h } from "./h";

export type Row = { id: string; title: string; unread: boolean };

export function Inbox(props: { rows: Row[] }) {
  return (
    <ul className="divide-y">
      {props.rows.map((r) => (
        <li className="py-2">{r.title}</li>
      ))}
    </ul>
  );
}
