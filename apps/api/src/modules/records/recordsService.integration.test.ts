import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createProperty } from "../properties/propertiesService.js";
import { createRecord, deleteRecord, getRecord, listDeletedRecords, listRecords, purgeRecord, restoreRecord, ValidationError } from "./recordsService.js";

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

describe.skipIf(!dbAvailable)("createRecord required-field validation for MULTI_SELECT (added 2026-12-10)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("rejects an empty array for a required MULTI_SELECT property", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const companyType = await getObjectTypeByName(db, tenantId, "company");
      await createProperty(db, {
        tenantId,
        objectTypeId: companyType.id,
        name: "regions",
        label: "Regions",
        fieldType: "MULTI_SELECT",
        isRequired: true,
        options: { choices: ["na", "emea", "apac"] },
      });

      await expect(
        createRecord(db, {
          tenantId,
          objectTypeId: companyType.id,
          properties: { name: "Acme Corp", regions: [] },
          primaryLabel: "Acme Corp",
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it("accepts a non-empty array for a required MULTI_SELECT property", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const companyType = await getObjectTypeByName(db, tenantId, "company");
      await createProperty(db, {
        tenantId,
        objectTypeId: companyType.id,
        name: "regions",
        label: "Regions",
        fieldType: "MULTI_SELECT",
        isRequired: true,
        options: { choices: ["na", "emea", "apac"] },
      });

      const record = await createRecord(db, {
        tenantId,
        objectTypeId: companyType.id,
        properties: { name: "Acme Corp", regions: ["na"] },
        primaryLabel: "Acme Corp",
        actorType: "USER",
        actorId: "test",
      });
      expect((record.properties as Record<string, unknown>).regions).toEqual(["na"]);
    });
  });
});

describe.skipIf(!dbAvailable)("Recycle bin (added 2026-12-12, see docs/ARCHITECTURE.md -> \"Recycle bin / restore deleted records\")", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("soft-deletes a record: it disappears from listRecords/getRecord but is not actually destroyed", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const companyType = await getObjectTypeByName(db, tenantId, "company");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: companyType.id,
        properties: { name: "Acme Corp" },
        primaryLabel: "Acme Corp",
        actorType: "USER",
        actorId: "test",
      });

      await deleteRecord(db, { tenantId, recordId: record.id, actorType: "USER", actorId: "test" });

      const viewer = { isAdminOrOwner: true, teamIds: [] };
      await expect(getRecord(db, tenantId, record.id, viewer)).rejects.toThrow();
      const listed = await listRecords(db, { tenantId, objectTypeId: companyType.id, viewer });
      expect(listed.map((r) => r.id)).not.toContain(record.id);

      const deleted = await listDeletedRecords(db, { tenantId, objectTypeId: companyType.id, viewer });
      expect(deleted).toHaveLength(1);
      expect(deleted[0].id).toBe(record.id);
      expect(deleted[0].deletedAt).not.toBeNull();
    });
  }, 20000);

  it("restoreRecord un-deletes a record, putting it back in listRecords/getRecord", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const companyType = await getObjectTypeByName(db, tenantId, "company");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: companyType.id,
        properties: { name: "Acme Corp" },
        primaryLabel: "Acme Corp",
        actorType: "USER",
        actorId: "test",
      });
      await deleteRecord(db, { tenantId, recordId: record.id, actorType: "USER", actorId: "test" });

      await restoreRecord(db, { tenantId, recordId: record.id, actorType: "USER", actorId: "test" });

      const viewer = { isAdminOrOwner: true, teamIds: [] };
      const restored = await getRecord(db, tenantId, record.id, viewer);
      expect(restored.id).toBe(record.id);
      expect(restored.deletedAt).toBeNull();
    });
  }, 20000);

  it("purgeRecord permanently removes a soft-deleted record, and refuses a record that isn't in the bin", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const companyType = await getObjectTypeByName(db, tenantId, "company");
      const live = await createRecord(db, {
        tenantId,
        objectTypeId: companyType.id,
        properties: { name: "Live Corp" },
        primaryLabel: "Live Corp",
        actorType: "USER",
        actorId: "test",
      });
      await expect(purgeRecord(db, { tenantId, recordId: live.id, actorType: "USER", actorId: "test" })).rejects.toThrow();

      const trashed = await createRecord(db, {
        tenantId,
        objectTypeId: companyType.id,
        properties: { name: "Trashed Corp" },
        primaryLabel: "Trashed Corp",
        actorType: "USER",
        actorId: "test",
      });
      await deleteRecord(db, { tenantId, recordId: trashed.id, actorType: "USER", actorId: "test" });
      await purgeRecord(db, { tenantId, recordId: trashed.id, actorType: "USER", actorId: "test" });

      const viewer = { isAdminOrOwner: true, teamIds: [] };
      const deleted = await listDeletedRecords(db, { tenantId, objectTypeId: companyType.id, viewer });
      expect(deleted.map((r) => r.id)).not.toContain(trashed.id);
    });
  }, 20000);
});
