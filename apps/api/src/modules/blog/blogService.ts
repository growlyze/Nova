import type { TenantDb } from "@nova/db";
import { prisma, withTenant } from "@nova/db";
import type { ActorType } from "@prisma/client";
import { brand } from "@nova/config";
import { recordAudit } from "../audit/auditService.js";
import { validateBlocks } from "../pages/pagesService.js";

export class BlogSlugConflictError extends Error {}
/** Thrown by scheduleBlogPost when scheduledAt isn't a future time, or
 * when trying to schedule a post that's already PUBLISHED - scheduling
 * only makes sense for a not-yet-published post. */
export class InvalidScheduleError extends Error {}

/** Same reasoning as pagesService.ts's withPublicUrl - looks up the
 * tenant's slug fresh rather than threading it through every call site. */
async function withPublicUrl<T extends { slug: string }>(db: TenantDb, tenantId: string, post: T): Promise<T & { publicUrl: string }> {
  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  return { ...post, publicUrl: `${brand.url}/public/blog/${tenant.slug}/${post.slug}` };
}

export async function createBlogPost(
  db: TenantDb,
  params: { tenantId: string; slug: string; title: string; authorName?: string; actorType: ActorType; actorId: string },
) {
  const existing = await db.blogPost.findUnique({ where: { tenantId_slug: { tenantId: params.tenantId, slug: params.slug } } });
  if (existing) {
    throw new BlogSlugConflictError(`A blog post with slug "${params.slug}" already exists`);
  }

  const post = await db.blogPost.create({
    data: {
      tenantId: params.tenantId,
      slug: params.slug,
      title: params.title,
      authorName: params.authorName,
      blocks: [],
    },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "blog_post.create",
    recordId: post.id,
    after: { slug: params.slug, title: params.title },
  });

  return withPublicUrl(db, params.tenantId, post);
}

export async function updateBlogPostBlocks(
  db: TenantDb,
  params: { tenantId: string; postId: string; blocks: unknown; actorType: ActorType; actorId: string },
) {
  const blocks = validateBlocks(params.blocks);
  const existing = await db.blogPost.findFirstOrThrow({ where: { id: params.postId, tenantId: params.tenantId } });

  const updated = await db.blogPost.update({
    where: { id: params.postId },
    data: { blocks: blocks as object },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "blog_post.update_blocks",
    recordId: existing.id,
    before: existing.blocks as object,
    after: blocks as object,
  });

  return withPublicUrl(db, params.tenantId, updated);
}

export async function updateBlogPostMeta(
  db: TenantDb,
  params: { tenantId: string; postId: string; authorName?: string | null; tags?: string[] },
) {
  await db.blogPost.findFirstOrThrow({ where: { id: params.postId, tenantId: params.tenantId } });
  const updated = await db.blogPost.update({
    where: { id: params.postId },
    data: {
      authorName: params.authorName === undefined ? undefined : params.authorName,
      tags: params.tags,
    },
  });
  return withPublicUrl(db, params.tenantId, updated);
}

/** First publish stamps `publishedAt`; a later unpublish/republish cycle
 * keeps the original timestamp (same "date it first went live" semantics
 * as a real blog, not "date last touched"). Also clears `scheduledAt` -
 * a manual publish/unpublish always overrides any pending schedule,
 * rather than leaving a stale "scheduled for X" around after the admin
 * already acted directly. */
export async function setBlogPostStatus(
  db: TenantDb,
  params: { tenantId: string; postId: string; status: "DRAFT" | "PUBLISHED"; actorType: ActorType; actorId: string },
) {
  const existing = await db.blogPost.findFirstOrThrow({ where: { id: params.postId, tenantId: params.tenantId } });
  const post = await db.blogPost.update({
    where: { id: params.postId },
    data: {
      status: params.status,
      publishedAt: params.status === "PUBLISHED" && !existing.publishedAt ? new Date() : undefined,
      scheduledAt: null,
    },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: params.status === "PUBLISHED" ? "blog_post.publish" : "blog_post.unpublish",
    recordId: post.id,
  });

  return withPublicUrl(db, params.tenantId, post);
}

/**
 * Scheduled future-dated publishing (added 2026-12-08, see
 * docs/ARCHITECTURE.md -> "Scheduled blog publishing"). Pass a future
 * Date to schedule (forces the post to DRAFT if it wasn't already - a
 * schedule only makes sense for a not-yet-published post), or `null` to
 * cancel a pending schedule without otherwise touching the post.
 * blogScheduleProcessor.ts's poller is what actually flips the post to
 * PUBLISHED once `scheduledAt` is due.
 */
export async function scheduleBlogPost(
  db: TenantDb,
  params: { tenantId: string; postId: string; scheduledAt: Date | null; actorType: ActorType; actorId: string },
) {
  const existing = await db.blogPost.findFirstOrThrow({ where: { id: params.postId, tenantId: params.tenantId } });

  if (params.scheduledAt) {
    if (params.scheduledAt.getTime() <= Date.now()) {
      throw new InvalidScheduleError("Scheduled time must be in the future");
    }
    if (existing.status === "PUBLISHED") {
      throw new InvalidScheduleError("This post is already published - unpublish it first to reschedule");
    }
  }

  const post = await db.blogPost.update({
    where: { id: params.postId },
    data: { scheduledAt: params.scheduledAt, status: params.scheduledAt ? "DRAFT" : existing.status },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: params.scheduledAt ? "blog_post.schedule" : "blog_post.unschedule",
    recordId: post.id,
    after: params.scheduledAt ? { scheduledAt: params.scheduledAt.toISOString() } : undefined,
  });

  return withPublicUrl(db, params.tenantId, post);
}

export async function listBlogPosts(db: TenantDb, tenantId: string) {
  const posts = await db.blogPost.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } });
  return Promise.all(posts.map((p) => withPublicUrl(db, tenantId, p)));
}

export async function getBlogPost(db: TenantDb, tenantId: string, postId: string) {
  const post = await db.blogPost.findFirstOrThrow({ where: { id: postId, tenantId } });
  return withPublicUrl(db, tenantId, post);
}

export async function deleteBlogPost(db: TenantDb, tenantId: string, postId: string) {
  await db.blogPost.deleteMany({ where: { id: postId, tenantId } });
}

/** For public, unauthenticated routes only - returns null for "tenant not
 * found" instead of throwing, same convention as every other public
 * tenant-by-slug lookup in this app. */
export async function resolvePublicTenant(tenantSlug: string) {
  return prisma.tenant.findUnique({ where: { slug: tenantSlug } });
}

export async function getPublishedPostBySlug(tenantId: string, slug: string) {
  return withTenant(tenantId, (db) => db.blogPost.findFirst({ where: { tenantId, slug, status: "PUBLISHED" } }));
}

/** Newest-first, published only - the blog's listing page and RSS feed
 * share this one query. */
export async function listPublishedPosts(tenantId: string, limit = 20) {
  return withTenant(tenantId, (db) =>
    db.blogPost.findMany({
      where: { tenantId, status: "PUBLISHED" },
      orderBy: { publishedAt: "desc" },
      take: limit,
    }),
  );
}
