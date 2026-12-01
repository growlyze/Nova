import type { RollupAggregate } from "@prisma/client";

/**
 * Shared by rollupsService.ts and customReportsService.ts - both reduce a
 * list of numbers to one value via the same small set of aggregate types.
 * Extracted once a second real caller showed up, same discipline as
 * lib/conditionMatching.ts.
 */
export function aggregate(aggregateType: RollupAggregate, values: number[]): number {
  if (values.length === 0) return 0;
  switch (aggregateType) {
    case "COUNT":
      return values.length;
    case "SUM":
      return values.reduce((a, b) => a + b, 0);
    case "AVG":
      return values.reduce((a, b) => a + b, 0) / values.length;
    case "MIN":
      return Math.min(...values);
    case "MAX":
      return Math.max(...values);
  }
}
