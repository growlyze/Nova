import { describe, expect, it } from "vitest";
import { hashPropertyValue } from "./propertiesService.js";

describe("hashPropertyValue", () => {
  it("is deterministic for the same value", () => {
    expect(hashPropertyValue("jane@acme.com")).toBe(hashPropertyValue("jane@acme.com"));
  });

  it("produces different hashes for different values", () => {
    expect(hashPropertyValue("jane@acme.com")).not.toBe(hashPropertyValue("john@acme.com"));
  });

  it("distinguishes values that stringify similarly but aren't equal", () => {
    // "1" (string) and 1 (number) must not collide - JSON.stringify differs ('"1"' vs '1').
    expect(hashPropertyValue("1")).not.toBe(hashPropertyValue(1));
  });
});
