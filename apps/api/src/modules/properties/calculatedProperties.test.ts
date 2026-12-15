import { describe, expect, it } from "vitest";
import type { PropertyDefinition } from "@prisma/client";
import { applyCalculatedProperties, stripCalculatedProperties } from "./calculatedProperties.js";

function def(overrides: Partial<PropertyDefinition>): PropertyDefinition {
  return {
    id: "id",
    tenantId: "tenant",
    objectTypeId: "obj",
    name: "x",
    label: "X",
    fieldType: "NUMBER",
    isUnique: false,
    isRequired: false,
    options: null,
    group: null,
    isPinned: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as PropertyDefinition;
}

describe("applyCalculatedProperties", () => {
  it("computes a formula from the record's own numeric properties", () => {
    const defs = [
      def({ name: "quantity", fieldType: "NUMBER" }),
      def({ name: "unit_price", fieldType: "NUMBER" }),
      def({ name: "total", fieldType: "CALCULATION", options: { formula: "quantity * unit_price" } }),
    ];
    const result = applyCalculatedProperties(defs, { quantity: 3, unit_price: 10 });
    expect(result.total).toBe(30);
  });

  it("returns null when the formula references a missing property", () => {
    const defs = [def({ name: "total", fieldType: "CALCULATION", options: { formula: "missing * 2" } })];
    const result = applyCalculatedProperties(defs, {});
    expect(result.total).toBeNull();
  });

  it("returns null when the property has no formula configured", () => {
    const defs = [def({ name: "total", fieldType: "CALCULATION", options: null })];
    const result = applyCalculatedProperties(defs, {});
    expect(result.total).toBeNull();
  });

  it("is a no-op when there are no calculation properties", () => {
    const defs = [def({ name: "quantity", fieldType: "NUMBER" })];
    const properties = { quantity: 5 };
    expect(applyCalculatedProperties(defs, properties)).toEqual(properties);
  });

  describe("date arithmetic (added 2026-12-15)", () => {
    it("computes a day difference between two DATE properties", () => {
      const defs = [
        def({ name: "start_date", fieldType: "DATE" }),
        def({ name: "end_date", fieldType: "DATE" }),
        def({ name: "days_elapsed", fieldType: "CALCULATION", options: { formula: "end_date - start_date" } }),
      ];
      const result = applyCalculatedProperties(defs, { start_date: "2026-01-01", end_date: "2026-01-11" });
      expect(result.days_elapsed).toBe(10);
    });

    it("lets a formula reference the `today` pseudo-property for a renewal countdown", () => {
      const defs = [
        def({ name: "renewal_date", fieldType: "DATE" }),
        def({ name: "days_until_renewal", fieldType: "CALCULATION", options: { formula: "renewal_date - today" } }),
      ];
      const inThreeDays = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
      const result = applyCalculatedProperties(defs, { renewal_date: inThreeDays });
      expect(result.days_until_renewal).toBe(3);
    });

    it("returns null when a DATE property referenced by a formula is unset", () => {
      const defs = [
        def({ name: "renewal_date", fieldType: "DATE" }),
        def({ name: "days_until_renewal", fieldType: "CALCULATION", options: { formula: "renewal_date - today" } }),
      ];
      const result = applyCalculatedProperties(defs, {});
      expect(result.days_until_renewal).toBeNull();
    });
  });
});

describe("stripCalculatedProperties", () => {
  it("removes calculated property keys from a client-submitted payload", () => {
    const defs = [
      def({ name: "quantity", fieldType: "NUMBER" }),
      def({ name: "total", fieldType: "CALCULATION", options: { formula: "quantity * 2" } }),
    ];
    const result = stripCalculatedProperties(defs, { quantity: 3, total: 999 });
    expect(result).toEqual({ quantity: 3 });
  });

  it("is a no-op when there are no calculation properties", () => {
    const defs = [def({ name: "quantity", fieldType: "NUMBER" })];
    const properties = { quantity: 5 };
    expect(stripCalculatedProperties(defs, properties)).toEqual(properties);
  });
});
