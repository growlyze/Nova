import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { globalSearch } from "./searchService.js";

const dbAvailable = await isDbAvailable();
const VIEWER = { isAdminOrOwner: true, teamIds: [] as string[] };

describe.skipIf(!dbAvailable)("global search", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function make(objectTypeName: string, properties: Record<string, unknown>) {
    return withTenant(tenantId, async (db) => {
      const type = await getObjectTypeByName(db, tenantId, objectTypeName);
      return createRecord(db, { tenantId, objectTypeId: type.id, properties, actorType: "USER", actorId: "test" });
    });
  }

  it("returns nothing for a one-character query", async () => {
    tenantId = await createTestTenant();
    await make("company", { name: "Acme Rockets" });

    await withTenant(tenantId, async (db) => {
      const results = await globalSearch(db, tenantId, "a", VIEWER);
      expect(results).toEqual([]);
    });
  });

  it("matches a company by name, case-insensitively, across the full properties blob not just primaryLabel", async () => {
    tenantId = await createTestTenant();
    const company = await make("company", { name: "Acme Rockets" });

    await withTenant(tenantId, async (db) => {
      const results = await globalSearch(db, tenantId, "rocket", VIEWER);
      expect(results).toHaveLength(1);
      expect(results[0].objectType).toBe("company");
      expect(results[0].records[0]).toEqual({ id: company.id, label: "Acme Rockets" });
    });
  });

  it("builds a contact's label from first+last name, not primaryLabel (which the UI never sets)", async () => {
    tenantId = await createTestTenant();
    await make("contact", { first_name: "Jane", last_name: "Doe", email: "jane@example.com" });

    await withTenant(tenantId, async (db) => {
      const results = await globalSearch(db, tenantId, "jane", VIEWER);
      expect(results).toHaveLength(1);
      expect(results[0].records[0].label).toBe("Jane Doe");
    });
  });

  it("matches a contact found only via email, not name", async () => {
    tenantId = await createTestTenant();
    await make("contact", { first_name: "Jane", last_name: "Doe", email: "unique-handle@example.com" });

    await withTenant(tenantId, async (db) => {
      const results = await globalSearch(db, tenantId, "unique-handle", VIEWER);
      expect(results).toHaveLength(1);
      expect(results[0].records[0].label).toBe("Jane Doe");
    });
  });

  it("groups matches from multiple object types separately", async () => {
    tenantId = await createTestTenant();
    await make("company", { name: "Widget Co" });
    await make("deal", { name: "Widget Co - renewal" });

    await withTenant(tenantId, async (db) => {
      const results = await globalSearch(db, tenantId, "widget", VIEWER);
      const types = results.map((r) => r.objectType).sort();
      expect(types).toEqual(["company", "deal"]);
    });
  });

  it("never returns a quote_line_item or other internal/child object type", async () => {
    tenantId = await createTestTenant();
    await make("quote_line_item", { product_name: "Special Widget", quantity: 1, unit_price: 10, line_total: 10 });

    await withTenant(tenantId, async (db) => {
      const results = await globalSearch(db, tenantId, "widget", VIEWER);
      expect(results.find((r) => r.objectType === "quote_line_item")).toBeUndefined();
    });
  });

  it("a non-admin viewer never sees a record restricted to a team they're not on", async () => {
    tenantId = await createTestTenant();
    const restrictedTeam = await withTenant(tenantId, (db) => db.team.create({ data: { tenantId, name: "Restricted team" } }));
    await withTenant(tenantId, async (db) => {
      const type = await getObjectTypeByName(db, tenantId, "company");
      await createRecord(db, {
        tenantId,
        objectTypeId: type.id,
        properties: { name: "Hidden Hush Corp" },
        visibleTeamId: restrictedTeam.id,
        actorType: "USER",
        actorId: "test",
      });
    });

    await withTenant(tenantId, async (db) => {
      const results = await globalSearch(db, tenantId, "hush", { isAdminOrOwner: false, teamIds: [] });
      expect(results).toEqual([]);
    });
  });
});
