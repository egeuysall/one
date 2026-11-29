import { h } from "./h";

export function Avatar(props: { src: string; name: string; size?: "sm" | "lg" }) {
  const box = props.size === "lg" ? "h-12 w-12" : "h-8 w-8";
  return <img className={`rounded-full ${box}`} src={props.src} alt={props.name} />;
}
