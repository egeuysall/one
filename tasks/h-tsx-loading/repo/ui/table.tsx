import { h } from "./h";

export function Table(props: { rows: string[] }) {
  return (
    <table className="w-full text-sm">
      {props.rows.map((r) => (
        <tr className="border-b">
          <td className="p-2">{r}</td>
        </tr>
      ))}
    </table>
  );
}
