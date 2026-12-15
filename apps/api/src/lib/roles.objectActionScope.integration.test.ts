import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../test/testTenant.js";
import { hashPassword, signSession } from "./auth.js";
import { recordMatchesScope } from "./roles.js";
import { getObjectTypeByName } from "../modules/objectTypes/objectTypesService.js";
import { createRecord } from "../modules/records/recordsService.js";
import { buildServer } from "../server.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)(
  'recordMatchesScope (added 2026-12-15, see docs/ARCHITECTURE.md -> "Action-level scope for object permissions")',
  () => {
    let tenantId: string;

    afterEach(async () => {
      if (tenantId) await cleanupTestTenant(tenantId);
    });

    it("ALL matches any record, even with none given", async () => {
      tenantId = await createTestTenant();
      await withTenant(tenantId, async (db) => {
        await expect(recordMatchesScope(db, { tenantId, userId: "u1", scope: "ALL", record: null })).resolves.toBe(true);
      });
    });

    it("NONE never matches, even a record the user owns", async () => {
      tenantId = await createTestTenant();
      await withTenant(tenantId, async (db) => {
        await expect(
          recordMatchesScope(db, { tenantId, userId: "u1", scope: "NONE", record: { properties: { owner_id: "u1" }, visibleTeamId: null } }),
        ).resolves.toBe(false);
      });
    });

    it("OWN matches only the record's own owner_id", async () => {
      tenantId = await createTestTenant();
      await withTenant(tenantId, async (db) => {
        await expect(
          recordMatchesScope(db, { tenantId, userId: "u1", scope: "OWN", record: { properties: { owner_id: "u1" }, visibleTeamId: null } }),
        ).resolves.toBe(true);
        await expect(
          recordMatchesScope(db, { tenantId, userId: "u1", scope: "OWN", record: { properties: { owner_id: "someone-else" }, visibleTeamId: null } }),
        ).resolves.toBe(false);
      });
    });

    it("OWN/TEAM both fail closed with no record at all", async () => {
      tenantId = await createTestTenant();
      await withTenant(tenantId, async (db) => {
        await expect(recordMatchesScope(db, { tenantId, userId: "u1", scope: "OWN", record: null })).resolves.toBe(false);
        await expect(recordMatchesScope(db, { tenantId, userId: "u1", scope: "TEAM", record: null })).resolves.toBe(false);
      });
    });

    it("TEAM matches a record the user owns directly, or one shared with one of their teams", async () => {
      tenantId = await createTestTenant();
      const user = await withTenant(tenantId, (db) =>
        db.user.create({ data: { tenantId, email: `u-${Date.now()}@example.com`, name: "Rep", role: "member" } }),
      );
      const team = await withTenant(tenantId, (db) => db.team.create({ data: { tenantId, name: "Team A" } }));
      await withTenant(tenantId, (db) => db.teamMembership.create({ data: { tenantId, teamId: team.id, userId: user.id } }));

      await withTenant(tenantId, async (db) => {
        await expect(
          recordMatchesScope(db, { tenantId, userId: user.id, scope: "TEAM", record: { properties: { owner_id: user.id }, visibleTeamId: null } }),
        ).resolves.toBe(true);
        await expect(
          recordMatchesScope(db, {
            tenantId,
            userId: user.id,
            scope: "TEAM",
            record: { properties: { owner_id: "someone-else" }, visibleTeamId: team.id },
          }),
        ).resolves.toBe(true);
        await expect(
          recordMatchesScope(db, {
            tenantId,
            userId: user.id,
            scope: "TEAM",
            record: { properties: { owner_id: "someone-else" }, visibleTeamId: null },
          }),
        ).resolves.toBe(false);
      });
    });
  },
);

describe.skipIf(!dbAvailable)("PATCH/DELETE /records/:objectTypeName/:id enforce edit/delete scope (added 2026-12-15)", () => {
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

  async function setup() {
    tenantId = await createTestTenant();
    const passwordHash = await hashPassword("irrelevant-for-this-test");
    const member = await withTenant(tenantId, (db) =>
      db.user.create({ data: { tenantId, email: `member-${Date.now()}@example.com`, name: "Rep", role: "member", passwordHash } }),
    );
    // A second real user (not a fabricated string) to own "someone else's"
    // deal - createRecord's notifyUserPropertyAssignments looks up owner_id
    // as a real User row, so a non-existent id would break record creation
    // itself, unrelated to what this test is actually checking.
    const otherUser = await withTenant(tenantId, (db) =>
      db.user.create({ data: { tenantId, email: `other-${Date.now()}@example.com`, name: "Other Rep", role: "member" } }),
    );
    const permissionSet = await withTenant(tenantId, (db) => db.permissionSet.create({ data: { tenantId, name: "Reps", capabilities: [] } }));
    await withTenant(tenantId, (db) => db.user.update({ where: { id: member.id }, data: { permissionSetId: permissionSet.id } }));
    const dealType = await withTenant(tenantId, (db) => getObjectTypeByName(db, tenantId, "deal"));
    await withTenant(tenantId, (db) =>
      db.objectPermission.create({
        data: { tenantId, permissionSetId: permissionSet.id, objectTypeId: dealType.id, canView: true, canCreate: true, editScope: "OWN", deleteScope: "OWN" },
      }),
    );
    const ownDeal = await withTenant(tenantId, (db) =>
      createRecord(db, { tenantId, objectTypeId: dealType.id, properties: { name: "My deal", owner_id: member.id }, actorType: "USER", actorId: member.id }),
    );
    const othersDeal = await withTenant(tenantId, (db) =>
      createRecord(db, {
        tenantId,
        objectTypeId: dealType.id,
        properties: { name: "Someone else's deal", owner_id: otherUser.id },
        actorType: "USER",
        actorId: member.id,
      }),
    );
    const token = signSession({ userId: member.id, tenantId, role: "member" });
    return { token, ownDeal, othersDeal };
  }

  it("allows editing a deal the user owns", async () => {
    const { token, ownDeal } = await setup();
    const res = await app.inject({
      method: "PATCH",
      url: `/records/deal/${ownDeal.id}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { properties: { name: "Updated" } },
    });
    expect(res.statusCode).toBe(200);
  });

  it("rejects editing a deal owned by someone else", async () => {
    const { token, othersDeal } = await setup();
    const res = await app.inject({
      method: "PATCH",
      url: `/records/deal/${othersDeal.id}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { properties: { name: "Hijacked" } },
    });
    expect(res.statusCode).toBe(403);
  });

  it("rejects deleting a deal owned by someone else", async () => {
    const { token, othersDeal } = await setup();
    const res = await app.inject({
      method: "DELETE",
      url: `/records/deal/${othersDeal.id}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it("bulk update partially succeeds: the owned record updates, the other is rejected", async () => {
    const { token, ownDeal, othersDeal } = await setup();
    const res = await app.inject({
      method: "POST",
      url: "/records/deal/bulk",
      headers: { authorization: `Bearer ${token}` },
      payload: { action: "update", recordIds: [ownDeal.id, othersDeal.id], properties: { name: "Bulk-renamed" } },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { results: { recordId: string; ok: boolean }[] };
    expect(body.results.find((r) => r.recordId === ownDeal.id)?.ok).toBe(true);
    expect(body.results.find((r) => r.recordId === othersDeal.id)?.ok).toBe(false);
  });
});
