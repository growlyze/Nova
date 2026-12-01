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
 * the render itself (analytics is best-effort). */
export async function recordDocumentView(db: TenantDb, params: { tenantId: string; documentId: string; referrer?: string | null }) {
  await db.documentView.create({
    data: { tenantId: params.tenantId, documentId: params.documentId, referrer: params.referrer || undefined },
  });
}
