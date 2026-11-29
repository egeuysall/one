import { h } from "./h";

export function Button(props: { variant: "primary" | "ghost" | "danger"; label: string; disabled?: boolean }) {
  const tone = props.variant === "primary" ? "bg-black text-white" : props.variant === "danger" ? "bg-red-600 text-white" : "bg-transparent text-black";
  return <button disabled={props.disabled} className={`rounded-md px-6 py-2 ${tone}${props.disabled ? " opacity-50" : ""}`}>{props.label}</button>;
}
