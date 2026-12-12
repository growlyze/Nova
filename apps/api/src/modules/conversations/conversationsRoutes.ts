import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { brand } from "@nova/config";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { requireCapability } from "../../lib/roles.js";
import {
  addAgentMessage,
  ensureInboundEmailToken,
  getConversation,
  listConversations,
  listMessages,
  updateConversation,
} from "./conversationsService.js";
import { getConversationRoutingRule, upsertConversationRoutingRule } from "./conversationRoutingService.js";

const MessageBody = z.object({ body: z.string().min(1) });
const UpdateBody = z.object({
  status: z.enum(["OPEN", "CLOSED"]).optional(),
  assignedToUserId: z.string().uuid().nullable().optional(),
});
const MessagesQuery = z.object({ after: z.string().datetime().optional() });
const RoutingRuleBody = z.object({
  isActive: z.boolean(),
  teamId: z.string().uuid().nullable().optional(),
  userIds: z.array(z.string().uuid()).optional(),
  strategy: z.enum(["round_robin", "random", "load_balanced"]).optional(),
});

export async function conversationsRoutes(app: FastifyInstance) {
  // "/api" prefix for the same reason as incomingWebhooksRoutes.ts's own
  // created-webhook URL - both the dev Vite proxy and prod nginx forward
  // "/api/*" here with the prefix stripped; the bare "/inbound/email/:token"
  // path is otherwise unreachable from outside the container/dev server.
  app.get("/conversations/inbound-email-address", async (req) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_integrations");
    const token = await ensureInboundEmailToken(session.tenantId);
    return { url: `${brand.url}/api/inbound/email/${token}` };
  });

  app.get("/conversations", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listConversations(db, session.tenantId));
  });

  app.get("/conversations/:id", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    return withTenant(session.tenantId, (db) => getConversation(db, session.tenantId, id));
  });

  app.get("/conversations/:id/messages", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    const { after } = MessagesQuery.parse(req.query);
    return withTenant(session.tenantId, (db) =>
      listMessages(db, { tenantId: session.tenantId, conversationId: id, after: after ? new Date(after) : undefined }),
    );
  });

  app.post("/conversations/:id/messages", async (req, reply) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    const body = MessageBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      addAgentMessage(db, { tenantId: session.tenantId, conversationId: id, senderId: session.userId, body: body.body }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/conversations/:id", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    const body = UpdateBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      updateConversation(db, { tenantId: session.tenantId, conversationId: id, ...body, actorId: session.userId }),
    );
  });

  app.get("/conversation-routing-rule", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => getConversationRoutingRule(db, session.tenantId));
  });

  app.put("/conversation-routing-rule", async (req) => {
    const session = requireSession(req);
    const body = RoutingRuleBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      upsertConversationRoutingRule(db, { tenantId: session.tenantId, ...body, actorId: session.userId }),
    );
  });
}
