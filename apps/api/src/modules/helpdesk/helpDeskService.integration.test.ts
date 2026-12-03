import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import {
  assignTicket,
  createAssignmentRule,
  ensureDefaultTicketPipeline,
  listMyOpenTickets,
  reassignTicket,
  setTicketStatus,
} from "./helpDeskService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("helpDeskService", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("assignTicket picks the first active rule in order order and the least-loaded candidate in its pool", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const ticketType = await getObjectTypeByName(db, tenantId, "ticket");

      // A lower-priority rule that would also match, to prove first-match-
      // wins picks the rule with the lower `order`, not just any match.
      await createAssignmentRule(db, {
        tenantId,
        name: "catch-all",
        order: 10,
        conditionProperty: "priority",
        conditionOperator: "equals",
        conditionValue: "high",
        assigneeUserIds: ["user-zzz"],
      });
      await createAssignmentRule(db, {
        tenantId,
        name: "high priority",
        order: 0,
        conditionProperty: "priority",
        conditionOperator: "equals",
        conditionValue: "high",
        assigneeUserIds: ["user-a", "user-b"],
      });

      // user-a already has 2 open tickets, user-b has 0 - user-b should win.
      for (let i = 0; i < 2; i++) {
        await createRecord(db, {
          tenantId,
          objectTypeId: ticketType.id,
          properties: { subject: `existing ${i}`, owner_id: "user-a", status: "open" },
          actorType: "SYSTEM",
          actorId: "test",
        });
      }

      const ticket = await createRecord(db, {
        tenantId,
        objectTypeId: ticketType.id,
        properties: { subject: "Needs routing", priority: "high" },
        actorType: "SYSTEM",
        actorId: "test",
      });

      const assigned = await assignTicket(db, { tenantId, ticketId: ticket.id });
      expect((assigned.properties as Record<string, unknown>).owner_id).toBe("user-b");
    });
  });

  it("leaves a ticket unassigned (does not throw) when no active rule matches", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const ticketType = await getObjectTypeByName(db, tenantId, "ticket");
      await createAssignmentRule(db, {
        tenantId,
        name: "high priority only",
        order: 0,
        conditionProperty: "priority",
        conditionOperator: "equals",
        conditionValue: "high",
        assigneeUserIds: ["user-a"],
      });

      const ticket = await createRecord(db, {
        tenantId,
        objectTypeId: ticketType.id,
        properties: { subject: "Low priority", priority: "low" },
        actorType: "SYSTEM",
        actorId: "test",
      });

      const result = await assignTicket(db, { tenantId, ticketId: ticket.id });
      expect((result.properties as Record<string, unknown>).owner_id).toBeUndefined();
    });
  });

  it("an inactive rule is never matched", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const ticketType = await getObjectTypeByName(db, tenantId, "ticket");
      const rule = await createAssignmentRule(db, {
        tenantId,
        name: "disabled rule",
        order: 0,
        conditionProperty: "priority",
        conditionOperator: "equals",
        conditionValue: "high",
        assigneeUserIds: ["user-a"],
      });
      await db.ticketAssignmentRule.update({ where: { id: rule.id }, data: { isActive: false } });

      const ticket = await createRecord(db, {
        tenantId,
        objectTypeId: ticketType.id,
        properties: { subject: "High priority", priority: "high" },
        actorType: "SYSTEM",
        actorId: "test",
      });

      const result = await assignTicket(db, { tenantId, ticketId: ticket.id });
      expect((result.properties as Record<string, unknown>).owner_id).toBeUndefined();
    });
  });

  it("listMyOpenTickets excludes closed tickets and tickets owned by someone else", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const ticketType = await getObjectTypeByName(db, tenantId, "ticket");

      const open = await createRecord(db, {
        tenantId,
        objectTypeId: ticketType.id,
        properties: { subject: "Open one", owner_id: "user-a", status: "open" },
        actorType: "SYSTEM",
        actorId: "test",
      });
      // No stored `status` at all - must still count as "open" (no ENUM
      // default concept in this model, see seedDefaults.ts).
      const statusless = await createRecord(db, {
        tenantId,
        objectTypeId: ticketType.id,
        properties: { subject: "No status set", owner_id: "user-a" },
        actorType: "SYSTEM",
        actorId: "test",
      });
      await createRecord(db, {
        tenantId,
        objectTypeId: ticketType.id,
        properties: { subject: "Closed one", owner_id: "user-a", status: "closed" },
        actorType: "SYSTEM",
        actorId: "test",
      });
      await createRecord(db, {
        tenantId,
        objectTypeId: ticketType.id,
        properties: { subject: "Someone else's", owner_id: "user-b", status: "open" },
        actorType: "SYSTEM",
        actorId: "test",
      });

      const mine = await listMyOpenTickets(db, { tenantId, userId: "user-a" });
      const ids = mine.map((t) => t.id).sort();
      expect(ids).toEqual([open.id, statusless.id].sort());
    });
  });

  it("setTicketStatus and reassignTicket only touch their own field, leaving other properties intact", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const ticketType = await getObjectTypeByName(db, tenantId, "ticket");
      const ticket = await createRecord(db, {
        tenantId,
        objectTypeId: ticketType.id,
        properties: { subject: "Keep me", priority: "high" },
        actorType: "SYSTEM",
        actorId: "test",
      });

      const afterStatus = await setTicketStatus(db, { tenantId, ticketId: ticket.id, status: "pending", actorId: "user-a" });
      const afterStatusProps = afterStatus.properties as Record<string, unknown>;
      expect(afterStatusProps.status).toBe("pending");
      expect(afterStatusProps.subject).toBe("Keep me");
      expect(afterStatusProps.priority).toBe("high");

      const afterOwner = await reassignTicket(db, { tenantId, ticketId: ticket.id, ownerId: "user-c", actorId: "user-a" });
      const afterOwnerProps = afterOwner.properties as Record<string, unknown>;
      expect(afterOwnerProps.owner_id).toBe("user-c");
      expect(afterOwnerProps.status).toBe("pending");
      expect(afterOwnerProps.subject).toBe("Keep me");
    });
  });

  it("ensureDefaultTicketPipeline is idempotent - running it twice never creates a second Support pipeline", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const first = await ensureDefaultTicketPipeline(db, tenantId);
      const second = await ensureDefaultTicketPipeline(db, tenantId);
      expect(second.id).toBe(first.id);

      const pipelines = await db.pipeline.findMany({ where: { tenantId, objectType: "ticket" } });
      expect(pipelines).toHaveLength(1);
      expect(first.stages.map((s) => s.name)).toEqual(["New", "Open", "Waiting on customer", "Closed"]);
    });
  });
});
