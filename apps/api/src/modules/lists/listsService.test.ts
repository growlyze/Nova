import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createList, updateListColumns } from "./listsService.js";
import { getObjectListPreference, setObjectListPreference } from "./objectListPreferencesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("list and object-list-preference columns", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("createList persists an ordered columns array on a saved view", async () => {
    tenantId = await createTestTenant();
    const list = await withTenant(tenantId, (db) =>
      createList(db, {
        tenantId,
        objectTypeName: "contact",
        name: "Just name and email",
        type: "DYNAMIC",
        filterConfig: { match: "all", conditions: [{ property: "email", operator: "is_not_empty" }] },
        columns: ["email", "first_name"],
        actorId: "u1",
      }),
    );
    expect(list.columns).toEqual(["email", "first_name"]);
  });

  it("createList without columns leaves the field null (show every property, today's default)", async () => {
    tenantId = await createTestTenant();
    const list = await withTenant(tenantId, (db) =>
      createList(db, {
        tenantId,
        objectTypeName: "contact",
        name: "Everyone",
        type: "DYNAMIC",
        filterConfig: { match: "all", conditions: [{ property: "email", operator: "is_not_empty" }] },
        actorId: "u1",
      }),
    );
    expect(list.columns).toBeNull();
  });

  it("updateListColumns overwrites a saved view's columns, and null clears them back to 'show all'", async () => {
    tenantId = await createTestTenant();
    const list = await withTenant(tenantId, (db) =>
      createList(db, {
        tenantId,
        objectTypeName: "contact",
        name: "A view",
        type: "DYNAMIC",
        filterConfig: { match: "all", conditions: [{ property: "email", operator: "is_not_empty" }] },
        actorId: "u1",
      }),
    );

    const updated = await withTenant(tenantId, (db) => updateListColumns(db, { tenantId, listId: list.id, columns: ["email"] }));
    expect(updated.columns).toEqual(["email"]);

    const cleared = await withTenant(tenantId, (db) => updateListColumns(db, { tenantId, listId: list.id, columns: null }));
    expect(cleared.columns).toBeNull();
  });

  it("getObjectListPreference returns null columns for a user/object type with no saved preference yet", async () => {
    tenantId = await createTestTenant();
    const pref = await withTenant(tenantId, (db) =>
      getObjectListPreference(db, { tenantId, userId: "u1", objectTypeName: "contact" }),
    );
    expect(pref.columns).toBeNull();
  });

  it("setObjectListPreference upserts and is scoped per user", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, (db) =>
      setObjectListPreference(db, { tenantId, userId: "u1", objectTypeName: "contact", columns: ["email", "first_name"] }),
    );

    const u1Pref = await withTenant(tenantId, (db) =>
      getObjectListPreference(db, { tenantId, userId: "u1", objectTypeName: "contact" }),
    );
    expect(u1Pref.columns).toEqual(["email", "first_name"]);

    const u2Pref = await withTenant(tenantId, (db) =>
      getObjectListPreference(db, { tenantId, userId: "u2", objectTypeName: "contact" }),
    );
    expect(u2Pref.columns).toBeNull();

    await withTenant(tenantId, (db) =>
      setObjectListPreference(db, { tenantId, userId: "u1", objectTypeName: "contact", columns: ["last_name"] }),
    );
    const updated = await withTenant(tenantId, (db) =>
      getObjectListPreference(db, { tenantId, userId: "u1", objectTypeName: "contact" }),
    );
    expect(updated.columns).toEqual(["last_name"]);
  });
});
