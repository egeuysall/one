import { h } from "./h";

export function Button(props: { variant: "primary" | "ghost"; label: string }) {
  const tone = props.variant === "primary" ? "bg-black text-white" : "bg-transparent text-black";
  return <button className={`rounded-md px-4 py-2 ${tone}`}>{props.label}</button>;
}
