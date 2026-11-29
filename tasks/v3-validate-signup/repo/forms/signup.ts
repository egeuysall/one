export type Signup = { email: string; password: string };

export function validate(input: Signup): string[] {
  const errors: string[] = [];
  if (!input.email.includes("@")) errors.push("invalid email");
  return errors;
}
