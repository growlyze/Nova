import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  addVisitorMessage,
  findOrCreateConversation,
  getCurrentChatflowOptions,
  listMessages,
  listVisitorMessages,
  selectChatflowOption,
  withPublicTenant,
} from "./conversationsService.js";
import { renderChatWidgetHtml } from "./chatWidgetRenderer.js";

const StartBody = z.object({
  visitorToken: z.string().min(1),
  name: z.string().optional(),
  email: z.string().email().optional().or(z.literal("")),
});
const SendBody = z.object({ visitorToken: z.string().min(1), body: z.string().min(1) });
const OptionBody = z.object({ visitorToken: z.string().min(1), optionId: z.string().uuid() });
const MessagesQuery = z.object({ visitorToken: z.string().min(1), after: z.string().datetime().optional() });

/**
 * Public, unauthenticated chat widget backend - same /public/ prefix and
 * tenant-by-slug pattern as published pages/lead forms/booking pages.
 * Rate-limited the same as every other unauthenticated write-capable
 * route in this app (/inbound/:token, lead form submit, booking submit).
 */
export async function publicConversationsRoutes(app: FastifyInstance) {
  app.get("/public/chat/:tenantSlug/widget", async (req, reply) => {
    const { tenantSlug } = req.params as { tenantSlug: string };
    reply.type("text/html");
    return renderChatWidgetHtml({ tenantSlug });
  });

  app.post(
    "/public/chat/:tenantSlug/start",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { tenantSlug } = req.params as { tenantSlug: string };
      const body = StartBody.parse(req.body);
      const result = await withPublicTenant(tenantSlug, async (db, tenantId) => {
        const conversation = await findOrCreateConversation(db, {
          tenantId,
          visitorToken: body.visitorToken,
          visitorName: body.name || undefined,
          visitorEmail: body.email || undefined,
        });
        const messages = await listMessages(db, { tenantId, conversationId: conversation.id });
        const options = await getCurrentChatflowOptions(db, tenantId, conversation);
        return { conversation, messages, options };
      });
      if (!result) return reply.code(404).send({ error: "not_found" });
      return reply.send(result);
    },
  );

  app.post(
    "/public/chat/:tenantSlug/:conversationId/messages",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { tenantSlug, conversationId } = req.params as { tenantSlug: string; conversationId: string };
      const body = SendBody.parse(req.body);
      const result = await withPublicTenant(tenantSlug, (db, tenantId) =>
        addVisitorMessage(db, { tenantId, conversationId, visitorToken: body.visitorToken, body: body.body }),
      );
      if (!result) return reply.code(404).send({ error: "not_found" });
      return reply.code(201).send(result);
    },
  );

  app.post(
    "/public/chat/:tenantSlug/:conversationId/options",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { tenantSlug, conversationId } = req.params as { tenantSlug: string; conversationId: string };
      const body = OptionBody.parse(req.body);
      const result = await withPublicTenant(tenantSlug, (db, tenantId) =>
        selectChatflowOption(db, { tenantId, conversationId, visitorToken: body.visitorToken, optionId: body.optionId }),
      );
      if (!result) return reply.code(404).send({ error: "not_found" });
      return reply.code(201).send(result);
    },
  );

  app.get("/public/chat/:tenantSlug/:conversationId/messages", async (req, reply) => {
    const { tenantSlug, conversationId } = req.params as { tenantSlug: string; conversationId: string };
    const { visitorToken, after } = MessagesQuery.parse(req.query);
    const result = await withPublicTenant(tenantSlug, (db, tenantId) =>
      listVisitorMessages(db, { tenantId, conversationId, visitorToken, after: after ? new Date(after) : undefined }),
    );
    if (!result) return reply.code(404).send({ error: "not_found" });
    return reply.send(result);
  });
}
