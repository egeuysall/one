import { h } from "./h";

export function List(props: { items: string[] }) {
  if (props.items.length === 0) return <p className="text-zinc-500">Nothing yet</p>;
  return (
    <ul className="space-y-2">
      {props.items.map((item) => (
        <li>{item}</li>
      ))}
    </ul>
  );
}
