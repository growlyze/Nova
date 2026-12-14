import { prisma, withTenant, type TenantDb } from "@nova/db";
import { ValidationError } from "../records/recordsService.js";
import { safeUrl } from "../../lib/html.js";

/**
 * Calls-to-action (CTA) tool (added 2026-12-14, see docs/ARCHITECTURE.md
 * -> "Calls-to-action (CTA) tool") - a standalone, reusable, trackable
 * button/banner, same embeddable-iframe + view/click-tracking shape as
 * leadFormsService.ts's LeadForm.
 */

export async function listCtas(db: TenantDb, tenantId: string) {
  return db.callToAction.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });
}

export async function createCta(
  db: TenantDb,
  params: { tenantId: string; name: string; buttonText: string; targetUrl: string; createdBy: string },
) {
  if (safeUrl(params.targetUrl) === "#") {
    throw new ValidationError("A CTA's destination must be a real http(s) URL.");
  }
  return db.callToAction.create({
    data: { tenantId: params.tenantId, name: params.name, buttonText: params.buttonText, targetUrl: params.targetUrl, createdBy: params.createdBy },
  });
}

export async function deleteCta(db: TenantDb, tenantId: string, ctaId: string) {
  await db.callToAction.deleteMany({ where: { id: ctaId, tenantId } });
}

/** Same "no session yet" lookup-by-tenant-slug shape as
 * leadFormsService.ts's getPublicLeadForm - a site visitor's browser, not
 * a logged-in tenant member. */
export async function getPublicCta(tenantSlug: string, ctaId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
  if (!tenant) return null;

  return withTenant(tenant.id, async (db) => {
    const cta = await db.callToAction.findFirst({ where: { id: ctaId, tenantId: tenant.id } });
    if (!cta) return null;
    return { cta, tenantId: tenant.id };
  });
}

/** Fire-and-forget from the public CTA routes - never blocks or fails the
 * embed render/redirect itself, same posture as leadFormsService.ts's
 * recordFormView. */
export async function recordCtaEvent(db: TenantDb, params: { tenantId: string; ctaId: string; isClick?: boolean; referrer?: string | null }) {
  await db.ctaEvent.create({
    data: { tenantId: params.tenantId, ctaId: params.ctaId, isClick: params.isClick ?? false, referrer: params.referrer || undefined },
  });
}

/** Live-computed, never cached - same shape as leadFormsService.ts's
 * getFormAnalytics. */
export async function getCtaAnalytics(db: TenantDb, tenantId: string, ctaId: string) {
  await db.callToAction.findFirstOrThrow({ where: { id: ctaId, tenantId } });

  const [totalViews, totalClicks] = await Promise.all([
    db.ctaEvent.count({ where: { tenantId, ctaId, isClick: false } }),
    db.ctaEvent.count({ where: { tenantId, ctaId, isClick: true } }),
  ]);

  return {
    ctaId,
    totalViews,
    totalClicks,
    clickThroughRate: totalViews > 0 ? totalClicks / totalViews : 0,
  };
}
