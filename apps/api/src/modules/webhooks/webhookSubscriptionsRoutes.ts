import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { requireCapabilityIfHuman } from "../../lib/roles.js";
import {
  createSubscription,
  deleteSubscription,
  listDeliveries,
  listSubscriptions,
  setSubscriptionActive,
} from "./webhookSubscriptionsService.js";

const EVENT_TYPES = ["record.created", "record.updated", "association.created"] as const;

const CreateSubscriptionBody = z.object({
  url: z.string().url(),
  eventTypes: z.array(z.enum(EVENT_TYPES)).min(1),
});

const UpdateSubscriptionBody = z.object({ isActive: z.boolean() });

export async function webhookSubscriptionsRoutes(app: FastifyInstance) {
  app.get("/webhook-subscriptions", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listSubscriptions(db, session.tenantId));
  });

  app.post("/webhook-subscriptions", async (req, reply) => {
    const session = requireSession(req);
    await requireCapabilityIfHuman(req, "manage_integrations");
    const body = CreateSubscriptionBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createSubscription(db, { tenantId: session.tenantId, url: body.url, eventTypes: body.eventTypes, actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/webhook-subscriptions/:subscriptionId", async (req) => {
    const session = requireSession(req);
    await requireCapabilityIfHuman(req, "manage_integrations");
    const { subscriptionId } = req.params as { subscriptionId: string };
    const body = UpdateSubscriptionBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setSubscriptionActive(db, { tenantId: session.tenantId, subscriptionId, isActive: body.isActive }),
    );
  });

  app.delete("/webhook-subscriptions/:subscriptionId", async (req, reply) => {
    const session = requireSession(req);
    await requireCapabilityIfHuman(req, "manage_integrations");
    const { subscriptionId } = req.params as { subscriptionId: string };
    await withTenant(session.tenantId, (db) => deleteSubscription(db, { tenantId: session.tenantId, subscriptionId }));
    return reply.code(204).send();
  });

  app.get("/webhook-subscriptions/:subscriptionId/deliveries", async (req) => {
    const session = requireSession(req);
    await requireCapabilityIfHuman(req, "manage_integrations");
    const { subscriptionId } = req.params as { subscriptionId: string };
    return withTenant(session.tenantId, (db) => listDeliveries(db, { tenantId: session.tenantId, subscriptionId }));
  });
}
