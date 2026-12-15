import { describe, expect, it } from "vitest";
import { appendSignature, renderTemplate } from "./emailSender.js";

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

describe("appendSignature (added 2026-12-15, see docs/ARCHITECTURE.md -> \"Per-user email signature\")", () => {
  it("appends the signature after a blank line", () => {
    expect(appendSignature("Hi Jane", "Best,\nSam")).toBe("Hi Jane\n\nBest,\nSam");
  });

  it("is a no-op for null, undefined, or a blank/whitespace-only signature", () => {
    expect(appendSignature("Hi Jane", null)).toBe("Hi Jane");
    expect(appendSignature("Hi Jane", undefined)).toBe("Hi Jane");
    expect(appendSignature("Hi Jane", "   ")).toBe("Hi Jane");
  });
});
