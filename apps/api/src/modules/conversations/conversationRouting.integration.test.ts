import { afterEach, describe, expect, it } from "vitest";
import { withTenant, type TenantDb } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { findOrCreateConversation } from "./conversationsService.js";
import { upsertConversationRoutingRule } from "./conversationRoutingService.js";

const dbAvailable = await isDbAvailable();

/** Same minimal rep-creation helper as workflowRotateOwner.integration.test.ts
 * (this reuses the exact same distribution strategies). */
async function makeReps(db: TenantDb, tenantId: string) {
  const repA = await db.user.create({ data: { tenantId, email: "a@example.com", name: "Rep A", role: "member", passwordHash: "x" } });
  const repB = await db.user.create({ data: { tenantId, email: "b@example.com", name: "Rep B", role: "member", passwordHash: "x" } });
  return { repA, repB };
}

describe.skipIf(!dbAvailable)("conversation routing/assignment rules", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("leaves a brand-new conversation unassigned when no rule is configured", async () => {
    tenantId = await createTestTenant();
    const conversation = await withTenant(tenantId, (db) =>
      findOrCreateConversation(db, { tenantId, visitorToken: "visitor-1" }),
    );
    expect(conversation.assignedToUserId).toBeNull();
  });

  it("round robins assignment across a fixed userIds pool, one further each new conversation", async () => {
    tenantId = await createTestTenant();
    const { repA, repB } = await withTenant(tenantId, async (db) => {
      const reps = await makeReps(db, tenantId);
      await upsertConversationRoutingRule(db, {
        tenantId,
        isActive: true,
        userIds: [reps.repA.id, reps.repB.id],
        strategy: "round_robin",
        actorId: "u1",
      });
      return reps;
    });

    const first = await withTenant(tenantId, (db) => findOrCreateConversation(db, { tenantId, visitorToken: "visitor-1" }));
    const second = await withTenant(tenantId, (db) => findOrCreateConversation(db, { tenantId, visitorToken: "visitor-2" }));
    const third = await withTenant(tenantId, (db) => findOrCreateConversation(db, { tenantId, visitorToken: "visitor-3" }));

    expect(first.assignedToUserId).toBe(repA.id);
    expect(second.assignedToUserId).toBe(repB.id);
    expect(third.assignedToUserId).toBe(repA.id);
  });

  it("load_balanced assigns to whichever candidate currently has fewer conversations", async () => {
    tenantId = await createTestTenant();
    const { repA, repB } = await withTenant(tenantId, async (db) => {
      const reps = await makeReps(db, tenantId);
      // Pre-load repA with 2 conversations, repB with 0 - the next
      // auto-assignment must go to repB, the lighter-loaded candidate.
      await db.conversation.create({ data: { tenantId, visitorToken: "pre-1", assignedToUserId: reps.repA.id } });
      await db.conversation.create({ data: { tenantId, visitorToken: "pre-2", assignedToUserId: reps.repA.id } });
      await upsertConversationRoutingRule(db, {
        tenantId,
        isActive: true,
        userIds: [reps.repA.id, reps.repB.id],
        strategy: "load_balanced",
        actorId: "u1",
      });
      return reps;
    });

    const conversation = await withTenant(tenantId, (db) => findOrCreateConversation(db, { tenantId, visitorToken: "visitor-new" }));
    expect(conversation.assignedToUserId).toBe(repB.id);
    expect(conversation.assignedToUserId).not.toBe(repA.id);
  });

  it("does not re-assign a conversation that's being resumed (only applies on creation)", async () => {
    tenantId = await createTestTenant();
    const { repA } = await withTenant(tenantId, async (db) => {
      const reps = await makeReps(db, tenantId);
      await upsertConversationRoutingRule(db, {
        tenantId,
        isActive: true,
        userIds: [reps.repA.id],
        strategy: "round_robin",
        actorId: "u1",
      });
      return reps;
    });

    const created = await withTenant(tenantId, (db) => findOrCreateConversation(db, { tenantId, visitorToken: "visitor-1" }));
    expect(created.assignedToUserId).toBe(repA.id);

    // Manually unassign, then "resume" the same visitorToken - must stay
    // unassigned (findOrCreateConversation's early-return path for an
    // existing conversation, never re-routed).
    await withTenant(tenantId, (db) => db.conversation.update({ where: { id: created.id }, data: { assignedToUserId: null } }));
    const resumed = await withTenant(tenantId, (db) => findOrCreateConversation(db, { tenantId, visitorToken: "visitor-1" }));
    expect(resumed.assignedToUserId).toBeNull();
  });

  it("rejects turning on an active rule with no team and no userIds", async () => {
    tenantId = await createTestTenant();
    await expect(
      withTenant(tenantId, (db) => upsertConversationRoutingRule(db, { tenantId, isActive: true, actorId: "u1" })),
    ).rejects.toThrow(/requires either/);
  });
});
