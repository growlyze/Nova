import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, updateRecord } from "../records/recordsService.js";
import { updateConversation } from "../conversations/conversationsService.js";
import { listNotifications, getUnreadNotificationCount, markNotificationRead, markAllNotificationsRead } from "./notificationsService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("notification center", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("notifies the newly-assigned user when a task's assigned_to_user_id property is set at creation", async () => {
    tenantId = await createTestTenant();
    const { assigneeId } = await withTenant(tenantId, async (db) => {
      const assignee = await db.user.create({
        data: { tenantId, email: "rep@example.com", name: "Rep", role: "member", passwordHash: "x" },
      });
      const taskType = await getObjectTypeByName(db, tenantId, "task");
      await createRecord(db, {
        tenantId,
        objectTypeId: taskType.id,
        properties: { subject: "Follow up", assigned_to_user_id: assignee.id },
        primaryLabel: "Follow up",
        actorType: "USER",
        actorId: "someone-else",
      });
      return { assigneeId: assignee.id };
    });

    const notifications = await withTenant(tenantId, (db) => listNotifications(db, { tenantId, userId: assigneeId }));
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({ type: "assigned", read: false });
    expect(notifications[0].message).toContain("Follow up");
    expect(notifications[0].linkUrl).toContain("/objects/task/");
  });

  it("notifies on re-assignment (property change), not on every unrelated update, and never notifies the actor assigning themselves", async () => {
    tenantId = await createTestTenant();
    const { recordId, repAId, repBId } = await withTenant(tenantId, async (db) => {
      const repA = await db.user.create({ data: { tenantId, email: "a@example.com", name: "A", role: "member", passwordHash: "x" } });
      const repB = await db.user.create({ data: { tenantId, email: "b@example.com", name: "B", role: "member", passwordHash: "x" } });
      const taskType = await getObjectTypeByName(db, tenantId, "task");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: taskType.id,
        properties: { subject: "Call back" },
        actorType: "USER",
        actorId: "u1",
      });
      return { recordId: record.id, repAId: repA.id, repBId: repB.id };
    });

    await withTenant(tenantId, (db) =>
      updateRecord(db, {
        tenantId,
        recordId,
        properties: { assigned_to_user_id: repAId },
        actorType: "USER",
        actorId: repAId, // repA assigning the task to themselves - must not self-notify
      }),
    );
    await withTenant(tenantId, (db) =>
      updateRecord(db, { tenantId, recordId, properties: { status: "in_progress" }, actorType: "USER", actorId: repAId }),
    );
    await withTenant(tenantId, (db) =>
      updateRecord(db, { tenantId, recordId, properties: { assigned_to_user_id: repBId }, actorType: "USER", actorId: repAId }),
    );

    const repANotifications = await withTenant(tenantId, (db) => listNotifications(db, { tenantId, userId: repAId }));
    expect(repANotifications).toHaveLength(0); // never notified themselves

    const repBNotifications = await withTenant(tenantId, (db) => listNotifications(db, { tenantId, userId: repBId }));
    expect(repBNotifications).toHaveLength(1); // only the actual re-assignment, not the unrelated status update
  });

  it("notifies the assignee when a conversation is assigned, not when re-saved with the same assignee", async () => {
    tenantId = await createTestTenant();
    const { conversationId, agentId } = await withTenant(tenantId, async (db) => {
      const agent = await db.user.create({ data: { tenantId, email: "agent@example.com", name: "Agent", role: "member", passwordHash: "x" } });
      const conversation = await db.conversation.create({
        data: { tenantId, visitorToken: "tok-1", status: "OPEN" },
      });
      return { conversationId: conversation.id, agentId: agent.id };
    });

    await withTenant(tenantId, (db) =>
      updateConversation(db, { tenantId, conversationId, assignedToUserId: agentId, actorId: "someone-else" }),
    );
    await withTenant(tenantId, (db) =>
      updateConversation(db, { tenantId, conversationId, assignedToUserId: agentId, actorId: "someone-else" }),
    );

    const notifications = await withTenant(tenantId, (db) => listNotifications(db, { tenantId, userId: agentId }));
    expect(notifications).toHaveLength(1);
    expect(notifications[0].type).toBe("conversation_assigned");
  });

  it("lists unread-only, counts unread, and marks read (one and all)", async () => {
    tenantId = await createTestTenant();
    const { userId } = await withTenant(tenantId, async (db) => {
      const user = await db.user.create({ data: { tenantId, email: "u@example.com", name: "U", role: "member", passwordHash: "x" } });
      const taskType = await getObjectTypeByName(db, tenantId, "task");
      await createRecord(db, {
        tenantId,
        objectTypeId: taskType.id,
        properties: { subject: "Task 1", assigned_to_user_id: user.id },
        actorType: "USER",
        actorId: "someone-else",
      });
      await createRecord(db, {
        tenantId,
        objectTypeId: taskType.id,
        properties: { subject: "Task 2", assigned_to_user_id: user.id },
        actorType: "USER",
        actorId: "someone-else",
      });
      return { userId: user.id };
    });

    const unreadCountBefore = await withTenant(tenantId, (db) => getUnreadNotificationCount(db, { tenantId, userId }));
    expect(unreadCountBefore).toBe(2);

    const all = await withTenant(tenantId, (db) => listNotifications(db, { tenantId, userId }));
    await withTenant(tenantId, (db) => markNotificationRead(db, { tenantId, userId, notificationId: all[0].id }));

    const unreadOnly = await withTenant(tenantId, (db) => listNotifications(db, { tenantId, userId, unreadOnly: true }));
    expect(unreadOnly).toHaveLength(1);

    await withTenant(tenantId, (db) => markAllNotificationsRead(db, { tenantId, userId }));
    const unreadCountAfter = await withTenant(tenantId, (db) => getUnreadNotificationCount(db, { tenantId, userId }));
    expect(unreadCountAfter).toBe(0);
  });
});
