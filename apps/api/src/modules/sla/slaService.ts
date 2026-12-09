import { prisma, withTenant, type TenantDb } from "@nova/db";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { updateRecord } from "../records/recordsService.js";
import { createNotification } from "../notifications/notificationsService.js";
import { matchesCondition, type ConditionOperator } from "../../lib/conditionMatching.js";

export async function listSlaRules(db: TenantDb, tenantId: string, objectTypeName: string) {
  const objectType = await getObjectTypeByName(db, tenantId, objectTypeName);
  return db.slaRule.findMany({ where: { tenantId, objectTypeId: objectType.id }, orderBy: { createdAt: "asc" } });
}

export async function createSlaRule(
  db: TenantDb,
  params: {
    tenantId: string;
    objectTypeName: string;
    name: string;
    conditionProperty: string;
    conditionOperator: ConditionOperator;
    conditionValue?: string;
    thresholdHours: number;
    actionProperty: string;
    actionValue: string;
  },
) {
  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
  return db.slaRule.create({
    data: {
      tenantId: params.tenantId,
      objectTypeId: objectType.id,
      name: params.name,
      conditionProperty: params.conditionProperty,
      conditionOperator: params.conditionOperator,
      conditionValue: params.conditionValue,
      thresholdHours: params.thresholdHours,
      actionProperty: params.actionProperty,
      actionValue: params.actionValue,
    },
  });
}

export async function setSlaRuleActive(db: TenantDb, tenantId: string, ruleId: string, isActive: boolean) {
  await db.slaRule.findFirstOrThrow({ where: { id: ruleId, tenantId } });
  return db.slaRule.update({ where: { id: ruleId }, data: { isActive } });
}

export async function deleteSlaRule(db: TenantDb, tenantId: string, ruleId: string) {
  await db.slaRule.deleteMany({ where: { id: ruleId, tenantId } });
}

export interface SlaStatusEntry {
  ruleId: string;
  name: string;
  thresholdHours: number;
  dueAt: string;
  status: "on_track" | "at_risk" | "overdue";
  actionApplied: boolean;
}

/**
 * HubSpot-parity SLA countdown (added 2026-12-07): computed read-only, not
 * stored - `dueAt` is derived from the record's own `createdAt` + the
 * matching rule's `thresholdHours`, the exact same arithmetic
 * `processSlaRules` already uses to decide when a rule has breached (so the
 * live countdown and the poller's escalation can never disagree about when
 * "overdue" starts). Generic across every object type: a record gets a
 * countdown entry for every currently-matching ACTIVE SlaRule on its object
 * type, with no SLA-specific property or object-type check anywhere - a
 * tenant that configures an SlaRule against "deal" or "company" gets the
 * identical UI for free.
 */
export async function getSlaStatusForRecord(
  db: TenantDb,
  tenantId: string,
  objectTypeId: string,
  record: { createdAt: Date; properties: unknown },
): Promise<SlaStatusEntry[]> {
  const rules = await db.slaRule.findMany({ where: { tenantId, objectTypeId, isActive: true } });
  const props = (record.properties ?? {}) as Record<string, unknown>;
  const now = Date.now();

  return rules
    .filter((rule) =>
      matchesCondition(props, {
        property: rule.conditionProperty,
        operator: rule.conditionOperator as ConditionOperator,
        value: rule.conditionValue ?? undefined,
      }),
    )
    .map((rule) => {
      const totalMs = rule.thresholdHours * 3600_000;
      const dueAtMs = record.createdAt.getTime() + totalMs;
      const remainingMs = dueAtMs - now;
      const actionApplied = String(props[rule.actionProperty] ?? "") === rule.actionValue;

      let status: SlaStatusEntry["status"];
      if (actionApplied || remainingMs <= 0) status = "overdue";
      else if (remainingMs <= totalMs * 0.25) status = "at_risk";
      else status = "on_track";

      return {
        ruleId: rule.id,
        name: rule.name,
        thresholdHours: rule.thresholdHours,
        dueAt: new Date(dueAtMs).toISOString(),
        status,
        actionApplied,
      };
    });
}

/**
 * The periodic poller - same single-instance setInterval pattern as the
 * email sequence processor/webhook delivery poller (see index.ts), the
 * mechanism this app uses in place of a real job queue (docs/ROADMAP.md).
 * Re-scans every active rule's matching records on every run; a rule only
 * acts on a record once, because actionProperty/actionValue doubles as
 * the idempotency check (see schema.prisma's SlaRule doc comment) - so
 * running this too often costs read queries, never duplicate writes.
 */
export async function processSlaRules(): Promise<void> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });

  for (const tenant of tenants) {
    await withTenant(tenant.id, async (db) => {
      const rules = await db.slaRule.findMany({ where: { tenantId: tenant.id, isActive: true } });

      for (const rule of rules) {
        const cutoff = new Date(Date.now() - rule.thresholdHours * 3600_000);
        const candidates = await db.crmRecord.findMany({
          where: { tenantId: tenant.id, objectTypeId: rule.objectTypeId, createdAt: { lt: cutoff } },
        });
        // Notification center (added 2026-12-10): whoever owns the breaching
        // record gets told - "owner" here is just the first FieldType.USER
        // property on this object type, same generic-across-every-type
        // reasoning the condition/action fields above already use. Looked
        // up once per rule, not per record, since it never varies within a
        // rule's own fixed objectTypeId.
        const ownerPropertyDef = await db.propertyDefinition.findFirst({ where: { objectTypeId: rule.objectTypeId, fieldType: "USER" } });
        const ruleObjectType = await db.objectTypeDefinition.findUniqueOrThrow({ where: { id: rule.objectTypeId } });

        for (const record of candidates) {
          const props = record.properties as Record<string, unknown>;

          if (String(props[rule.actionProperty] ?? "") === rule.actionValue) continue; // already breached, already acted on

          const stillMatches = matchesCondition(props, {
            property: rule.conditionProperty,
            operator: rule.conditionOperator as ConditionOperator,
            value: rule.conditionValue ?? undefined,
          });
          if (!stillMatches) continue; // e.g. the ticket closed before breaching - nothing to escalate

          await updateRecord(db, {
            tenantId: tenant.id,
            recordId: record.id,
            properties: { [rule.actionProperty]: rule.actionValue },
            actorType: "SYSTEM",
            actorId: `sla_rule:${rule.id}`,
          });

          const ownerId = ownerPropertyDef ? (props[ownerPropertyDef.name] as string | undefined) : undefined;
          if (ownerId) {
            await createNotification(db, {
              tenantId: tenant.id,
              userId: ownerId,
              type: "sla_breach",
              message: `SLA breached: "${rule.name}" on ${record.primaryLabel ?? "a record"}`,
              linkUrl: `/objects/${ruleObjectType.name}/${record.id}`,
            }).catch(() => {});
          }
        }
      }
    });
  }
}
