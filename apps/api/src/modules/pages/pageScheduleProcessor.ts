import { prisma, withTenant, type TenantDb } from "@nova/db";

/**
 * Background publisher for scheduled landing pages (added 2026-12-15, see
 * docs/ARCHITECTURE.md -> "Scheduled page publishing"). Identical
 * `FOR UPDATE SKIP LOCKED` claim-then-process shape as
 * blogScheduleProcessor.ts's processDueScheduledBlogPostsForTenant - unlike
 * BlogPost, LandingPage has no publishedAt column to stamp, so this just
 * flips status and clears scheduledAt once due.
 */
async function processDueScheduledPagesForTenant(db: TenantDb, tenantId: string, now: Date) {
  const claimed = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "LandingPage"
    WHERE "tenantId" = ${tenantId} AND status = 'DRAFT' AND "scheduledAt" IS NOT NULL AND "scheduledAt" <= ${now}
    FOR UPDATE SKIP LOCKED
  `;
  if (claimed.length === 0) return;

  await db.landingPage.updateMany({
    where: { id: { in: claimed.map((r) => r.id) } },
    data: { status: "PUBLISHED", scheduledAt: null },
  });
}

/**
 * Entry point for the background processor (see apps/api/src/index.ts) -
 * same per-tenant iteration shape as processAllDueScheduledBlogPosts.
 */
export async function processAllDueScheduledPages(now: Date = new Date()): Promise<void> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  for (const tenant of tenants) {
    await withTenant(tenant.id, (db) => processDueScheduledPagesForTenant(db, tenant.id, now));
  }
}
