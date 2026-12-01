import type { TenantDb } from "@nova/db";
import { withTenant } from "@nova/db";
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
export async function suppressEmail(db: TenantDb, params: { tenantId: string; email: string; reason?: string }): Promise<void> {
  await db.emailSuppression.upsert({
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
