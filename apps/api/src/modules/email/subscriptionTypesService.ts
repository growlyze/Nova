import type { TenantDb } from "@nova/db";
import { withTenant } from "@nova/db";
import { verifyUnsubscribeToken } from "../../lib/unsubscribeToken.js";

/** Granular email subscription types / preference center (added
 * 2026-12-12, see docs/ARCHITECTURE.md -> "Granular email subscription
 * types / preference center"). This is a finer-grained layer ON TOP OF
 * the existing global EmailSuppression opt-out (suppressionService.ts) -
 * a contact can opt out of one SubscriptionType while staying subscribed
 * to others, but a global unsubscribe still suppresses everything
 * regardless of per-type state (see emailSender.ts's sendEmail). */

function normalize(email: string): string {
  return email.trim().toLowerCase();
}

export async function createSubscriptionType(db: TenantDb, params: { tenantId: string; name: string; key: string }) {
  return db.subscriptionType.create({
    data: { tenantId: params.tenantId, name: params.name, key: params.key },
  });
}

export async function listSubscriptionTypes(db: TenantDb, tenantId: string) {
  return db.subscriptionType.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });
}

export async function deleteSubscriptionType(db: TenantDb, tenantId: string, subscriptionTypeId: string) {
  await db.subscriptionType.deleteMany({ where: { id: subscriptionTypeId, tenantId } });
}

export async function isOptedOutOfSubscriptionType(db: TenantDb, params: { tenantId: string; subscriptionTypeId: string; email: string }): Promise<boolean> {
  const row = await db.subscriptionTypeOptOut.findUnique({
    where: { subscriptionTypeId_email: { subscriptionTypeId: params.subscriptionTypeId, email: normalize(params.email) } },
  });
  return !!row;
}

/** Idempotent, same "re-opting-out is harmless" convention as
 * suppressEmail. */
export async function optOutOfSubscriptionType(db: TenantDb, params: { tenantId: string; subscriptionTypeId: string; email: string }): Promise<void> {
  await db.subscriptionTypeOptOut.upsert({
    where: { subscriptionTypeId_email: { subscriptionTypeId: params.subscriptionTypeId, email: normalize(params.email) } },
    create: { tenantId: params.tenantId, subscriptionTypeId: params.subscriptionTypeId, email: normalize(params.email) },
    update: {},
  });
}

export async function optBackIntoSubscriptionType(db: TenantDb, params: { tenantId: string; subscriptionTypeId: string; email: string }): Promise<void> {
  await db.subscriptionTypeOptOut.deleteMany({
    where: { tenantId: params.tenantId, subscriptionTypeId: params.subscriptionTypeId, email: normalize(params.email) },
  });
}

/** For the public preference-center page: every subscription type the
 * tenant has, each with whether this email is currently opted out of it -
 * reused as-is by both the GET (render checkboxes) and as the "before"
 * state the POST diffs against. */
export async function getPreferenceCenterState(db: TenantDb, params: { tenantId: string; email: string }) {
  const types = await db.subscriptionType.findMany({ where: { tenantId: params.tenantId }, orderBy: { createdAt: "asc" } });
  const optOuts = await db.subscriptionTypeOptOut.findMany({
    where: { tenantId: params.tenantId, email: normalize(params.email), subscriptionTypeId: { in: types.map((t) => t.id) } },
  });
  const optedOutIds = new Set(optOuts.map((o) => o.subscriptionTypeId));
  return types.map((t) => ({ id: t.id, name: t.name, key: t.key, subscribed: !optedOutIds.has(t.id) }));
}

/** Verifies the token (same capability-token scheme as the global
 * unsubscribe link - see lib/unsubscribeToken.ts) and returns the tenant +
 * email it proves ownership of, for the public preference-center routes. */
export function resolvePreferenceCenterToken(token: string): { tenantId: string; email: string } {
  return verifyUnsubscribeToken(token);
}

/** Applies a preference-center form submission: `subscribedKeys` is the
 * set of subscription-type keys the submitted form left checked. Every
 * other existing type for this tenant gets opted out; every type in
 * `subscribedKeys` gets opted back in. Diffing against the full type list
 * (not just what changed) means a type added to the tenant after the page
 * was last loaded defaults to "still subscribed" rather than silently
 * opted out by an unrelated save. */
export async function applyPreferenceCenterSubmission(params: { tenantId: string; email: string; subscribedKeys: Set<string> }): Promise<void> {
  await withTenant(params.tenantId, async (db) => {
    const types = await db.subscriptionType.findMany({ where: { tenantId: params.tenantId } });
    for (const type of types) {
      if (params.subscribedKeys.has(type.key)) {
        await optBackIntoSubscriptionType(db, { tenantId: params.tenantId, subscriptionTypeId: type.id, email: params.email });
      } else {
        await optOutOfSubscriptionType(db, { tenantId: params.tenantId, subscriptionTypeId: type.id, email: params.email });
      }
    }
  });
}
