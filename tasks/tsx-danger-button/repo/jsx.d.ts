declare namespace JSX {
  interface IntrinsicElements { [name: string]: any }
  type Element = import("./ui/h").VNode;
}
