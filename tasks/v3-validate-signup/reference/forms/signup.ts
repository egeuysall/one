export type Signup = { email: string; password: string };

export function validate(input: Signup): string[] {
  const errors: string[] = [];
  if (!input.email.includes("@")) errors.push("invalid email");
  if (input.password.length < 8) errors.push("password too short");
  return errors;
}
