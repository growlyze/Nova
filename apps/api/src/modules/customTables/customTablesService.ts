import { prisma, withTenant, type TenantDb } from "@nova/db";
import { recordAudit } from "../audit/auditService.js";
import { slugify } from "../../lib/slug.js";

export class CustomTableNameConflictError extends Error {}

export interface ColumnDef {
  name: string;
  label: string;
}

export async function listCustomTables(db: TenantDb, tenantId: string) {
  return db.customTable.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } });
}

export async function createCustomTable(
  db: TenantDb,
  params: { tenantId: string; label: string; columns: ColumnDef[]; actorId: string },
) {
  const name = slugify(params.label);
  const existing = await db.customTable.findUnique({ where: { tenantId_name: { tenantId: params.tenantId, name } } });
  if (existing) {
    throw new CustomTableNameConflictError(`A table named "${params.label}" already exists`);
  }

  const table = await db.customTable.create({
    data: { tenantId: params.tenantId, name, label: params.label, columns: params.columns as object },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "custom_table.create",
    after: { tableId: table.id, label: table.label },
  });

  return table;
}

export async function deleteCustomTable(db: TenantDb, params: { tenantId: string; tableId: string; actorId: string }) {
  await db.customTable.findFirstOrThrow({ where: { id: params.tableId, tenantId: params.tenantId } });
  await db.customTable.delete({ where: { id: params.tableId } });
  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "custom_table.delete",
    recordId: params.tableId,
  });
}

export async function listRows(db: TenantDb, params: { tenantId: string; tableId: string }) {
  await db.customTable.findFirstOrThrow({ where: { id: params.tableId, tenantId: params.tenantId } });
  return db.customTableRow.findMany({ where: { tenantId: params.tenantId, tableId: params.tableId }, orderBy: { createdAt: "asc" } });
}

export async function addRow(db: TenantDb, params: { tenantId: string; tableId: string; data: Record<string, unknown>; actorId: string }) {
  await db.customTable.findFirstOrThrow({ where: { id: params.tableId, tenantId: params.tenantId } });
  const row = await db.customTableRow.create({
    data: { tenantId: params.tenantId, tableId: params.tableId, data: params.data as object },
  });
  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "custom_table_row.create",
    recordId: row.id,
  });
  return row;
}

export async function updateRow(
  db: TenantDb,
  params: { tenantId: string; tableId: string; rowId: string; data: Record<string, unknown>; actorId: string },
) {
  await db.customTableRow.findFirstOrThrow({ where: { id: params.rowId, tenantId: params.tenantId, tableId: params.tableId } });
  const row = await db.customTableRow.update({ where: { id: params.rowId }, data: { data: params.data as object } });
  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "custom_table_row.update",
    recordId: row.id,
  });
  return row;
}

export async function deleteRow(db: TenantDb, params: { tenantId: string; tableId: string; rowId: string; actorId: string }) {
  await db.customTableRow.findFirstOrThrow({ where: { id: params.rowId, tenantId: params.tenantId, tableId: params.tableId } });
  await db.customTableRow.delete({ where: { id: params.rowId } });
  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "custom_table_row.delete",
    recordId: params.rowId,
  });
}

/** Same tenant-by-slug pattern as every other /public/ read in this app -
 * no session exists yet, so tenant scoping starts from the slug. Read-only
 * and unauthenticated by design: a HubDB-equivalent table's whole point is
 * to be pulled into a page or an external site without requiring a login,
 * same as a public API key-free data feed. */
export async function getPublicTableRows(tenantSlug: string, tableName: string) {
  const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
  if (!tenant) return null;

  return withTenant(tenant.id, async (db) => {
    const table = await db.customTable.findUnique({ where: { tenantId_name: { tenantId: tenant.id, name: tableName } } });
    if (!table) return null;
    const rows = await db.customTableRow.findMany({ where: { tenantId: tenant.id, tableId: table.id }, orderBy: { createdAt: "asc" } });
    return { table, rows };
  });
}
