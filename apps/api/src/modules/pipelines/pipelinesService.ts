import type { TenantDb } from "@nova/db";
import type { ActorType } from "@prisma/client";
import { recordAudit } from "../audit/auditService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { updateRecord } from "../records/recordsService.js";
import { convertToBase, listCurrencies } from "../currencies/currenciesService.js";

/**
 * Pipeline stage is just a regular property ("stage_id") on the record, like
 * any custom property - no special CrmRecord column. Creating a pipeline for
 * an object type seeds "pipeline_id"/"stage_id" PropertyDefinitions (if they
 * don't already exist) so every existing validation/audit path covers stage
 * changes for free.
 */
async function ensurePipelineProperties(db: TenantDb, tenantId: string, objectTypeId: string) {
  for (const [name, label] of [
    ["pipeline_id", "Pipeline"],
    ["stage_id", "Stage"],
  ] as const) {
    const existing = await db.propertyDefinition.findUnique({
      where: { objectTypeId_name: { objectTypeId, name } },
    });
    if (!existing) {
      await db.propertyDefinition.create({
        data: { tenantId, objectTypeId, name, label, fieldType: "TEXT" },
      });
    }
  }
}

export async function createPipeline(
  db: TenantDb,
  params: { tenantId: string; objectTypeName: string; name: string; isDefault?: boolean; actorType: ActorType; actorId: string },
) {
  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
  await ensurePipelineProperties(db, params.tenantId, objectType.id);

  const pipeline = await db.pipeline.create({
    data: {
      tenantId: params.tenantId,
      objectType: params.objectTypeName,
      name: params.name,
      isDefault: params.isDefault ?? false,
    },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "pipeline.create",
    recordId: pipeline.id,
    after: { name: params.name, objectType: params.objectTypeName },
  });

  return pipeline;
}

export async function addStage(
  db: TenantDb,
  params: {
    tenantId: string;
    pipelineId: string;
    name: string;
    order: number;
    probability?: number;
    isClosedWon?: boolean;
    isClosedLost?: boolean;
  },
) {
  return db.pipelineStage.create({
    data: {
      pipelineId: params.pipelineId,
      name: params.name,
      order: params.order,
      probability: params.probability ?? 0,
      isClosedWon: params.isClosedWon ?? false,
      isClosedLost: params.isClosedLost ?? false,
    },
  });
}

export async function listPipelines(db: TenantDb, tenantId: string, objectTypeName?: string) {
  return db.pipeline.findMany({
    where: { tenantId, ...(objectTypeName ? { objectType: objectTypeName } : {}) },
    include: { stages: { orderBy: { order: "asc" } } },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * Live-computed pipeline report: per-stage record count, summed value of a
 * numeric property (defaults to "amount"), and that sum weighted by the
 * stage's `probability` - the field every stage has carried since pipelines
 * shipped, but that nothing actually read until this. Computed on demand
 * from the real records, same "never a stale cached counter" philosophy as
 * rollups (see rollupsService.ts) - correct under concurrent writes at the
 * cost of a query per stage, acceptable at CRM-dashboard scale.
 *
 * Multi-currency (added 2026-12-10): each record's own `currency` property
 * is converted to the tenant's base currency (currenciesService.ts) before
 * being added to any total - summing raw numbers across different
 * currencies would otherwise produce a meaningless figure. The caller
 * fetches `GET /currencies/base` separately to label the result; this
 * report itself returns plain numbers, always already in that currency.
 */
export async function getPipelineReport(
  db: TenantDb,
  params: { tenantId: string; pipelineId: string; valueProperty?: string },
) {
  const pipeline = await db.pipeline.findFirstOrThrow({
    where: { id: params.pipelineId, tenantId: params.tenantId },
    include: { stages: { orderBy: { order: "asc" } } },
  });
  const objectType = await getObjectTypeByName(db, params.tenantId, pipeline.objectType);
  const valueProperty = params.valueProperty ?? "amount";
  // Fetched once for the whole report, not once per record - see
  // currenciesService.ts's convertToBase. A record with no `currency`
  // property (every object type except deal, and every deal created
  // before this feature) converts as a no-op.
  const currencies = await listCurrencies(db, params.tenantId);

  const stages = [];
  let totalCount = 0;
  let totalValue = 0;
  let totalWeightedValue = 0;

  for (const stage of pipeline.stages) {
    const records = await db.crmRecord.findMany({
      where: {
        tenantId: params.tenantId,
        objectTypeId: objectType.id,
        properties: { path: ["stage_id"], equals: stage.id },
      },
    });

    let stageValue = 0;
    for (const record of records) {
      const props = record.properties as Record<string, unknown>;
      const raw = props[valueProperty];
      const num = typeof raw === "number" ? raw : Number(raw);
      if (Number.isFinite(num)) stageValue += convertToBase(currencies, num, props.currency as string | undefined);
    }
    const weightedValue = stageValue * stage.probability;

    stages.push({
      stageId: stage.id,
      name: stage.name,
      count: records.length,
      totalValue: stageValue,
      weightedValue,
      probability: stage.probability,
      isClosedWon: stage.isClosedWon,
      isClosedLost: stage.isClosedLost,
    });

    totalCount += records.length;
    totalValue += stageValue;
    totalWeightedValue += weightedValue;
  }

  return {
    pipelineId: pipeline.id,
    pipelineName: pipeline.name,
    valueProperty,
    stages,
    totalCount,
    totalValue,
    totalWeightedValue,
  };
}

/**
 * Deal forecasting: the same weighted-value math getPipelineReport already
 * does (stageValue * stage.probability), just bucketed by month-of-
 * close_date instead of by stage - same per-stage record query, same
 * live-computed-not-cached philosophy as every other report in this app.
 * Closed-lost deals are excluded (they don't forecast future revenue);
 * closed-won deals count at their full value (weight 1), not their
 * stage's probability, which would otherwise undercount already-won
 * revenue sitting in a 100%-probability stage.
 */
export async function getForecastReport(
  db: TenantDb,
  params: { tenantId: string; pipelineId: string; valueProperty?: string },
) {
  const pipeline = await db.pipeline.findFirstOrThrow({
    where: { id: params.pipelineId, tenantId: params.tenantId },
    include: { stages: { orderBy: { order: "asc" } } },
  });
  const objectType = await getObjectTypeByName(db, params.tenantId, pipeline.objectType);
  const valueProperty = params.valueProperty ?? "amount";
  const currencies = await listCurrencies(db, params.tenantId);

  const buckets = new Map<string, { month: string; totalValue: number; weightedValue: number; count: number }>();

  for (const stage of pipeline.stages) {
    if (stage.isClosedLost) continue;
    const records = await db.crmRecord.findMany({
      where: { tenantId: params.tenantId, objectTypeId: objectType.id, properties: { path: ["stage_id"], equals: stage.id } },
    });
    const weight = stage.isClosedWon ? 1 : stage.probability;

    for (const record of records) {
      const props = record.properties as Record<string, unknown>;
      if (!props.close_date) continue;
      const closeDate = new Date(String(props.close_date));
      if (Number.isNaN(closeDate.getTime())) continue;
      const month = `${closeDate.getUTCFullYear()}-${String(closeDate.getUTCMonth() + 1).padStart(2, "0")}`;

      const raw = props[valueProperty];
      const rawNum = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(rawNum)) continue;
      const num = convertToBase(currencies, rawNum, props.currency as string | undefined);

      const bucket = buckets.get(month) ?? { month, totalValue: 0, weightedValue: 0, count: 0 };
      bucket.totalValue += num;
      bucket.weightedValue += num * weight;
      bucket.count += 1;
      buckets.set(month, bucket);
    }
  }

  return {
    pipelineId: pipeline.id,
    pipelineName: pipeline.name,
    valueProperty,
    months: Array.from(buckets.values()).sort((a, b) => a.month.localeCompare(b.month)),
  };
}

const FORECAST_CATEGORIES = ["pipeline", "best_case", "most_likely", "commit"] as const;
const UNSET_FORECAST_CATEGORY = "not_set";

/**
 * Forecast-by-category breakdown: a second, orthogonal view of the same
 * open (non-closed-lost) deals getForecastReport covers, grouped by the
 * rep-set `forecast_category` property (see seedDefaults.ts) instead of by
 * close-date month. Deliberately NOT derived from stage `probability` -
 * a rep can mark a deal "Commit" independent of what its stage's weighted
 * probability says, which is the entire point of having both. A deal with
 * no `forecast_category` set (every deal created before this feature, or
 * any tenant that never uses it) buckets into "not_set" rather than being
 * guessed into one of the four real categories - same "skip, don't guess"
 * posture evaluateTriggersForRecord takes for a null recordId.
 *
 * No auto-set-on-stage-change hook exists (would need a new workflow
 * trigger for stage transitions, which nothing in workflowEngine.ts has
 * today - see the research that preceded this function) - left as a
 * manually-set property for this first pass, same as `priority`/
 * `deal_type` today.
 */
export async function getForecastByCategoryReport(
  db: TenantDb,
  params: { tenantId: string; pipelineId: string; valueProperty?: string },
) {
  const pipeline = await db.pipeline.findFirstOrThrow({
    where: { id: params.pipelineId, tenantId: params.tenantId },
    include: { stages: { orderBy: { order: "asc" } } },
  });
  const objectType = await getObjectTypeByName(db, params.tenantId, pipeline.objectType);
  const valueProperty = params.valueProperty ?? "amount";
  const currencies = await listCurrencies(db, params.tenantId);

  const buckets = new Map<string, { category: string; totalValue: number; count: number }>();

  for (const stage of pipeline.stages) {
    if (stage.isClosedLost) continue;
    const records = await db.crmRecord.findMany({
      where: { tenantId: params.tenantId, objectTypeId: objectType.id, properties: { path: ["stage_id"], equals: stage.id } },
    });

    for (const record of records) {
      const props = record.properties as Record<string, unknown>;
      const rawCategory = props.forecast_category;
      const category =
        typeof rawCategory === "string" && (FORECAST_CATEGORIES as readonly string[]).includes(rawCategory)
          ? rawCategory
          : UNSET_FORECAST_CATEGORY;

      const raw = props[valueProperty];
      const rawNum = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(rawNum)) continue;
      const num = convertToBase(currencies, rawNum, props.currency as string | undefined);

      const bucket = buckets.get(category) ?? { category, totalValue: 0, count: 0 };
      bucket.totalValue += num;
      bucket.count += 1;
      buckets.set(category, bucket);
    }
  }

  // The four real categories always appear (even at zero) so a rep sees
  // the full picklist; "not_set" only shows up once something actually
  // lands there, so a tenant that always categorizes its deals never sees
  // a noise row.
  const categories = [...FORECAST_CATEGORIES, UNSET_FORECAST_CATEGORY]
    .map((category) => buckets.get(category) ?? { category, totalValue: 0, count: 0 })
    .filter((bucket) => bucket.category !== UNSET_FORECAST_CATEGORY || bucket.count > 0);

  return {
    pipelineId: pipeline.id,
    pipelineName: pipeline.name,
    valueProperty,
    categories,
  };
}

/** Validates the stage actually belongs to a pipeline for this record's
 * object type before delegating to the generic property-update path - a
 * safety check the plain PATCH /records endpoint doesn't have. */
export async function moveRecordToStage(
  db: TenantDb,
  params: {
    tenantId: string;
    objectTypeName: string;
    recordId: string;
    stageId: string;
    actorType: ActorType;
    actorId: string;
  },
) {
  const stage = await db.pipelineStage.findFirstOrThrow({
    where: { id: params.stageId, pipeline: { tenantId: params.tenantId, objectType: params.objectTypeName } },
    include: { pipeline: true },
  });

  return updateRecord(db, {
    tenantId: params.tenantId,
    recordId: params.recordId,
    properties: { pipeline_id: stage.pipelineId, stage_id: stage.id },
    actorType: params.actorType,
    actorId: params.actorId,
  });
}
