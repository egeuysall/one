import { validate, type Signup } from "./signup";

export const errorText = (input: Signup) => validate(input).join("; ");
