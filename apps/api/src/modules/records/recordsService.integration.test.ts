import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, listRecords } from "./recordsService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("listRecords search (added 2026-12-09, see docs/ARCHITECTURE.md -> \"Record-association type-ahead search\")", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("matches on primaryLabel, case-insensitively and substring, regardless of object type", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const companyType = await getObjectTypeByName(db, tenantId, "company");
      await createRecord(db, {
        tenantId,
        objectTypeId: companyType.id,
        properties: { name: "Acme Corp" },
        primaryLabel: "Acme Corp",
        actorType: "USER",
        actorId: "test",
      });
      await createRecord(db, {
        tenantId,
        objectTypeId: companyType.id,
        properties: { name: "Globex Inc" },
        primaryLabel: "Globex Inc",
        actorType: "USER",
        actorId: "test",
      });

      const results = await listRecords(db, {
        tenantId,
        objectTypeId: companyType.id,
        viewer: { isAdminOrOwner: true, teamIds: [] },
        search: "acme",
      });
      expect(results).toHaveLength(1);
      expect(results[0].primaryLabel).toBe("Acme Corp");
    });
  });

  it("returns no results for a search term matching nothing, rather than falling back to every record", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const companyType = await getObjectTypeByName(db, tenantId, "company");
      await createRecord(db, {
        tenantId,
        objectTypeId: companyType.id,
        properties: { name: "Acme Corp" },
        primaryLabel: "Acme Corp",
        actorType: "USER",
        actorId: "test",
      });

      const results = await listRecords(db, {
        tenantId,
        objectTypeId: companyType.id,
        viewer: { isAdminOrOwner: true, teamIds: [] },
        search: "nonexistent",
      });
      expect(results).toHaveLength(0);
    });
  });
});
