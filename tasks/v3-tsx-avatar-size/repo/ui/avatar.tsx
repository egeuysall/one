import { h } from "./h";

export function Avatar(props: { src: string; name: string }) {
  return <img className="rounded-full h-8 w-8" src={props.src} />;
}
