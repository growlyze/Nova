import { prisma, withTenant, type TenantDb } from "@nova/db";

/**
 * Background publisher for scheduled blog posts (added 2026-12-08, see
 * docs/ARCHITECTURE.md -> "Scheduled blog publishing"). Same `FOR UPDATE
 * SKIP LOCKED` claim-then-process shape as socialPostsService.ts's
 * processDueSocialPostsForTenant - the other minute-granularity scheduler
 * in this app, a closer precedent than the hour-scale workflow-delay/
 * email-A/B-test pollers. `publishedAt` is stamped to the intended
 * `scheduledAt` time, not whenever this poller happened to notice -
 * matches a real blog's expectation that a post scheduled for 9am shows
 * as published at 9am, not at 9:01 when the poller ticked.
 */
async function processDueScheduledBlogPostsForTenant(db: TenantDb, tenantId: string, now: Date) {
  const claimed = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "BlogPost"
    WHERE "tenantId" = ${tenantId} AND status = 'DRAFT' AND "scheduledAt" IS NOT NULL AND "scheduledAt" <= ${now}
    FOR UPDATE SKIP LOCKED
  `;
  if (claimed.length === 0) return;

  const due = await db.blogPost.findMany({ where: { id: { in: claimed.map((r) => r.id) } } });

  for (const post of due) {
    await db.blogPost.update({
      where: { id: post.id },
      data: { status: "PUBLISHED", publishedAt: post.publishedAt ?? post.scheduledAt },
    });
  }
}

/**
 * Entry point for the background processor (see apps/api/src/index.ts) -
 * same per-tenant iteration shape as processAllDueSocialPosts/
 * processAllDueWorkflowDelays (no job queue yet, see docs/ROADMAP.md).
 */
export async function processAllDueScheduledBlogPosts(now: Date = new Date()): Promise<void> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  for (const tenant of tenants) {
    await withTenant(tenant.id, (db) => processDueScheduledBlogPostsForTenant(db, tenant.id, now));
  }
}
