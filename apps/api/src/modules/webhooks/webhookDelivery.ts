import { createHmac } from "node:crypto";
import { prisma, withTenant, type TenantDb } from "@nova/db";
import { recordAudit } from "../audit/auditService.js";
import { safeFetch } from "../../lib/safeFetch.js";

// Webhook consumers expect near-real-time delivery, unlike the email
// sequence processor's 1h/2h/4h backoff (docs/ARCHITECTURE.md) - so this
// retries fast and gives up sooner: immediate, +1min, +10min.
const MAX_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [60_000, 600_000];

function signPayload(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

/** `SELECT ... FOR UPDATE SKIP LOCKED` under the transaction `withTenant`
 * already opens (see sequencesService.ts's processDueEnrollmentsForTenant
 * for the full reasoning) - a second API instance's concurrent poller
 * tick skips any row this instance already claimed, instead of
 * double-delivering the same webhook event. */
async function processDueDeliveriesForTenant(db: TenantDb, tenantId: string, now: Date) {
  const claimed = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "WebhookDeliveryLog"
    WHERE "tenantId" = ${tenantId} AND status = 'pending' AND "nextAttemptAt" <= ${now}
    ORDER BY "nextAttemptAt" ASC
    FOR UPDATE SKIP LOCKED
  `;
  if (claimed.length === 0) return;

  const due = await db.webhookDeliveryLog.findMany({
    where: { id: { in: claimed.map((r) => r.id) } },
    include: { subscription: true },
  });

  for (const delivery of due) {
    if (!delivery.subscription.isActive) {
      await db.webhookDeliveryLog.update({
        where: { id: delivery.id },
        data: { status: "failed", lastError: "subscription was deactivated" },
      });
      continue;
    }

    const body = JSON.stringify({ eventType: delivery.eventType, payload: delivery.payload });
    const signature = signPayload(delivery.subscription.secret, body);

    try {
      const res = await safeFetch(delivery.subscription.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Nova-Signature": signature,
          "X-Nova-Event": delivery.eventType,
        },
        body,
      });
      if (!res.ok) {
        throw new Error(`Webhook endpoint responded ${res.status}`);
      }
      await db.webhookDeliveryLog.update({
        where: { id: delivery.id },
        data: { status: "sent", attempts: delivery.attempts + 1, lastError: null },
      });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      const attempts = delivery.attempts + 1;

      if (attempts < MAX_ATTEMPTS) {
        await db.webhookDeliveryLog.update({
          where: { id: delivery.id },
          data: {
            attempts,
            lastError: error,
            nextAttemptAt: new Date(now.getTime() + RETRY_DELAYS_MS[attempts - 1]),
          },
        });
      } else {
        await db.webhookDeliveryLog.update({
          where: { id: delivery.id },
          data: { status: "failed", attempts, lastError: error },
        });
        await recordAudit(db, {
          tenantId,
          actorType: "SYSTEM",
          actorId: "webhook-delivery-processor",
          action: "webhook_delivery.permanently_failed",
          after: { deliveryId: delivery.id, subscriptionId: delivery.subscriptionId, error },
        });
      }
    }
  }
}

/**
 * Entry point for the background processor (see apps/api/src/index.ts) -
 * same single-instance setInterval-polling shape as
 * processAllDueEmailSequences (email/sequencesService.ts): MVP-appropriate,
 * not horizontally scalable yet (docs/ROADMAP.md).
 */
export async function processPendingWebhookDeliveries(now: Date = new Date()): Promise<void> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  for (const tenant of tenants) {
    await withTenant(tenant.id, (db) => processDueDeliveriesForTenant(db, tenant.id, now));
  }
}
