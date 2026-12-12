import { prisma, withTenant, type TenantDb } from "@nova/db";

/**
 * Background purge for the recycle bin (added 2026-12-12, see
 * docs/ARCHITECTURE.md -> "Recycle bin / restore deleted records") -
 * HubSpot permanently erases a deleted record ~90 days after deletion.
 * Same single-instance interval pattern as every other background
 * processor in this app (see docs/ROADMAP.md) - daily is plenty since
 * retention is measured in days, not hours.
 */
export const RECYCLE_BIN_RETENTION_DAYS = 90;

// A bulk deleteMany, not a loop over purgeRecord - this is an automatic
// retention sweep, not a user action, so it deliberately skips writing a
// per-record audit entry (the "record.delete" entry from the original
// trash already explains where the record went).
async function purgeExpiredForTenant(db: TenantDb, tenantId: string, now: Date) {
  const cutoff = new Date(now.getTime() - RECYCLE_BIN_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  await db.crmRecord.deleteMany({ where: { tenantId, deletedAt: { not: null, lt: cutoff } } });
}

export async function purgeAllExpiredRecycleBinRecords(now: Date = new Date()): Promise<void> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  for (const tenant of tenants) {
    await withTenant(tenant.id, (db) => purgeExpiredForTenant(db, tenant.id, now));
  }
}
