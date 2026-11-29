import { h } from "./h";

export function List(props: { items: string[] }) {
  return (
    <ul className="space-y-1">
      {props.items.map((item) => (
        <li>{item}</li>
      ))}
    </ul>
  );
}
