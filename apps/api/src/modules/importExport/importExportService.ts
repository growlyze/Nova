import { withTenant, type TenantDb } from "@nova/db";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, ValidationError, UniqueConstraintError } from "../records/recordsService.js";
import { toCsv, parseCsv } from "./csv.js";

export class ImportTooLargeError extends Error {}

const MAX_IMPORT_ROWS = 2000;
const NON_PROPERTY_COLUMNS = new Set(["id", "created_at"]);

export async function exportRecordsCsv(db: TenantDb, tenantId: string, objectTypeName: string): Promise<string> {
  const objectType = await getObjectTypeByName(db, tenantId, objectTypeName);
  const defs = objectType.properties;
  const records = await db.crmRecord.findMany({
    where: { tenantId, objectTypeId: objectType.id },
    orderBy: { createdAt: "asc" },
  });

  const header = ["id", "created_at", ...defs.map((d) => d.name)];
  const rows = records.map((r) => {
    const props = r.properties as Record<string, unknown>;
    return [
      r.id,
      r.createdAt.toISOString(),
      ...defs.map((d) => {
        const value = props[d.name];
        return value === undefined || value === null ? "" : String(value);
      }),
    ];
  });

  return toCsv([header, ...rows]);
}

export interface ImportRowFailure {
  row: number;
  error: string;
}

export interface ImportSummary {
  created: number;
  failed: ImportRowFailure[];
}

/**
 * Deliberately does NOT take a pre-opened `db: TenantDb` the way every other
 * service function does - it opens one `withTenant` transaction PER ROW
 * instead. A CSV import is expected to hit per-row failures (a duplicate
 * email, a missing required field) as routine, not exceptional, and Postgres
 * aborts an entire transaction the instant one statement inside it errors -
 * every row after the first failure would also fail with "current
 * transaction is aborted" if this ran as one big transaction around the
 * whole loop. One transaction per row isolates each row's success/failure
 * from every other row's, at the cost of N round trips instead of 1 - a
 * fine tradeoff at the MAX_IMPORT_ROWS=2000 scale this is capped to.
 */
export async function importRecordsCsv(params: {
  tenantId: string;
  objectTypeName: string;
  actorId: string;
  csvText: string;
}): Promise<ImportSummary> {
  const table = parseCsv(params.csvText);
  if (table.length === 0) return { created: 0, failed: [] };

  const [header, ...dataRows] = table;
  if (dataRows.length > MAX_IMPORT_ROWS) {
    throw new ImportTooLargeError(`Import is limited to ${MAX_IMPORT_ROWS} rows at a time (got ${dataRows.length})`);
  }

  const objectType = await withTenant(params.tenantId, (db) => getObjectTypeByName(db, params.tenantId, params.objectTypeName));
  const defByName = new Map(objectType.properties.map((d) => [d.name, d]));

  const summary: ImportSummary = { created: 0, failed: [] };

  for (let i = 0; i < dataRows.length; i++) {
    const rowValues = dataRows[i];
    const properties: Record<string, unknown> = {};

    header.forEach((column, idx) => {
      if (NON_PROPERTY_COLUMNS.has(column)) return;
      const def = defByName.get(column);
      if (!def) return;
      const raw = rowValues[idx];
      if (raw === undefined || raw === "") return;
      if (def.fieldType === "NUMBER") properties[column] = Number(raw);
      else if (def.fieldType === "BOOLEAN") properties[column] = raw === "true";
      else properties[column] = raw;
    });

    try {
      await withTenant(params.tenantId, (db) =>
        createRecord(db, {
          tenantId: params.tenantId,
          objectTypeId: objectType.id,
          properties,
          actorType: "USER",
          actorId: params.actorId,
        }),
      );
      summary.created += 1;
    } catch (err) {
      const message =
        err instanceof ValidationError || err instanceof UniqueConstraintError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Unknown error";
      // +2: 1-indexed, plus the header row itself, so this matches the line
      // number a human looking at the CSV in a spreadsheet would expect.
      summary.failed.push({ row: i + 2, error: message });
    }
  }

  return summary;
}
