import type { PropertyDefinition } from "@prisma/client";
import { evaluateFormula, FormulaError } from "../../lib/formulaEval.js";

/**
 * CALCULATION properties are never stored - always derived from the
 * record's other properties, same "live computed, never stale" philosophy
 * as rollups/forecast/lead scoring/Goals elsewhere in this app. Applied at
 * the route layer (recordsRoutes.ts), right before a record is returned to
 * a client, using the object type's PropertyDefinitions already fetched
 * there - keeps this feature's scope narrow and visible at the one place
 * records actually leave the server, rather than reaching into
 * recordsService.ts's core CRUD.
 */
export function applyCalculatedProperties(
  propertyDefs: PropertyDefinition[],
  properties: Record<string, unknown>,
): Record<string, unknown> {
  const calcDefs = propertyDefs.filter((p) => p.fieldType === "CALCULATION");
  if (calcDefs.length === 0) return properties;

  const numericValues: Record<string, number> = {};
  for (const [key, value] of Object.entries(properties)) {
    const num = typeof value === "number" ? value : Number(value);
    if (Number.isFinite(num)) numericValues[key] = num;
  }

  const result = { ...properties };
  for (const def of calcDefs) {
    const formula = (def.options as { formula?: string } | null)?.formula;
    if (!formula) {
      result[def.name] = null;
      continue;
    }
    try {
      result[def.name] = evaluateFormula(formula, numericValues);
    } catch (err) {
      if (!(err instanceof FormulaError)) throw err;
      // A formula can reference a property that isn't set (yet) or isn't
      // numeric on this particular record - a soft data-quality case, not
      // a reason to fail the whole record read.
      result[def.name] = null;
    }
  }
  return result;
}

/** CALCULATION properties are never client-writable - a client can't be
 * trusted to submit the "right" derived value, and there isn't a "right"
 * one to submit anyway since it's always recomputed on read. Strips them
 * out of a create/update payload before it ever reaches validation/
 * createRecord/updateRecord. */
export function stripCalculatedProperties(
  propertyDefs: PropertyDefinition[],
  properties: Record<string, unknown>,
): Record<string, unknown> {
  const calcNames = new Set(propertyDefs.filter((p) => p.fieldType === "CALCULATION").map((p) => p.name));
  if (calcNames.size === 0) return properties;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (!calcNames.has(key)) result[key] = value;
  }
  return result;
}
