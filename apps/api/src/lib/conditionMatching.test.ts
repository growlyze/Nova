import { describe, expect, it } from "vitest";
import { matchesCondition } from "./conditionMatching.js";

describe("matchesCondition - is_empty/is_not_empty with array values (MULTI_SELECT)", () => {
  it("treats an empty array as empty", () => {
    expect(matchesCondition({ tags: [] }, { property: "tags", operator: "is_empty" })).toBe(true);
    expect(matchesCondition({ tags: [] }, { property: "tags", operator: "is_not_empty" })).toBe(false);
  });

  it("treats a non-empty array as not empty", () => {
    expect(matchesCondition({ tags: ["a"] }, { property: "tags", operator: "is_empty" })).toBe(false);
    expect(matchesCondition({ tags: ["a"] }, { property: "tags", operator: "is_not_empty" })).toBe(true);
  });

  it("still treats a missing property as empty", () => {
    expect(matchesCondition({}, { property: "tags", operator: "is_empty" })).toBe(true);
  });
});
