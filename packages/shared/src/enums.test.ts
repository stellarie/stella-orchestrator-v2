import { describe, it, expect } from "vitest";
import { RoleSchema, ModeSchema } from "./enums.js";

describe("enums", () => {
  it("accepts a valid role", () => {
    expect(RoleSchema.parse("coder")).toBe("coder");
  });
  it("accepts the reviewer role", () => {
    expect(RoleSchema.parse("reviewer")).toBe("reviewer");
  });
  it("rejects an unknown role (architect is a driver role, not a worker)", () => {
    expect(() => RoleSchema.parse("architect")).toThrow();
  });
  it("accepts valid modes", () => {
    expect(ModeSchema.parse("delegated")).toBe("delegated");
  });
});
