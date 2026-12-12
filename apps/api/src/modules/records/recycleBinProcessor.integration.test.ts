import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, deleteRecord } from "./recordsService.js";
import { purgeAllExpiredRecycleBinRecords, RECYCLE_BIN_RETENTION_DAYS } from "./recycleBinProcessor.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)(
  "Recycle bin purge processor (added 2026-12-12, see docs/ARCHITECTURE.md -> \"Recycle bin / restore deleted records\")",
  () => {
    let tenantId: string;

    afterEach(async () => {
      if (tenantId) await cleanupTestTenant(tenantId);
    });

    it("purges a soft-deleted record once the retention window has fully elapsed", async () => {
      tenantId = await createTestTenant();

      const recordId = await withTenant(tenantId, async (db) => {
        const companyType = await getObjectTypeByName(db, tenantId, "company");
        const record = await createRecord(db, {
          tenantId,
          objectTypeId: companyType.id,
          properties: { name: "Old Corp" },
          primaryLabel: "Old Corp",
          actorType: "USER",
          actorId: "test",
        });
        await deleteRecord(db, { tenantId, recordId: record.id, actorType: "USER", actorId: "test" });
        return record.id;
      });

      // purgeAllExpiredRecycleBinRecords' cutoff is relative to `now`, so
      // simulating "91 days have passed" is just passing a `now` that far
      // in the future - no need to fake the clock or backdate deletedAt.
      const farFuture = new Date(Date.now() + (RECYCLE_BIN_RETENTION_DAYS + 1) * 24 * 60 * 60 * 1000);
      await purgeAllExpiredRecycleBinRecords(farFuture);

      await withTenant(tenantId, async (db) => {
        const remaining = await db.crmRecord.findMany({ where: { tenantId } });
        expect(remaining.map((r) => r.id)).not.toContain(recordId);
      });
    }, 20000);

    it("does not purge a record still within the retention window", async () => {
      tenantId = await createTestTenant();

      const recordId = await withTenant(tenantId, async (db) => {
        const companyType = await getObjectTypeByName(db, tenantId, "company");
        const record = await createRecord(db, {
          tenantId,
          objectTypeId: companyType.id,
          properties: { name: "Fresh Corp" },
          primaryLabel: "Fresh Corp",
          actorType: "USER",
          actorId: "test",
        });
        await deleteRecord(db, { tenantId, recordId: record.id, actorType: "USER", actorId: "test" });
        return record.id;
      });

      await purgeAllExpiredRecycleBinRecords(new Date());

      await withTenant(tenantId, async (db) => {
        const remaining = await db.crmRecord.findMany({ where: { tenantId } });
        expect(remaining.map((r) => r.id)).toContain(recordId);
      });
    }, 20000);
  },
);
