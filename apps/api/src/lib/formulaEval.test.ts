import { describe, expect, it } from "vitest";
import { evaluateFormula, FormulaError } from "./formulaEval.js";

describe("evaluateFormula", () => {
  it("evaluates basic arithmetic with standard precedence", () => {
    expect(evaluateFormula("2 + 3 * 4", {})).toBe(14);
    expect(evaluateFormula("(2 + 3) * 4", {})).toBe(20);
  });

  it("resolves identifiers against the values map", () => {
    expect(evaluateFormula("quantity * unit_price", { quantity: 3, unit_price: 9.5 })).toBeCloseTo(28.5);
  });

  it("supports unary minus and nested parens", () => {
    expect(evaluateFormula("-(2 + 3)", {})).toBe(-5);
  });

  it("supports division", () => {
    expect(evaluateFormula("10 / 4", {})).toBe(2.5);
  });

  it("throws FormulaError for an unknown identifier", () => {
    expect(() => evaluateFormula("missing_prop + 1", {})).toThrow(FormulaError);
  });

  it("throws FormulaError for a non-numeric referenced value", () => {
    expect(() => evaluateFormula("name + 1", { name: NaN })).toThrow(FormulaError);
  });

  it("throws FormulaError for an invalid character", () => {
    expect(() => evaluateFormula("1 + $", {})).toThrow(FormulaError);
  });

  it("throws FormulaError for trailing garbage", () => {
    expect(() => evaluateFormula("1 + 1 2", {})).toThrow(FormulaError);
  });

  it("throws FormulaError for unbalanced parens", () => {
    expect(() => evaluateFormula("(1 + 2", {})).toThrow(FormulaError);
  });
});
