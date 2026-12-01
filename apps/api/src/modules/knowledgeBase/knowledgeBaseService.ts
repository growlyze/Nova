import type { TenantDb } from "@nova/db";
import type { ActorType } from "@prisma/client";
import { brand } from "@nova/config";
import { recordAudit } from "../audit/auditService.js";

export class ArticleSlugConflictError extends Error {}

/** Same convention as pagesService.ts's withPublicUrl. */
async function withPublicUrl<T extends { slug: string }>(db: TenantDb, tenantId: string, article: T): Promise<T & { publicUrl: string }> {
  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  return { ...article, publicUrl: `${brand.url}/public/kb/${tenant.slug}/${article.slug}` };
}

export async function createArticle(
  db: TenantDb,
  params: { tenantId: string; slug: string; title: string; body: string; actorType: ActorType; actorId: string },
) {
  const existing = await db.knowledgeBaseArticle.findUnique({
    where: { tenantId_slug: { tenantId: params.tenantId, slug: params.slug } },
  });
  if (existing) {
    throw new ArticleSlugConflictError(`An article with slug "${params.slug}" already exists`);
  }

  const article = await db.knowledgeBaseArticle.create({
    data: { tenantId: params.tenantId, slug: params.slug, title: params.title, body: params.body },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "kb_article.create",
    recordId: article.id,
    after: { slug: params.slug, title: params.title },
  });

  return withPublicUrl(db, params.tenantId, article);
}

export async function updateArticle(
  db: TenantDb,
  params: { tenantId: string; articleId: string; title?: string; body?: string; actorType: ActorType; actorId: string },
) {
  const existing = await db.knowledgeBaseArticle.findFirstOrThrow({ where: { id: params.articleId, tenantId: params.tenantId } });

  const updated = await db.knowledgeBaseArticle.update({
    where: { id: params.articleId },
    data: { title: params.title, body: params.body },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "kb_article.update",
    recordId: existing.id,
    before: { title: existing.title, body: existing.body },
    after: { title: updated.title, body: updated.body },
  });

  return withPublicUrl(db, params.tenantId, updated);
}

export async function setArticleStatus(
  db: TenantDb,
  params: { tenantId: string; articleId: string; status: "DRAFT" | "PUBLISHED"; actorType: ActorType; actorId: string },
) {
  const article = await db.knowledgeBaseArticle.update({
    where: { id: params.articleId },
    data: { status: params.status },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: params.status === "PUBLISHED" ? "kb_article.publish" : "kb_article.unpublish",
    recordId: article.id,
  });

  return withPublicUrl(db, params.tenantId, article);
}

export async function listArticles(db: TenantDb, tenantId: string) {
  const articles = await db.knowledgeBaseArticle.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } });
  return Promise.all(articles.map((a) => withPublicUrl(db, tenantId, a)));
}

export async function getArticle(db: TenantDb, tenantId: string, articleId: string) {
  const article = await db.knowledgeBaseArticle.findFirstOrThrow({ where: { id: articleId, tenantId } });
  return withPublicUrl(db, tenantId, article);
}

/** For the public, unauthenticated routes only - deliberately returns
 * null/[] instead of throwing, so the route can render a plain 404
 * without leaking which case it was, same convention as
 * pagesService.ts's getPublishedPageBySlug. */
export async function getPublishedArticleBySlug(db: TenantDb, tenantId: string, slug: string) {
  return db.knowledgeBaseArticle.findFirst({ where: { tenantId, slug, status: "PUBLISHED" } });
}

export async function searchPublishedArticles(db: TenantDb, tenantId: string, query?: string) {
  const articles = await db.knowledgeBaseArticle.findMany({
    where: { tenantId, status: "PUBLISHED" },
    orderBy: { title: "asc" },
  });
  if (!query) return articles;
  const q = query.toLowerCase();
  return articles.filter((a) => a.title.toLowerCase().includes(q) || a.body.toLowerCase().includes(q));
}
