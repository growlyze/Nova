import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createRecord } from "./recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";

// Resolved at module load (top-level await), before describe/it are collected -
// `it.skipIf(...)` evaluates its argument immediately, so a value only set
// later inside beforeAll would still be the stale initial value at that point.
const dbAvailable = await isDbAvailable();

describe("row-level security (cross-tenant isolation)", () => {
  let tenantA: string;
  let tenantB: string;

  afterEach(async () => {
    if (!dbAvailable) return;
    if (tenantA) await cleanupTestTenant(tenantA);
    if (tenantB) await cleanupTestTenant(tenantB);
  });

  it.skipIf(!dbAvailable)(
    "a record created under tenant A is invisible when queried under tenant B's RLS context",
    async () => {
      tenantA = await createTestTenant();
      tenantB = await createTestTenant();

      const recordId = await withTenant(tenantA, async (db) => {
        const contactType = await getObjectTypeByName(db, tenantA, "contact");
        const record = await createRecord(db, {
          tenantId: tenantA,
          objectTypeId: contactType.id,
          properties: { first_name: "Secret" },
          actorType: "USER",
          actorId: "test",
        });
        return record.id;
      });

      // Same row id, but scoped as tenant B - RLS must hide it even though
      // nothing here adds a WHERE tenantId clause. This only works because
      // packages/db/sql/enable-rls.sql has been applied to the database -
      // if this test ever fails, check that first.
      await withTenant(tenantB, async (db) => {
        const found = await db.crmRecord.findUnique({ where: { id: recordId } });
        expect(found).toBeNull();
      });
    },
  );
});
