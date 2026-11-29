import { h } from "./h";

export function Table(props: { rows: string[]; loading?: boolean }) {
  if (props.loading) return <div className="animate-pulse text-zinc-400">Loading</div>;
  return (
    <table className="w-full text-sm">
      {props.rows.map((r) => (
        <tr className="border-b even:bg-zinc-50">
          <td className="px-3">{r}</td>
        </tr>
      ))}
    </table>
  );
}
