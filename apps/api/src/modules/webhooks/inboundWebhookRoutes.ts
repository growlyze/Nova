import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { createRecord } from "../records/recordsService.js";
import { findActiveIncomingWebhookByToken } from "./incomingWebhooksService.js";

const InboundBody = z.record(z.string(), z.unknown());

/**
 * Unauthenticated by design (added to plugins/auth.ts's "/inbound/" prefix,
 * same invariant as the "/public/" prefix: must never do anything beyond
 * its one narrow, pre-scoped job) - the unguessable `token` IS the identity
 * and authorization, for senders that can only POST to a plain URL with no
 * custom headers. Writes through the exact same createRecord() every other
 * path uses - no parallel write logic, same validation/audit/trigger
 * behavior as a human or AI-created record.
 */
export async function inboundWebhookRoutes(app: FastifyInstance) {
  // The one unauthenticated, write-capable route in the app - a leaked URL
  // shouldn't mean unlimited record creation, so this gets a tighter limit
  // than the global default.
  app.post("/inbound/:token", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { token } = req.params as { token: string };
    const endpoint = await findActiveIncomingWebhookByToken(token);
    if (!endpoint) {
      return reply.code(404).send({ error: "unknown or disabled incoming webhook" });
    }

    const properties = InboundBody.parse(req.body ?? {});
    const created = await withTenant(endpoint.tenantId, (db) =>
      createRecord(db, {
        tenantId: endpoint.tenantId,
        objectTypeId: endpoint.objectTypeId,
        properties,
        actorType: "SYSTEM",
        actorId: `incoming_webhook:${endpoint.id}`,
      }),
    );
    return reply.code(201).send(created);
  });
}
