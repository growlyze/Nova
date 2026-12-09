import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { receiveInboundEmail, resolveTenantByInboundEmailToken } from "./conversationsService.js";

/**
 * Unauthenticated by design (under the "/inbound/" prefix - see
 * plugins/auth.ts and modules/webhooks/inboundWebhookRoutes.ts's identical
 * reasoning) - the unguessable `token` IS the identity. This app doesn't
 * run its own mail server, so there's no real SMTP/IMAP ingestion here:
 * a tenant points an inbound-email provider's webhook (e.g. SendGrid's
 * Inbound Parse, Postmark's inbound webhook, Mailgun Routes) at this exact
 * URL, configured to POST this JSON shape - same "provider account setup
 * is on the tenant, can't be exercised live without real credentials"
 * caveat as the outbound SMTP config and every other scaffolded
 * integration (Calendar, Twilio, Stripe) in this app.
 */
const InboundEmailBody = z.object({
  from: z.string().email(),
  fromName: z.string().optional(),
  subject: z.string().default("(no subject)"),
  text: z.string().default(""),
  // The provider's own Message-ID / In-Reply-To headers for this email, if
  // it forwards them - used to thread a reply back to the right
  // conversation even across a gap in the normalized-subject fallback
  // match (see conversationsService.ts's findOrCreateEmailConversation).
  messageId: z.string().optional(),
  inReplyTo: z.string().optional(),
});

export async function inboundEmailRoutes(app: FastifyInstance) {
  // Same tighter rate limit as the generic inbound webhook - a leaked URL
  // shouldn't mean unlimited conversation/message creation.
  app.post("/inbound/email/:token", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { token } = req.params as { token: string };
    const tenant = await resolveTenantByInboundEmailToken(token);
    if (!tenant) {
      return reply.code(404).send({ error: "unknown or disabled inbound email address" });
    }

    const body = InboundEmailBody.parse(req.body ?? {});
    const created = await withTenant(tenant.id, (db) => receiveInboundEmail(db, { tenantId: tenant.id, ...body }));
    return reply.code(201).send(created);
  });
}
