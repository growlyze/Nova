import { prisma, withTenant, type TenantDb } from "@nova/db";
import { recordPageView } from "./pagesService.js";

export class AbTestSlugConflictError extends Error {}

export async function createAbTest(
  db: TenantDb,
  params: {
    tenantId: string;
    slug: string;
    name: string;
    variantAPageId: string;
    variantBPageId: string;
    trafficSplitPercentA?: number;
    ctaText: string;
    ctaUrl: string;
  },
) {
  const existing = await db.pageAbTest.findUnique({ where: { tenantId_slug: { tenantId: params.tenantId, slug: params.slug } } });
  if (existing) throw new AbTestSlugConflictError(`An A/B test with slug "${params.slug}" already exists`);

  await Promise.all([
    db.landingPage.findFirstOrThrow({ where: { id: params.variantAPageId, tenantId: params.tenantId } }),
    db.landingPage.findFirstOrThrow({ where: { id: params.variantBPageId, tenantId: params.tenantId } }),
  ]);

  return db.pageAbTest.create({
    data: {
      tenantId: params.tenantId,
      slug: params.slug,
      name: params.name,
      variantAPageId: params.variantAPageId,
      variantBPageId: params.variantBPageId,
      trafficSplitPercentA: params.trafficSplitPercentA ?? 50,
      ctaText: params.ctaText,
      ctaUrl: params.ctaUrl,
    },
  });
}

export async function listAbTests(db: TenantDb, tenantId: string) {
  return db.pageAbTest.findMany({
    where: { tenantId },
    include: { variantAPage: true, variantBPage: true },
    orderBy: { createdAt: "desc" },
  });
}

export async function setAbTestActive(db: TenantDb, tenantId: string, testId: string, isActive: boolean) {
  await db.pageAbTest.findFirstOrThrow({ where: { id: testId, tenantId } });
  return db.pageAbTest.update({ where: { id: testId }, data: { isActive } });
}

export async function deleteAbTest(db: TenantDb, tenantId: string, testId: string) {
  await db.pageAbTest.deleteMany({ where: { id: testId, tenantId } });
}

/** Live-computed results per variant - same "never cached" philosophy as
 * every other report in this app. */
export async function getAbTestResults(db: TenantDb, tenantId: string, testId: string) {
  const test = await db.pageAbTest.findFirstOrThrow({ where: { id: testId, tenantId } });

  async function statsFor(pageId: string) {
    const [views, conversions] = await Promise.all([
      db.pageView.count({ where: { tenantId, pageId, isConversion: false } }),
      db.pageView.count({ where: { tenantId, pageId, isConversion: true } }),
    ]);
    return { views, conversions, conversionRate: views > 0 ? conversions / views : 0 };
  }

  const [variantA, variantB] = await Promise.all([statsFor(test.variantAPageId), statsFor(test.variantBPageId)]);
  return { testId, variantA, variantB };
}

export async function getPublicAbTest(tenantSlug: string, testSlug: string) {
  const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
  if (!tenant) return null;
  return withTenant(tenant.id, async (db) => {
    const test = await db.pageAbTest.findFirst({
      where: { tenantId: tenant.id, slug: testSlug, isActive: true },
      include: { variantAPage: true, variantBPage: true },
    });
    if (!test) return null;
    return { test, tenantId: tenant.id };
  });
}

/** Weighted coin flip, impression logged for whichever side wins - the
 * split happens fresh on every request (no sticky assignment/cookie), so
 * a returning visitor could see either variant on a later visit. Fine for
 * this first pass's goal (compare aggregate conversion rate across many
 * visits), not fine for "show the same visitor a consistent variant" -
 * documented scope boundary, not an oversight. */
export async function pickAbTestVariant(
  db: TenantDb,
  params: { tenantId: string; test: { trafficSplitPercentA: number; variantAPageId: string; variantBPageId: string } },
): Promise<{ variant: "a" | "b"; pageId: string }> {
  const roll = Math.random() * 100;
  const variant = roll < params.test.trafficSplitPercentA ? "a" : "b";
  const pageId = variant === "a" ? params.test.variantAPageId : params.test.variantBPageId;
  await recordPageView(db, { tenantId: params.tenantId, pageId });
  return { variant, pageId };
}

export async function recordAbTestConversion(db: TenantDb, params: { tenantId: string; pageId: string }) {
  await recordPageView(db, { tenantId: params.tenantId, pageId: params.pageId, isConversion: true });
}
