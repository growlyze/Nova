import type { TenantDb } from "@nova/db";
import { prisma, withTenant } from "@nova/db";
import type { SocialPlatform } from "@prisma/client";
import { recordAudit } from "../audit/auditService.js";

export async function createSocialPost(
  db: TenantDb,
  params: { tenantId: string; platform: SocialPlatform; content: string; actorId: string },
) {
  const post = await db.socialPost.create({
    data: {
      tenantId: params.tenantId,
      platform: params.platform,
      content: params.content,
      scheduledAt: new Date(),
      status: "DRAFT",
      createdBy: params.actorId,
    },
  });
  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "social_post.create",
    recordId: post.id,
  });
  return post;
}

export async function scheduleSocialPost(db: TenantDb, params: { tenantId: string; postId: string; scheduledAt: Date }) {
  await db.socialPost.findFirstOrThrow({ where: { id: params.postId, tenantId: params.tenantId } });
  return db.socialPost.update({ where: { id: params.postId }, data: { scheduledAt: params.scheduledAt, status: "SCHEDULED" } });
}

export async function listSocialPosts(db: TenantDb, tenantId: string) {
  return db.socialPost.findMany({ where: { tenantId }, orderBy: { scheduledAt: "desc" } });
}

export async function deleteSocialPost(db: TenantDb, tenantId: string, postId: string) {
  await db.socialPost.deleteMany({ where: { id: postId, tenantId } });
}

/** The one piece of this scaffold that genuinely can't be built further
 * without a real connected account to call - every platform's actual
 * publish-a-post API call. Kept as its own function so the boundary is
 * one clear line, not scattered through the poller. */
async function publishToPlatform(platform: SocialPlatform, _accessToken: string, _content: string): Promise<{ externalPostId: string }> {
  throw new Error(`${platform} publishing is not implemented yet - connected, but the actual post API call isn't built. See docs/ROADMAP.md.`);
}

/**
 * Same `SELECT ... FOR UPDATE SKIP LOCKED` multi-instance safety as the
 * email sequence processor/webhook delivery poller (see
 * docs/ARCHITECTURE.md -> "Background processor concurrency safety") -
 * built in from the start this time, not retrofitted.
 */
async function processDueSocialPostsForTenant(db: TenantDb, tenantId: string, now: Date) {
  const claimed = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "SocialPost"
    WHERE "tenantId" = ${tenantId} AND status = 'SCHEDULED' AND "scheduledAt" <= ${now}
    FOR UPDATE SKIP LOCKED
  `;
  if (claimed.length === 0) return;

  const due = await db.socialPost.findMany({ where: { id: { in: claimed.map((r) => r.id) } } });

  for (const post of due) {
    const connection = await db.socialAccountConnection.findUnique({
      where: { tenantId_platform: { tenantId, platform: post.platform } },
    });
    if (!connection) {
      await db.socialPost.update({ where: { id: post.id }, data: { status: "FAILED", error: `${post.platform} is not connected for this tenant` } });
      continue;
    }

    try {
      // decryptSecret(connection.accessTokenEnc) would authenticate the
      // real publish call once publishToPlatform is implemented.
      const result = await publishToPlatform(post.platform, "", post.content);
      await db.socialPost.update({ where: { id: post.id }, data: { status: "POSTED", externalPostId: result.externalPostId, error: null } });
    } catch (err) {
      await db.socialPost.update({
        where: { id: post.id },
        data: { status: "FAILED", error: err instanceof Error ? err.message : String(err) },
      });
    }
  }
}

export async function processAllDueSocialPosts(now: Date = new Date()): Promise<void> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  for (const tenant of tenants) {
    await withTenant(tenant.id, (db) => processDueSocialPostsForTenant(db, tenant.id, now));
  }
}
