import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, updateRecord } from "./recordsService.js";
import { getPropertyHistory } from "./propertyHistoryService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("propertyHistoryService", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("returns no changes for a property that was never set", async () => {
    tenantId = await createTestTenant();
    const recordId = await withTenant(tenantId, async (db) => {
      const objectType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: objectType.id,
        properties: { first_name: "Jane" },
        actorType: "USER",
        actorId: "u1",
      });
      return record.id;
    });

    const changes = await withTenant(tenantId, (db) =>
      getPropertyHistory(db, { tenantId, recordId, propertyName: "phone" }),
    );
    expect(changes).toEqual([]);
  });

  it("records the initial value set at creation, most recent first", async () => {
    tenantId = await createTestTenant();
    const recordId = await withTenant(tenantId, async (db) => {
      const objectType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: objectType.id,
        properties: { first_name: "Jane", email: "jane@example.com" },
        actorType: "USER",
        actorId: "u1",
      });
      return record.id;
    });

    await withTenant(tenantId, (db) =>
      db.user.create({ data: { id: "u1", tenantId, email: "u1@example.com", name: "Jane Rep", role: "member", passwordHash: "x" } }),
    );

    const changes = await withTenant(tenantId, (db) =>
      getPropertyHistory(db, { tenantId, recordId, propertyName: "email" }),
    );
    expect(changes).toHaveLength(1);
    expect(changes[0].value).toBe("jane@example.com");
    expect(changes[0].actorLabel).toBe("Jane Rep");
  });

  it("records one entry per actual change across multiple updates, most recent first", async () => {
    tenantId = await createTestTenant();
    const recordId = await withTenant(tenantId, async (db) => {
      const objectType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: objectType.id,
        properties: { phone: "111" },
        actorType: "USER",
        actorId: "u1",
      });
      return record.id;
    });

    await withTenant(tenantId, (db) =>
      updateRecord(db, { tenantId, recordId, properties: { phone: "222" }, actorType: "USER", actorId: "u1" }),
    );
    await withTenant(tenantId, (db) =>
      updateRecord(db, { tenantId, recordId, properties: { phone: "333" }, actorType: "AI", actorId: "ai:run-1" }),
    );
    // Updating an unrelated property should NOT produce another "phone" entry.
    await withTenant(tenantId, (db) =>
      updateRecord(db, { tenantId, recordId, properties: { first_name: "Jane" }, actorType: "USER", actorId: "u1" }),
    );

    const changes = await withTenant(tenantId, (db) =>
      getPropertyHistory(db, { tenantId, recordId, propertyName: "phone" }),
    );
    expect(changes.map((c) => c.value)).toEqual(["333", "222", "111"]);
    expect(changes[0].actorLabel).toBe("AI Assistant");
  });

  it("records a property being cleared back to null", async () => {
    tenantId = await createTestTenant();
    const recordId = await withTenant(tenantId, async (db) => {
      const objectType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: objectType.id,
        properties: { phone: "111" },
        actorType: "USER",
        actorId: "u1",
      });
      return record.id;
    });

    await withTenant(tenantId, (db) =>
      updateRecord(db, { tenantId, recordId, properties: { phone: null }, actorType: "SYSTEM", actorId: "system" }),
    );

    const changes = await withTenant(tenantId, (db) =>
      getPropertyHistory(db, { tenantId, recordId, propertyName: "phone" }),
    );
    expect(changes).toHaveLength(2);
    expect(changes[0]).toMatchObject({ value: null, actorLabel: "System" });
    // No "u1" user row exists in this test's tenant - falls back the same
    // way a deleted user would.
    expect(changes[1]).toMatchObject({ value: "111", actorLabel: "Unknown user" });
  });

  it("falls back to 'Unknown user' when the acting user no longer exists", async () => {
    tenantId = await createTestTenant();
    const recordId = await withTenant(tenantId, async (db) => {
      const objectType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: objectType.id,
        properties: { phone: "111" },
        actorType: "USER",
        actorId: "deleted-user-id",
      });
      return record.id;
    });

    const changes = await withTenant(tenantId, (db) =>
      getPropertyHistory(db, { tenantId, recordId, propertyName: "phone" }),
    );
    expect(changes[0].actorLabel).toBe("Unknown user");
  });
});
