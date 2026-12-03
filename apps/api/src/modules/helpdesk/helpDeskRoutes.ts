import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { CONDITION_OPERATORS } from "../../lib/conditionMatching.js";
import {
  listAssignmentRules,
  createAssignmentRule,
  updateAssignmentRule,
  setAssignmentRuleActive,
  deleteAssignmentRule,
  createStaffTicket,
  addStaffTicketReply,
  getStaffTicketDetail,
  listMyOpenTickets,
  setTicketStatus,
  reassignTicket,
} from "./helpDeskService.js";

const AssignmentRuleBody = z.object({
  name: z.string().min(1),
  order: z.number().int().min(0),
  conditionProperty: z.string().min(1),
  conditionOperator: z.enum(CONDITION_OPERATORS),
  conditionValue: z.string().optional(),
  assigneeUserIds: z.array(z.string().min(1)).min(1),
});

const UpdateAssignmentRuleBody = AssignmentRuleBody.partial();

const CreateTicketBody = z.object({
  subject: z.string().min(1),
  description: z.string().optional(),
  priority: z.string().optional(),
});

const ReplyBody = z.object({ body: z.string().min(1) });
const StatusBody = z.object({ status: z.enum(["open", "pending", "closed"]) });
const OwnerBody = z.object({ ownerId: z.string().min(1) });

export async function helpDeskRoutes(app: FastifyInstance) {
  app.get("/ticket-assignment-rules", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listAssignmentRules(db, session.tenantId));
  });

  app.post("/ticket-assignment-rules", async (req, reply) => {
    const session = requireSession(req);
    const body = AssignmentRuleBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createAssignmentRule(db, { tenantId: session.tenantId, ...body }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/ticket-assignment-rules/:ruleId", async (req) => {
    const session = requireSession(req);
    const { ruleId } = req.params as { ruleId: string };
    const body = UpdateAssignmentRuleBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      updateAssignmentRule(db, { tenantId: session.tenantId, ruleId, ...body }),
    );
  });

  app.patch("/ticket-assignment-rules/:ruleId/active", async (req) => {
    const session = requireSession(req);
    const { ruleId } = req.params as { ruleId: string };
    const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body);
    return withTenant(session.tenantId, (db) => setAssignmentRuleActive(db, session.tenantId, ruleId, isActive));
  });

  app.delete("/ticket-assignment-rules/:ruleId", async (req, reply) => {
    const session = requireSession(req);
    const { ruleId } = req.params as { ruleId: string };
    await withTenant(session.tenantId, (db) => deleteAssignmentRule(db, session.tenantId, ruleId));
    return reply.code(204).send();
  });

  app.get("/help-desk/my-tickets", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listMyOpenTickets(db, { tenantId: session.tenantId, userId: session.userId }));
  });

  app.get("/help-desk/tickets/:id", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    return withTenant(session.tenantId, (db) => getStaffTicketDetail(db, { tenantId: session.tenantId, ticketId: id }));
  });

  app.post("/help-desk/tickets", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateTicketBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createStaffTicket(db, { tenantId: session.tenantId, properties: body, actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.post("/help-desk/tickets/:id/reply", async (req, reply) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    const { body } = ReplyBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      addStaffTicketReply(db, { tenantId: session.tenantId, ticketId: id, body, actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/help-desk/tickets/:id/status", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    const { status } = StatusBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setTicketStatus(db, { tenantId: session.tenantId, ticketId: id, status, actorId: session.userId }),
    );
  });

  app.patch("/help-desk/tickets/:id/owner", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    const { ownerId } = OwnerBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      reassignTicket(db, { tenantId: session.tenantId, ticketId: id, ownerId, actorId: session.userId }),
    );
  });
}
