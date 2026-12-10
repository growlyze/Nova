/**
 * Shared by listsService.ts's dynamic-list filtering, scoringService.ts's
 * lead-scoring rules, and recordsService.ts's ad-hoc record-list filtering
 * (object workspace views) - all three are "does this record's properties
 * match this condition" checks over the same small set of operators,
 * extracted here once more than one real caller showed up.
 */
import { z } from "zod";

export const CONDITION_OPERATORS = ["equals", "not_equals", "contains", "is_empty", "is_not_empty", "greater_than", "less_than"] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

export interface FilterCondition {
  property: string;
  operator: ConditionOperator;
  value?: unknown;
}

export interface FilterConfig {
  match: "all" | "any";
  conditions: FilterCondition[];
}

/** The one zod shape every route that accepts a filter group validates
 * against - lists (saved views), ad-hoc record-list filtering, and any
 * future caller - so the wire format can't drift between them. */
export const FilterConfigSchema = z.object({
  match: z.enum(["all", "any"]),
  conditions: z.array(z.object({ property: z.string().min(1), operator: z.enum(CONDITION_OPERATORS), value: z.unknown().optional() })),
});

/** Shared by listsService.ts's dynamic-list membership AND
 * recordsService.ts's ad-hoc record-list filtering (object workspace views)
 * - both are "does this record's properties match this whole filter group"
 * checks, same all/any-of-conditions semantics. */
export function matchesFilter(properties: Record<string, unknown>, filter: FilterConfig): boolean {
  if (filter.conditions.length === 0) return true;
  return filter.match === "any"
    ? filter.conditions.some((c) => matchesCondition(properties, c))
    : filter.conditions.every((c) => matchesCondition(properties, c));
}

export function matchesCondition(properties: Record<string, unknown>, condition: FilterCondition): boolean {
  const raw = properties[condition.property];
  switch (condition.operator) {
    case "is_empty":
      return raw === undefined || raw === null || raw === "" || (Array.isArray(raw) && raw.length === 0);
    case "is_not_empty":
      return !(raw === undefined || raw === null || raw === "" || (Array.isArray(raw) && raw.length === 0));
    case "equals":
      return String(raw ?? "") === String(condition.value ?? "");
    case "not_equals":
      return String(raw ?? "") !== String(condition.value ?? "");
    case "contains":
      return String(raw ?? "").toLowerCase().includes(String(condition.value ?? "").toLowerCase());
    case "greater_than":
    case "less_than": {
      const left = Number(raw);
      const right = Number(condition.value);
      if (!Number.isNaN(left) && !Number.isNaN(right)) {
        return condition.operator === "greater_than" ? left > right : left < right;
      }
      // Fall back to string comparison when either side isn't numeric -
      // still a total order, just not a numeric one.
      const cmp = String(raw ?? "").localeCompare(String(condition.value ?? ""));
      return condition.operator === "greater_than" ? cmp > 0 : cmp < 0;
    }
    default:
      return false;
  }
}
