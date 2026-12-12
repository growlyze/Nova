import type { TenantDb } from "@nova/db";
import type { PropertyDefinition } from "@prisma/client";

/** In-app notification center (added 2026-12-10, see docs/ARCHITECTURE.md ->
 * "Notification center"). This module owns only the generic inbox
 * (create/list/read) - the actual trigger points (owner-property
 * assignment, SLA breach, conversation assignment) live where that event
 * already happens (recordsService.ts, slaService.ts,
 * conversationsService.ts) and call `createNotification` directly, same
 * "no parallel subsystem" shape recordAudit's callers already follow. */
export async function createNotification(
  db: TenantDb,
  params: { tenantId: string; userId: string; type: string; message: string; linkUrl?: string },
) {
  await db.notification.create({
    data: {
      tenantId: params.tenantId,
      userId: params.userId,
      type: params.type,
      message: params.message,
      linkUrl: params.linkUrl,
    },
  });
}

export async function listNotifications(
  db: TenantDb,
  params: { tenantId: string; userId: string; unreadOnly?: boolean; limit?: number },
) {
  return db.notification.findMany({
    where: { tenantId: params.tenantId, userId: params.userId, ...(params.unreadOnly ? { read: false } : {}) },
    orderBy: { createdAt: "desc" },
    take: Math.min(params.limit ?? 25, 100),
  });
}

export async function getUnreadNotificationCount(db: TenantDb, params: { tenantId: string; userId: string }) {
  return db.notification.count({ where: { tenantId: params.tenantId, userId: params.userId, read: false } });
}

export async function markNotificationRead(db: TenantDb, params: { tenantId: string; userId: string; notificationId: string }) {
  await db.notification.updateMany({
    where: { id: params.notificationId, tenantId: params.tenantId, userId: params.userId },
    data: { read: true },
  });
}

export async function markAllNotificationsRead(db: TenantDb, params: { tenantId: string; userId: string }) {
  await db.notification.updateMany({
    where: { tenantId: params.tenantId, userId: params.userId, read: false },
    data: { read: true },
  });
}

/**
 * Generic "you were assigned" notification (added 2026-12-10) - fires for
 * ANY property of FieldType.USER on ANY object type (deal owner, ticket
 * owner, task assignee, ...), same zero-per-object-type-branching
 * discipline every other generic-property feature in this app already
 * follows (rollups, scoring, SLA conditions, ...). Called from both
 * createRecord and updateRecord (recordsService.ts) right after the write
 * - `before` is `{}` for a brand-new record, so a USER property set at
 * creation time notifies exactly like one set later would.
 *
 * Best-effort: callers wrap this in `.catch(() => {})` (same posture as
 * playbook usage tracking/Slack notifications elsewhere) - a notification
 * is a side effect of the record write, never allowed to fail it.
 */
export async function notifyUserPropertyAssignments(
  db: TenantDb,
  params: {
    tenantId: string;
    objectTypeId: string;
    recordId: string;
    recordLabel: string | null;
    propertyDefs: PropertyDefinition[];
    before: Record<string, unknown>;
    after: Record<string, unknown>;
    actorId: string;
  },
) {
  const changedUserDefs = params.propertyDefs.filter((def) => {
    if (def.fieldType !== "USER") return false;
    const next = params.after[def.name];
    return typeof next === "string" && next.length > 0 && next !== params.before[def.name] && next !== params.actorId;
  });
  if (changedUserDefs.length === 0) return;

  const objectType = await db.objectTypeDefinition.findUniqueOrThrow({ where: { id: params.objectTypeId } });
  const message = params.recordLabel
    ? `You were assigned to "${params.recordLabel}" (${objectType.label})`
    : `You were assigned to a new ${objectType.label.toLowerCase()}`;

  for (const def of changedUserDefs) {
    await createNotification(db, {
      tenantId: params.tenantId,
      userId: params.after[def.name] as string,
      type: "assigned",
      message,
      linkUrl: `/objects/${objectType.name}/${params.recordId}`,
    });
  }
}

/**
 * Extracts which of `users` are "@Full Name"-mentioned in `body`. Matches
 * each user's full display name (not just a single word), longest name
 * first, so "@Jane Doe" doesn't get stolen by a shorter match against a
 * different user literally named "Jane" - there's no rich-text mention
 * widget here (just a plain note textarea), so this is a best-effort
 * plain-text scan, not a structured mention token.
 */
function extractMentionedUserIds(body: string, users: { id: string; name: string }[]): string[] {
  const matched = new Set<string>();
  const byLongestName = [...users].sort((a, b) => b.name.length - a.name.length);
  for (const user of byLongestName) {
    const escaped = user.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`@${escaped}\\b`, "i").test(body)) matched.add(user.id);
  }
  return [...matched];
}

/**
 * @mentions in notes (added 2026-12-12, see docs/ARCHITECTURE.md ->
 * "@mentions in notes") - a known follow-up flagged but not built in the
 * notification-center entry above ("Does not yet cover @mentions inside
 * notes"). Called from engagementsService.ts's logEngagement right after
 * a Note is created; never notifies the note's own author even if they
 * happen to @mention themselves (same self-exclusion
 * notifyUserPropertyAssignments already applies).
 */
export async function notifyMentionedUsers(
  db: TenantDb,
  params: { tenantId: string; objectType: string; recordId: string; body: string; actorId: string },
) {
  const users = await db.user.findMany({ where: { tenantId: params.tenantId }, select: { id: true, name: true } });
  const mentionedIds = extractMentionedUserIds(params.body, users).filter((id) => id !== params.actorId);
  if (mentionedIds.length === 0) return;

  const [objectType, record] = await Promise.all([
    db.objectTypeDefinition.findUnique({ where: { tenantId_name: { tenantId: params.tenantId, name: params.objectType } } }),
    db.crmRecord.findUnique({ where: { id: params.recordId }, select: { primaryLabel: true } }),
  ]);
  const message =
    record?.primaryLabel && objectType
      ? `You were mentioned in a note on "${record.primaryLabel}" (${objectType.label})`
      : "You were mentioned in a note";

  for (const userId of mentionedIds) {
    await createNotification(db, {
      tenantId: params.tenantId,
      userId,
      type: "note_mention",
      message,
      linkUrl: objectType ? `/objects/${objectType.name}/${params.recordId}` : undefined,
    });
  }
}
