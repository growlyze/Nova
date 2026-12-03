import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import {
  disconnectSlack,
  getSlackIntegrationStatus,
  sendSlackTestMessage,
  setSlackWebhookUrl,
} from "./slackIntegrationService.js";

const SetWebhookBody = z.object({ webhookUrl: z.string().url() });

export async function slackRoutes(app: FastifyInstance) {
  app.get("/integrations/slack", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => getSlackIntegrationStatus(db, session.tenantId));
  });

  app.put("/integrations/slack", async (req) => {
    const session = requireSession(req);
    const { webhookUrl } = SetWebhookBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setSlackWebhookUrl(db, { tenantId: session.tenantId, webhookUrl, actorId: session.userId }),
    );
  });

  app.delete("/integrations/slack", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => disconnectSlack(db, { tenantId: session.tenantId, actorId: session.userId }));
  });

  app.post("/integrations/slack/test", async (req, reply) => {
    const session = requireSession(req);
    await withTenant(session.tenantId, (db) => sendSlackTestMessage(db, session.tenantId));
    return reply.code(204).send();
  });
}
