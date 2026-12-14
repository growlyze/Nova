import { prisma, withTenant, type TenantDb } from "@nova/db";
import { getDashboardResult } from "./dashboardsService.js";
import { sendEmail } from "../email/emailSender.js";

const DIGEST_INTERVAL_MS: Record<string, number> = {
  daily: 86_400_000,
  weekly: 7 * 86_400_000,
};

function isDigestDue(dashboard: { digestFrequency: string | null; lastDigestSentAt: Date | null }, now: Date): boolean {
  if (!dashboard.digestFrequency) return false;
  if (!dashboard.lastDigestSentAt) return true;
  return now.getTime() - dashboard.lastDigestSentAt.getTime() >= DIGEST_INTERVAL_MS[dashboard.digestFrequency];
}

/** Plain-text rendering of a live dashboard result (see
 * getDashboardResult) for the digest email - top 5 rows per tile is
 * plenty for an at-a-glance summary; the full breakdown is always one
 * click away in the app itself. A "saved" tile's rows are {value, count}
 * (a property breakdown), a "custom" tile's are {group, value} (a
 * group-by/aggregate) - rendered identically as "label: number" either
 * way. */
function renderDashboardDigestEmail(result: Awaited<ReturnType<typeof getDashboardResult>>): { subject: string; body: string } {
  const sections = result.tiles.map((tile) => {
    const rows =
      tile.type === "saved"
        ? tile.breakdown.map((b) => ({ label: b.value, value: b.count }))
        : tile.breakdown.map((b) => ({ label: b.group, value: b.value }));
    const lines = rows
      .slice(0, 5)
      .map((r) => `  - ${r.label}: ${r.value}`)
      .join("\n");
    return `${tile.name}\n${lines || "  (no data)"}`;
  });

  return {
    subject: `${result.name} - dashboard digest`,
    body: result.tiles.length > 0 ? sections.join("\n\n") : "This dashboard has no reports pinned yet.",
  };
}

async function processDueDashboardDigestsForTenant(db: TenantDb, tenantId: string, now: Date) {
  const dashboards = await db.dashboard.findMany({ where: { tenantId, digestFrequency: { not: null } } });

  for (const dashboard of dashboards) {
    if (!isDigestDue(dashboard, now)) continue;
    if (dashboard.digestRecipientUserIds.length === 0) continue;

    const result = await getDashboardResult(db, { tenantId, dashboardId: dashboard.id, viewer: { isAdminOrOwner: true, teamIds: [] } });
    const { subject, body } = renderDashboardDigestEmail(result);

    const recipients = await db.user.findMany({
      where: { tenantId, id: { in: dashboard.digestRecipientUserIds } },
      select: { email: true },
    });
    for (const recipient of recipients) {
      try {
        await sendEmail(db, { tenantId, toAddress: recipient.email, subject, body, category: "transactional" });
      } catch {
        // Already logged to EmailSendLog with status "failed" by sendEmail
        // itself - same "one bad recipient doesn't block the rest" posture
        // as sendEmailBlast.
      }
    }

    await db.dashboard.update({ where: { id: dashboard.id }, data: { lastDigestSentAt: now } });
  }
}

/** Entry point for the background processor (see apps/api/src/index.ts) -
 * same per-tenant iteration shape as processAllDueScheduledBlogPosts/
 * processAllDueDateTriggers (no job queue yet, see docs/ROADMAP.md). */
export async function processAllDueDashboardDigests(now: Date = new Date()): Promise<void> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  for (const tenant of tenants) {
    await withTenant(tenant.id, (db) => processDueDashboardDigestsForTenant(db, tenant.id, now));
  }
}
