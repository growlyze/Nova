import { randomBytes } from "node:crypto";
import type { TenantDb } from "@nova/db";
import { prisma, withTenant } from "@nova/db";
import { verifyUnsubscribeToken } from "../../lib/unsubscribeToken.js";

function normalize(email: string): string {
  return email.trim().toLowerCase();
}

export async function isSuppressed(db: TenantDb, tenantId: string, email: string): Promise<boolean> {
  const row = await db.emailSuppression.findUnique({
    where: { tenantId_email: { tenantId, email: normalize(email) } },
  });
  return !!row;
}

/** Idempotent - clicking an already-used unsubscribe link again just finds
 * the existing row, same as every other "already in this state" case in
 * this app (e.g. accepting an already-accepted invite is the one
 * exception that errors; unsubscribing twice is harmless and shouldn't). */
export async function suppressEmail(db: TenantDb, params: { tenantId: string; email: string; reason?: string }) {
  return db.emailSuppression.upsert({
    where: { tenantId_email: { tenantId: params.tenantId, email: normalize(params.email) } },
    create: { tenantId: params.tenantId, email: normalize(params.email), reason: params.reason ?? "unsubscribed" },
    update: {},
  });
}

export async function listSuppressions(db: TenantDb, tenantId: string) {
  return db.emailSuppression.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } });
}

export async function removeSuppression(db: TenantDb, tenantId: string, suppressionId: string) {
  await db.emailSuppression.deleteMany({ where: { id: suppressionId, tenantId } });
}

/** For the public, unauthenticated unsubscribe link - verifies the signed
 * token (so this can't be used to suppress an arbitrary address someone
 * didn't actually receive mail at) and records the suppression. Returns
 * the email for the confirmation page's display. */
export async function unsubscribeByToken(token: string): Promise<{ email: string }> {
  const { tenantId, email } = verifyUnsubscribeToken(token);
  await withTenant(tenantId, (db) => suppressEmail(db, { tenantId, email }));
  return { email };
}

/** Same "unguessable token IS the identity" pattern as
 * resolveTenantByInboundEmailToken (conversationsService.ts) - looked up
 * directly via the plain prisma client since Tenant has no RLS. */
export async function resolveTenantByEmailBounceWebhookToken(token: string) {
  return prisma.tenant.findUnique({ where: { emailBounceWebhookToken: token } });
}

/** Lazily creates the tenant's bounce-webhook token the first time they
 * open the "Bounce & complaint webhook" panel (Settings.tsx), same
 * lazy-creation shape as ensureInboundEmailToken. */
export async function ensureEmailBounceWebhookToken(tenantId: string): Promise<string> {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  if (tenant.emailBounceWebhookToken) return tenant.emailBounceWebhookToken;
  const token = randomBytes(24).toString("base64url");
  await prisma.tenant.update({ where: { id: tenantId }, data: { emailBounceWebhookToken: token } });
  return token;
}

const BOUNCE_EVENT_REASONS: Record<string, string> = { bounce: "bounced", complaint: "complained" };

/** The generic bounce/complaint webhook payload handler - maps the ESP's
 * event type to a suppression reason and suppresses the address, same
 * underlying suppressEmail() every other suppression path uses, so bounces
 * are skipped on future sends exactly like an unsubscribe-link click. */
export async function receiveEmailBounceEvent(
  db: TenantDb,
  params: { tenantId: string; email: string; event: "bounce" | "complaint" },
) {
  return suppressEmail(db, { tenantId: params.tenantId, email: params.email, reason: BOUNCE_EVENT_REASONS[params.event] });
}
