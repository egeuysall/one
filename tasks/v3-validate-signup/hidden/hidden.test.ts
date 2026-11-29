import { expect, test } from "bun:test";
import { validate } from "../forms/signup";
import { errorText } from "../forms/message";
test("password", () => {
  expect(validate({ email: "x", password: "123" })).toEqual(["invalid email", "password too short"]);
  expect(errorText({ email: "x", password: "123" })).toBe("invalid email; password too short");
  expect(errorText({ email: "a@b", password: "12345678" })).toBe("");
});
