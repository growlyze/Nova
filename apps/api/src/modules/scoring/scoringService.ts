import type { TenantDb } from "@nova/db";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { matchesCondition, type ConditionOperator } from "../../lib/conditionMatching.js";

export async function listScoringRules(db: TenantDb, tenantId: string, objectTypeName: string) {
  const objectType = await getObjectTypeByName(db, tenantId, objectTypeName);
  return db.scoringRule.findMany({ where: { tenantId, objectTypeId: objectType.id }, orderBy: { createdAt: "asc" } });
}

export async function createScoringRule(
  db: TenantDb,
  params: {
    tenantId: string;
    objectTypeName: string;
    propertyName: string;
    operator: ConditionOperator;
    value?: string;
    points: number;
  },
) {
  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
  return db.scoringRule.create({
    data: {
      tenantId: params.tenantId,
      objectTypeId: objectType.id,
      propertyName: params.propertyName,
      operator: params.operator,
      value: params.value,
      points: params.points,
    },
  });
}

export async function deleteScoringRule(db: TenantDb, tenantId: string, ruleId: string) {
  await db.scoringRule.deleteMany({ where: { id: ruleId, tenantId } });
}

function scoreFor(properties: Record<string, unknown>, rules: { propertyName: string; operator: string; value: string | null; points: number }[]): number {
  let score = 0;
  for (const rule of rules) {
    const matched = matchesCondition(properties, {
      property: rule.propertyName,
      operator: rule.operator as ConditionOperator,
      value: rule.value ?? undefined,
    });
    if (matched) score += rule.points;
  }
  return score;
}

/**
 * Live-computed, never stored - same philosophy as rollups/reports/the
 * saved-report result. Returns every record of the object type with its
 * current score, highest first - the "lead scoring leaderboard" view.
 */
export async function getLeadScores(db: TenantDb, tenantId: string, objectTypeName: string) {
  const objectType = await getObjectTypeByName(db, tenantId, objectTypeName);
  const [rules, records] = await Promise.all([
    db.scoringRule.findMany({ where: { tenantId, objectTypeId: objectType.id } }),
    db.crmRecord.findMany({ where: { tenantId, objectTypeId: objectType.id } }),
  ]);

  return records
    .map((record) => ({
      recordId: record.id,
      primaryLabel: record.primaryLabel,
      score: scoreFor(record.properties as Record<string, unknown>, rules),
    }))
    .sort((a, b) => b.score - a.score);
}

export async function getLeadScore(db: TenantDb, tenantId: string, objectTypeName: string, recordId: string) {
  const objectType = await getObjectTypeByName(db, tenantId, objectTypeName);
  const [rules, record] = await Promise.all([
    db.scoringRule.findMany({ where: { tenantId, objectTypeId: objectType.id } }),
    db.crmRecord.findFirstOrThrow({ where: { id: recordId, tenantId, objectTypeId: objectType.id } }),
  ]);
  return { recordId: record.id, score: scoreFor(record.properties as Record<string, unknown>, rules) };
}
