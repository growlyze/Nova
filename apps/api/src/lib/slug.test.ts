import { describe, expect, it } from "vitest";
import { slugify } from "./slug.js";

describe("slugify", () => {
  it("lowercases and replaces non-alphanumeric runs with a single dash", () => {
    expect(slugify("Acme Corp, Inc.")).toBe("acme-corp-inc");
  });

  it("strips leading/trailing dashes", () => {
    expect(slugify("  -Weird Name-  ")).toBe("weird-name");
  });

  it("falls back to 'tenant' for input that collapses to nothing", () => {
    expect(slugify("!!!")).toBe("tenant");
  });
});
