import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { receiveEmailBounceEvent, resolveTenantByEmailBounceWebhookToken } from "./suppressionService.js";

/**
 * Unauthenticated by design (under the "/inbound/" prefix - see
 * plugins/auth.ts and modules/webhooks/inboundWebhookRoutes.ts's identical
 * reasoning) - the unguessable `token` IS the tenant's identity, same
 * pattern as modules/conversations/inboundEmailRoutes.ts. A tenant points
 * their ESP's bounce/complaint webhook (SES/SNS, SendGrid Event Webhook,
 * Mailgun, Postmark, etc.) at this exact URL, configured to POST this JSON
 * shape - same "provider account setup is on the tenant, can't be
 * exercised live without real credentials" caveat as every other
 * scaffolded integration in this app.
 */
const BounceEventBody = z.object({
  email: z.string().email(),
  event: z.enum(["bounce", "complaint"]),
});

export async function inboundEmailBounceRoutes(app: FastifyInstance) {
  // Same tighter rate limit as the other generic inbound webhooks - a
  // leaked URL shouldn't mean unlimited suppression writes.
  app.post("/inbound/email-bounce/:token", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { token } = req.params as { token: string };
    const tenant = await resolveTenantByEmailBounceWebhookToken(token);
    if (!tenant) {
      return reply.code(404).send({ error: "unknown or disabled bounce webhook" });
    }

    const body = BounceEventBody.parse(req.body ?? {});
    const created = await withTenant(tenant.id, (db) => receiveEmailBounceEvent(db, { tenantId: tenant.id, ...body }));
    return reply.code(201).send(created);
  });
}
