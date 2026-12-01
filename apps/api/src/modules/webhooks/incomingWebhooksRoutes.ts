import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { brand } from "@nova/config";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { requireCapability } from "../../lib/roles.js";
import { createIncomingWebhook, deleteIncomingWebhook, listIncomingWebhooks } from "./incomingWebhooksService.js";

const CreateBody = z.object({
  objectTypeName: z.string().min(1),
  label: z.string().min(1),
});

export async function incomingWebhooksRoutes(app: FastifyInstance) {
  app.get("/inbound-webhooks", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listIncomingWebhooks(db, session.tenantId));
  });

  app.post("/inbound-webhooks", async (req, reply) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_integrations");
    const body = CreateBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createIncomingWebhook(db, {
        tenantId: session.tenantId,
        objectTypeName: body.objectTypeName,
        label: body.label,
        actorId: session.userId,
      }),
    );
    // "/api" prefix is required - both the dev Vite proxy and prod nginx
    // forward "/api/*" to this server's root with the prefix stripped (same
    // reason the Calendar OAuth callback URL includes it - see
    // googleCalendarClient.ts's getRedirectUri). The bare "/inbound/:token"
    // path below is otherwise unreachable from outside the container/dev
    // server - it would fall through to the SPA's index.html instead.
    return reply.code(201).send({ ...created, url: `${brand.url}/api/inbound/${created.token}` });
  });

  app.delete("/inbound-webhooks/:endpointId", async (req, reply) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_integrations");
    const { endpointId } = req.params as { endpointId: string };
    await withTenant(session.tenantId, (db) => deleteIncomingWebhook(db, { tenantId: session.tenantId, endpointId }));
    return reply.code(204).send();
  });
}
