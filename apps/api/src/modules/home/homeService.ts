import type { TenantDb } from "@nova/db";
import { convertToBase, listCurrencies } from "../currencies/currenciesService.js";

const SUMMARY_OBJECT_TYPES = ["contact", "company", "deal", "ticket"] as const;

/**
 * The app previously had no "home" at all - the index route redirected
 * straight to the Contacts list (App.tsx). Landing cold on a raw record
 * table, with zero overview of the account, was the single biggest
 * first-impression gap in an honest look-and-feel comparison - see
 * docs/ARCHITECTURE.md -> "Home dashboard".
 *
 * Deliberately bounded for a first pass: four live counts, one live-summed
 * total (open deal value), and the ten most recent audit log entries
 * tenant-wide - same "live-computed, never cached" philosophy as every
 * other report in this app (pagesService.ts's getPageAnalytics). Does NOT
 * attempt "tasks due today" (timezone/overdue-vs-due-today semantics are
 * real complexity, deliberately deferred rather than half-built) or
 * per-pipeline-stage "open vs closed" deal/ticket filtering (stage naming
 * is entirely tenant-defined, no reliable way to infer "closed" generically
 * without guessing).
 */
export async function getHomeSummary(db: TenantDb, tenantId: string) {
  const objectTypes = await db.objectTypeDefinition.findMany({
    where: { tenantId, name: { in: [...SUMMARY_OBJECT_TYPES] } },
  });
  const byName = new Map(objectTypes.map((t) => [t.name, t]));

  const counts: Record<string, number> = {};
  for (const name of SUMMARY_OBJECT_TYPES) {
    const type = byName.get(name);
    counts[name] = type ? await db.crmRecord.count({ where: { tenantId, objectTypeId: type.id } }) : 0;
  }

  // Sum of "amount" across every deal record - same fetch-and-reduce-in-code
  // tradeoff dynamic Lists already make (listsService.ts), fine at this
  // app's current scale. Each deal's own currency is converted to the
  // tenant's base currency first (currenciesService.ts) - a no-op for any
  // tenant that hasn't configured multi-currency.
  let openDealValue = 0;
  const dealType = byName.get("deal");
  if (dealType) {
    const currencies = await listCurrencies(db, tenantId);
    const deals = await db.crmRecord.findMany({ where: { tenantId, objectTypeId: dealType.id }, select: { properties: true } });
    for (const d of deals) {
      const props = d.properties as Record<string, unknown>;
      const amount = Number(props.amount);
      if (!Number.isNaN(amount)) openDealValue += convertToBase(currencies, amount, props.currency as string | undefined);
    }
  }

  const recentActivity = await db.auditLog.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    take: 10,
  });
  // actorId is a plain userId for a real USER action, but "ai:<run-id>" or
  // "system" (or "lead_form:<id>", "workflow:<id>", ...) for everything
  // else (schema.prisma's own comment on AuditLog.actorId) - only look up
  // the ones that could plausibly be a real user id.
  const userIds = [...new Set(recentActivity.map((a) => a.actorId).filter((id) => !id.includes(":") && id !== "system"))];
  const users = userIds.length > 0 ? await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
  const userNameById = new Map(users.map((u) => [u.id, u.name]));

  return {
    counts,
    openDealValue,
    recentActivity: recentActivity.map((a) => ({
      id: a.id,
      action: a.action,
      createdAt: a.createdAt,
      actorName:
        userNameById.get(a.actorId) ??
        (a.actorType === "AI" ? "AI assistant" : a.actorType === "SYSTEM" ? "Automation" : a.actorId),
    })),
  };
}
