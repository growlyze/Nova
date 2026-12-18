import { describe, expect, it } from "vitest";
import { nextOccurrenceOfHourUTC } from "./emailBlastsService.js";

describe("nextOccurrenceOfHourUTC", () => {
  it("returns later today when that hour hasn't happened yet today", () => {
    const from = new Date(Date.UTC(2026, 5, 10, 8, 30, 0));
    const next = nextOccurrenceOfHourUTC(14, from);
    expect(next.toISOString()).toBe("2026-06-10T14:00:00.000Z");
  });

  it("rolls over to tomorrow when that hour already passed today", () => {
    const from = new Date(Date.UTC(2026, 5, 10, 20, 0, 0));
    const next = nextOccurrenceOfHourUTC(14, from);
    expect(next.toISOString()).toBe("2026-06-11T14:00:00.000Z");
  });

  it("rolls over to tomorrow when the hour is exactly now", () => {
    const from = new Date(Date.UTC(2026, 5, 10, 14, 0, 0));
    const next = nextOccurrenceOfHourUTC(14, from);
    expect(next.toISOString()).toBe("2026-06-11T14:00:00.000Z");
  });
});
