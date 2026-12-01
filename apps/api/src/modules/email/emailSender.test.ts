import { describe, expect, it } from "vitest";
import { renderTemplate } from "./emailSender.js";

describe("renderTemplate", () => {
  it("fills in known placeholders", () => {
    expect(renderTemplate("Hi {{first_name}}!", { first_name: "Jane" })).toBe("Hi Jane!");
  });

  it("leaves unknown placeholders untouched instead of blanking them", () => {
    expect(renderTemplate("Hi {{missing}}!", { first_name: "Jane" })).toBe("Hi {{missing}}!");
  });

  it("stringifies non-string property values", () => {
    expect(renderTemplate("Amount: {{amount}}", { amount: 500 })).toBe("Amount: 500");
  });

  it("treats null/undefined as missing, not empty string", () => {
    expect(renderTemplate("Value: {{x}}", { x: null })).toBe("Value: {{x}}");
  });
});
