import type { TenantDb } from "@nova/db";
import type { ActorType } from "@prisma/client";

export interface AuditEntry {
  tenantId: string;
  actorType: ActorType;
  actorId: string;
  action: string;
  objectType?: string;
  recordId?: string;
  before?: unknown;
  after?: unknown;
}

/** Every mutating service call writes one of these in the same transaction
 * as the mutation itself, so an audit entry can never be lost or skipped. */
export async function recordAudit(db: TenantDb, entry: AuditEntry) {
  await db.auditLog.create({
    data: {
      tenantId: entry.tenantId,
      actorType: entry.actorType,
      actorId: entry.actorId,
      action: entry.action,
      objectType: entry.objectType,
      recordId: entry.recordId,
      before: entry.before === undefined ? undefined : (entry.before as object),
      after: entry.after === undefined ? undefined : (entry.after as object),
    },
  });
}
