import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { hashPassword, signSession } from "../../lib/auth.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "./recordsService.js";
import { createList, getListRecords } from "../lists/listsService.js";
import { buildServer } from "../../server.js";

const dbAvailable = await isDbAvailable();

/** Same "sign a session directly, skip the HTTP login round-trip" shortcut
 * as other route-level integration tests that need an authenticated
 * app.inject - an "owner" role bypasses every object-action/field-edit
 * permission check (see lib/roles.ts), which is fine here since this suite
 * is testing the bulk-action loop itself, not the permission layer. */
async function signOwnerToken(tenantId: string) {
  const passwordHash = await hashPassword("irrelevant-for-this-test");
  const user = await withTenant(tenantId, (db) =>
    db.user.create({ data: { tenantId, email: `owner-${Date.now()}@example.com`, name: "Owner", role: "owner", passwordHash } }),
  );
  return signSession({ userId: user.id, tenantId, role: "owner" });
}

describe.skipIf(!dbAvailable)("POST /records/:objectTypeName/bulk", () => {
  let tenantId: string;
  let app: Awaited<ReturnType<typeof buildServer>>;

  beforeAll(async () => {
    app = await buildServer();
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeContacts(count: number) {
    return withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const records = [];
      for (let i = 0; i < count; i++) {
        records.push(
          await createRecord(db, {
            tenantId,
            objectTypeId: contactType.id,
            properties: { first_name: `Contact ${i}` },
            actorType: "USER",
            actorId: "seed",
          }),
        );
      }
      return records;
    });
  }

  it("bulk-updates a property across every selected record", async () => {
    tenantId = await createTestTenant();
    const token = await signOwnerToken(tenantId);
    const contacts = await makeContacts(2);

    const res = await app.inject({
      method: "POST",
      url: "/records/contact/bulk",
      headers: { authorization: `Bearer ${token}` },
      payload: { action: "update", recordIds: contacts.map((c) => c.id), properties: { lifecycle_stage: "customer" } },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as { results: { recordId: string; ok: boolean }[] };
    expect(body.results.every((r) => r.ok)).toBe(true);

    const updated = await withTenant(tenantId, (db) => db.crmRecord.findMany({ where: { id: { in: contacts.map((c) => c.id) } } }));
    for (const r of updated) {
      expect((r.properties as Record<string, unknown>).lifecycle_stage).toBe("customer");
    }
  });

  it("bulk-deletes every selected record (moves it to the recycle bin - see recordsService.ts's deleteRecord)", async () => {
    tenantId = await createTestTenant();
    const token = await signOwnerToken(tenantId);
    const contacts = await makeContacts(2);

    const res = await app.inject({
      method: "POST",
      url: "/records/contact/bulk",
      headers: { authorization: `Bearer ${token}` },
      payload: { action: "delete", recordIds: contacts.map((c) => c.id) },
    });

    expect(res.statusCode).toBe(200);
    const remaining = await withTenant(tenantId, (db) =>
      db.crmRecord.findMany({ where: { id: { in: contacts.map((c) => c.id) }, deletedAt: null } }),
    );
    expect(remaining).toHaveLength(0);
    const trashed = await withTenant(tenantId, (db) => db.crmRecord.findMany({ where: { id: { in: contacts.map((c) => c.id) } } }));
    expect(trashed.every((r) => r.deletedAt !== null)).toBe(true);
  });

  it("bulk-adds every selected record to a static list", async () => {
    tenantId = await createTestTenant();
    const token = await signOwnerToken(tenantId);
    const contacts = await makeContacts(2);
    const list = await withTenant(tenantId, (db) =>
      createList(db, { tenantId, objectTypeName: "contact", name: "Bulk test list", type: "STATIC", actorId: "seed" }),
    );

    const res = await app.inject({
      method: "POST",
      url: "/records/contact/bulk",
      headers: { authorization: `Bearer ${token}` },
      payload: { action: "add_to_list", recordIds: contacts.map((c) => c.id), listId: list.id },
    });

    expect(res.statusCode).toBe(200);
    const members = await withTenant(tenantId, (db) =>
      getListRecords(db, { tenantId, listId: list.id, viewer: { isAdminOrOwner: true, teamIds: [] } }),
    );
    expect(members.map((m) => m.id).sort()).toEqual(contacts.map((c) => c.id).sort());
  });

  it("treats the batch as partial-success, not all-or-nothing - one bad id doesn't block the rest", async () => {
    tenantId = await createTestTenant();
    const token = await signOwnerToken(tenantId);
    const contacts = await makeContacts(1);
    const bogusId = "00000000-0000-0000-0000-000000000000";

    const res = await app.inject({
      method: "POST",
      url: "/records/contact/bulk",
      headers: { authorization: `Bearer ${token}` },
      payload: { action: "update", recordIds: [contacts[0].id, bogusId], properties: { lifecycle_stage: "customer" } },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as { results: { recordId: string; ok: boolean; error?: string }[] };
    const good = body.results.find((r) => r.recordId === contacts[0].id);
    const bad = body.results.find((r) => r.recordId === bogusId);
    expect(good?.ok).toBe(true);
    expect(bad?.ok).toBe(false);
  });
});
