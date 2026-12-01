import { randomBytes } from "node:crypto";
import type { TenantDb } from "@nova/db";
import { recordAudit } from "../audit/auditService.js";
import { assertPublicHttpUrl } from "../../lib/urlSafety.js";
import type { PublicWebhookEvent } from "./webhookDispatchService.js";

export async function createSubscription(
  db: TenantDb,
  params: { tenantId: string; url: string; eventTypes: PublicWebhookEvent[]; actorId: string },
) {
  // SSRF guard - this server will later fetch() this URL on its own
  // (webhookDelivery.ts); see docs/ARCHITECTURE.md -> "Security model".
  assertPublicHttpUrl(params.url);

  const secret = randomBytes(24).toString("base64url");
  const row = await db.webhookSubscription.create({
    data: { tenantId: params.tenantId, url: params.url, eventTypes: params.eventTypes, secret },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "webhook_subscription.create",
    after: { subscriptionId: row.id, url: params.url, eventTypes: params.eventTypes },
  });

  return row;
}

/** `secret` is deliberately excluded - it's shown once, at creation, same as
 * an API token's plaintext, so the tenant can copy it into their receiving
 * server's signature-verification code without it being retrievable again
 * through a later list call. */
export async function listSubscriptions(db: TenantDb, tenantId: string) {
  return db.webhookSubscription.findMany({
    where: { tenantId },
    select: { id: true, url: true, eventTypes: true, isActive: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
}

export async function setSubscriptionActive(
  db: TenantDb,
  params: { tenantId: string; subscriptionId: string; isActive: boolean },
) {
  await db.webhookSubscription.findFirstOrThrow({ where: { id: params.subscriptionId, tenantId: params.tenantId } });
  return db.webhookSubscription.update({ where: { id: params.subscriptionId }, data: { isActive: params.isActive } });
}

export async function deleteSubscription(db: TenantDb, params: { tenantId: string; subscriptionId: string }) {
  await db.webhookSubscription.findFirstOrThrow({ where: { id: params.subscriptionId, tenantId: params.tenantId } });
  await db.webhookSubscription.delete({ where: { id: params.subscriptionId } });
}

export async function listDeliveries(db: TenantDb, params: { tenantId: string; subscriptionId: string }) {
  await db.webhookSubscription.findFirstOrThrow({ where: { id: params.subscriptionId, tenantId: params.tenantId } });
  return db.webhookDeliveryLog.findMany({
    where: { tenantId: params.tenantId, subscriptionId: params.subscriptionId },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
}
