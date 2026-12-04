import type { TenantDb } from "@nova/db";

export interface PropertyHistoryChange {
  value: unknown;
  changedAt: Date;
  actorLabel: string;
}

async function resolveActorLabel(db: TenantDb, actorType: string, actorId: string): Promise<string> {
  if (actorType === "AI" || actorId.startsWith("ai:")) return "AI Assistant";
  if (actorType === "SYSTEM" || actorId === "system") return "System";
  const user = await db.user.findUnique({ where: { id: actorId }, select: { name: true } });
  return user?.name ?? "Unknown user";
}

/**
 * Per-property change history (added 2026-12-04, see docs/ARCHITECTURE.md
 * -> "Property change history"), derived entirely from the existing
 * AuditLog trail - no new storage. Walks every record.create/record.update
 * entry for this record in chronological order, and emits one change each
 * time the one property being asked about differs from what it was the
 * last time we looked - record.create's `after` counts as the initial
 * value if the property was set at creation. Returned most-recent-first.
 */
export async function getPropertyHistory(
  db: TenantDb,
  params: { tenantId: string; recordId: string; propertyName: string },
): Promise<PropertyHistoryChange[]> {
  const entries = await db.auditLog.findMany({
    where: {
      tenantId: params.tenantId,
      recordId: params.recordId,
      action: { in: ["record.create", "record.update"] },
    },
    orderBy: { createdAt: "asc" },
  });

  const changes: PropertyHistoryChange[] = [];
  // Not "hasSeenValue = false, lastValue = undefined" - a property that
  // has never been set must never produce a change entry just because
  // it's the first audit row we looked at. Only start tracking once the
  // property is first seen with a real (non-null) value; from then on,
  // every genuine difference - including clearing it back to null - is a
  // real change.
  let hasSeenValue = false;
  let lastValue: unknown = null;

  for (const entry of entries) {
    const after = (entry.after as Record<string, unknown> | null) ?? {};
    const value = after[params.propertyName] ?? null;
    const isChange = hasSeenValue ? value !== lastValue : value !== null;
    if (isChange) {
      changes.push({
        value,
        changedAt: entry.createdAt,
        actorLabel: await resolveActorLabel(db, entry.actorType, entry.actorId),
      });
      hasSeenValue = true;
      lastValue = value;
    }
  }

  return changes.reverse();
}
