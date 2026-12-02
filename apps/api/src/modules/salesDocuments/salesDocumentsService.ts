import { prisma, withTenant, type TenantDb } from "@nova/db";
import { brand } from "@nova/config";
import { recordAudit } from "../audit/auditService.js";
import { assertPublicHttpUrl } from "../../lib/urlSafety.js";

/** Same tenant-by-slug pattern as every other /public/ route. */
async function withPublicUrl<T extends { id: string }>(db: TenantDb, tenantId: string, doc: T): Promise<T & { publicUrl: string }> {
  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  return { ...doc, publicUrl: `${brand.url}/public/documents/${tenant.slug}/${doc.id}` };
}

export async function createSalesDocument(
  db: TenantDb,
  params: { tenantId: string; title: string; fileUrl: string; actorId: string },
) {
  assertPublicHttpUrl(params.fileUrl);

  const doc = await db.salesDocument.create({
    data: { tenantId: params.tenantId, title: params.title, fileUrl: params.fileUrl, createdBy: params.actorId },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "sales_document.create",
    recordId: doc.id,
    after: { title: params.title },
  });

  return withPublicUrl(db, params.tenantId, doc);
}

export async function listSalesDocuments(db: TenantDb, tenantId: string) {
  const docs = await db.salesDocument.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } });
  return Promise.all(docs.map((d) => withPublicUrl(db, tenantId, d)));
}

export async function deleteSalesDocument(db: TenantDb, tenantId: string, documentId: string) {
  await db.salesDocument.deleteMany({ where: { id: documentId, tenantId } });
}

/** Live-computed view count/list - same "never a rolling counter"
 * philosophy as PageView/getPageAnalytics. */
export async function getSalesDocumentAnalytics(db: TenantDb, tenantId: string, documentId: string) {
  await db.salesDocument.findFirstOrThrow({ where: { id: documentId, tenantId } });
  const views = await db.documentView.findMany({ where: { tenantId, documentId }, orderBy: { createdAt: "desc" } });
  return { documentId, totalViews: views.length, views };
}

/** For the public, unauthenticated view route - returns null instead of
 * throwing for "not found," same convention as every other public
 * tenant-by-slug lookup. */
export async function getPublicSalesDocument(tenantSlug: string, documentId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
  if (!tenant) return null;

  return withTenant(tenant.id, async (db) => {
    const doc = await db.salesDocument.findFirst({ where: { id: documentId, tenantId: tenant.id } });
    if (!doc) return null;
    return { doc, tenantId: tenant.id };
  });
}

/** Fire-and-forget from the public view route - never blocks or fails
 * the render itself (analytics is best-effort). `shareId` is set only for
 * a view through a per-recipient DocumentShare link (see createDocumentShare
 * below) - absent (the original behavior) for the generic, anonymous
 * shareable link every document still has. */
export async function recordDocumentView(
  db: TenantDb,
  params: { tenantId: string; documentId: string; shareId?: string; referrer?: string | null },
) {
  await db.documentView.create({
    data: { tenantId: params.tenantId, documentId: params.documentId, shareId: params.shareId, referrer: params.referrer || undefined },
  });
}

/**
 * Per-recipient document tracking (added 2026-12-02 - see
 * docs/ARCHITECTURE.md -> "Per-recipient document/video tracking"). The
 * generic `publicUrl` every document already has is ONE link handed to
 * anyone - every view through it is structurally anonymous, with nowhere
 * to attach a recordId. A share is the same document behind a SEPARATE,
 * unguessable token bound to exactly one Contact at creation time, so
 * every view through THAT token is unambiguously theirs - the only way to
 * make a document's views appear on a specific Contact's activity timeline
 * (trackingService.ts's getRecordTimeline).
 */
export async function createDocumentShare(
  db: TenantDb,
  params: { tenantId: string; documentId: string; recordId: string; createdBy: string },
) {
  await db.salesDocument.findFirstOrThrow({ where: { id: params.documentId, tenantId: params.tenantId } });
  await db.crmRecord.findFirstOrThrow({ where: { id: params.recordId, tenantId: params.tenantId } });

  const share = await db.documentShare.create({
    data: {
      tenantId: params.tenantId,
      documentId: params.documentId,
      recordId: params.recordId,
      createdBy: params.createdBy,
    },
  });

  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: params.tenantId } });
  return { ...share, shareUrl: `${brand.url}/public/documents/${tenant.slug}/share/${share.token}` };
}

export async function listDocumentShares(db: TenantDb, tenantId: string, documentId: string) {
  await db.salesDocument.findFirstOrThrow({ where: { id: documentId, tenantId } });
  const shares = await db.documentShare.findMany({
    where: { tenantId, documentId },
    include: { views: { select: { id: true, createdAt: true } } },
    orderBy: { createdAt: "desc" },
  });

  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  return shares.map((s) => ({
    id: s.id,
    recordId: s.recordId,
    createdAt: s.createdAt,
    viewCount: s.views.length,
    lastViewedAt: s.views[0]?.createdAt ?? null,
    shareUrl: `${brand.url}/public/documents/${tenant.slug}/share/${s.token}`,
  }));
}

/** For the public, unauthenticated share-link route. Same tenant-by-slug
 * pattern as getPublicSalesDocument - the token alone is already
 * unguessable (a random uuid), but keeping the slug in the URL (rather
 * than a SECURITY DEFINER lookup like email tracking needed) matches the
 * rest of this route family and needs no new database function. */
export async function getPublicDocumentShare(tenantSlug: string, token: string) {
  const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
  if (!tenant) return null;

  return withTenant(tenant.id, async (db) => {
    const share = await db.documentShare.findFirst({ where: { token, tenantId: tenant.id }, include: { document: true } });
    if (!share) return null;
    return { share, doc: share.document, tenantId: tenant.id };
  });
}
