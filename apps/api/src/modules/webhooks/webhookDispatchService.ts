import type { TenantDb } from "@nova/db";

export type PublicWebhookEvent = "record.created" | "record.updated" | "association.created";

/**
 * Called from workflowEngine.ts's evaluateTriggers - the single existing
 * call site already invoked from inside the same transaction as every
 * record/association mutation - rather than adding new instrumentation in
 * recordsService/associationsService. Writes one WebhookDeliveryLog row per
 * matching active subscription; the actual HTTP delivery happens later,
 * out of band, in webhookDelivery.ts's poller.
 */
export async function dispatchWebhookEvent(
  db: TenantDb,
  params: { tenantId: string; eventType: PublicWebhookEvent; payload: Record<string, unknown> },
): Promise<void> {
  const subscriptions = await db.webhookSubscription.findMany({
    where: { tenantId: params.tenantId, isActive: true, eventTypes: { has: params.eventType } },
  });

  for (const subscription of subscriptions) {
    await db.webhookDeliveryLog.create({
      data: {
        tenantId: params.tenantId,
        subscriptionId: subscription.id,
        eventType: params.eventType,
        payload: params.payload as object,
        status: "pending",
        nextAttemptAt: new Date(),
      },
    });
  }
}
