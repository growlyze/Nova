import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getRecordSidebarPreference, setRecordSidebarPreference } from "./recordSidebarPreferencesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("record sidebar preference", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("getRecordSidebarPreference returns null cardOrder and empty hiddenCards for a user/object type with no saved preference yet", async () => {
    tenantId = await createTestTenant();
    const pref = await withTenant(tenantId, (db) =>
      getRecordSidebarPreference(db, { tenantId, userId: "u1", objectTypeName: "contact" }),
    );
    expect(pref.cardOrder).toBeNull();
    expect(pref.hiddenCards).toEqual([]);
  });

  it("setRecordSidebarPreference round-trips cardOrder and hiddenCards, and is scoped per user", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, (db) =>
      setRecordSidebarPreference(db, {
        tenantId,
        userId: "u1",
        objectTypeName: "contact",
        cardOrder: ["deal", "company"],
        hiddenCards: ["ticket"],
      }),
    );

    const u1Pref = await withTenant(tenantId, (db) =>
      getRecordSidebarPreference(db, { tenantId, userId: "u1", objectTypeName: "contact" }),
    );
    expect(u1Pref.cardOrder).toEqual(["deal", "company"]);
    expect(u1Pref.hiddenCards).toEqual(["ticket"]);

    const u2Pref = await withTenant(tenantId, (db) =>
      getRecordSidebarPreference(db, { tenantId, userId: "u2", objectTypeName: "contact" }),
    );
    expect(u2Pref.cardOrder).toBeNull();
    expect(u2Pref.hiddenCards).toEqual([]);
  });

  it("a second setRecordSidebarPreference call updates in place (upsert) rather than creating a duplicate row", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, (db) =>
      setRecordSidebarPreference(db, {
        tenantId,
        userId: "u1",
        objectTypeName: "contact",
        cardOrder: ["deal"],
        hiddenCards: [],
      }),
    );
    await withTenant(tenantId, (db) =>
      setRecordSidebarPreference(db, {
        tenantId,
        userId: "u1",
        objectTypeName: "contact",
        cardOrder: ["company", "deal"],
        hiddenCards: ["ticket"],
      }),
    );

    const updated = await withTenant(tenantId, (db) =>
      getRecordSidebarPreference(db, { tenantId, userId: "u1", objectTypeName: "contact" }),
    );
    expect(updated.cardOrder).toEqual(["company", "deal"]);
    expect(updated.hiddenCards).toEqual(["ticket"]);
  });
});
