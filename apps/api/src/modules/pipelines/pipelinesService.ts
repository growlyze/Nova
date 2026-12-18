import { Prisma, type TenantDb } from "@nova/db";
import type { ActorType } from "@prisma/client";
import { recordAudit } from "../audit/auditService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { updateRecord } from "../records/recordsService.js";
import { convertToBase, listCurrencies } from "../currencies/currenciesService.js";

/** Thrown by moveRecordToStage when the destination stage has
 * `requiredProperties` set and the record is missing one or more of them -
 * see that function's doc comment. */
export class StageRequiredPropertiesError extends Error {
  constructor(public readonly missingLabels: string[]) {
    super(`Missing required properties to move into this stage: ${missingLabels.join(", ")}`);
  }
}

/** Thrown by assertStageAllowsCreate when a record is being created
 * directly into a stage whose `isCreateStage` is false - see that
 * function's doc comment. */
export class StageNotAllowedForCreateError extends Error {
  constructor(public readonly stageName: string) {
    super(`"${stageName}" isn't a valid starting stage - records can't be created directly into it`);
  }
}

/** Same "empty" definition recordsService.ts's isRequired check already
 * uses, reused here so stage-gating and record-creation required-field
 * validation agree on what "missing" means. */
function isEmptyValue(value: unknown): boolean {
  return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
}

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
    /** Required properties / stage-gating (added 2026-12-14) - optional
     * list of property names that must be set before a record can move
     * into this stage. Omitted/empty means no gating. */
    requiredProperties?: string[];
    /** Stage-entry restriction (added 2026-12-15) - whether a record can
     * be CREATED directly into this stage. Defaults to true. */
    isCreateStage?: boolean;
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
      requiredProperties: params.requiredProperties && params.requiredProperties.length > 0 ? params.requiredProperties : undefined,
      isCreateStage: params.isCreateStage ?? true,
    },
  });
}

/** Editing a stage's create-restriction after creation - same narrow
 * single-field setter shape as updateStageRequiredProperties. */
export async function updateStageIsCreateStage(
  db: TenantDb,
  params: { tenantId: string; stageId: string; isCreateStage: boolean },
) {
  const stage = await db.pipelineStage.findFirstOrThrow({
    where: { id: params.stageId, pipeline: { tenantId: params.tenantId } },
  });
  return db.pipelineStage.update({
    where: { id: stage.id },
    data: { isCreateStage: params.isCreateStage },
  });
}

/**
 * Stage-entry restriction (added 2026-12-15, see docs/ARCHITECTURE.md ->
 * "Stage-entry restriction for pipelines") - called from recordsRoutes.ts
 * right before a record is created, only when the payload sets a
 * `stage_id`. A record created with no `stage_id` at all (most object
 * types have no pipeline) never reaches this check. Throws
 * StageNotAllowedForCreateError (mapped to a 400) when the target stage
 * has `isCreateStage: false` - the same "dedicated function enforces the
 * guard, generic createRecord stays open" split moveRecordToStage's
 * required-properties gate already uses.
 */
export async function assertStageAllowsCreate(
  db: TenantDb,
  params: { tenantId: string; objectTypeName: string; stageId: string },
) {
  const stage = await db.pipelineStage.findFirst({
    where: { id: params.stageId, pipeline: { tenantId: params.tenantId, objectType: params.objectTypeName } },
  });
  // A stage_id that doesn't resolve to a real stage on this object type's
  // pipeline isn't this function's problem to diagnose - createRecord's
  // own downstream handling (or simply storing an opaque string, same as
  // any other TEXT property) is unaffected either way.
  if (stage && !stage.isCreateStage) {
    throw new StageNotAllowedForCreateError(stage.name);
  }
}

/** Editing a stage's required-properties list after creation - the only
 * mutable field on a PipelineStage today (name/order/probability/
 * isClosedWon/isClosedLost have no update path either, same as before this
 * feature - adding one for those wasn't in scope here). `null`/`[]` clears
 * the gate entirely. */
export async function updateStageRequiredProperties(
  db: TenantDb,
  params: { tenantId: string; stageId: string; requiredProperties: string[] | null },
) {
  const stage = await db.pipelineStage.findFirstOrThrow({
    where: { id: params.stageId, pipeline: { tenantId: params.tenantId } },
  });
  return db.pipelineStage.update({
    where: { id: stage.id },
    data: {
      requiredProperties:
        params.requiredProperties && params.requiredProperties.length > 0 ? params.requiredProperties : Prisma.JsonNull,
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
 * `dateProperty` instead of by stage - same per-stage record query, same
 * live-computed-not-cached philosophy as every other report in this app.
 * Closed-lost deals are excluded (they don't forecast future revenue);
 * closed-won deals count at their full value (weight 1), not their
 * stage's probability, which would otherwise undercount already-won
 * revenue sitting in a 100%-probability stage.
 *
 * `dateProperty` defaults to `close_date` (unchanged behavior) but accepts
 * any DATE-type Deal property name (added 2026-12-18, see
 * docs/ARCHITECTURE.md -> "Configurable forecast date field"). Grounded in
 * a confirmed-impossible-today HubSpot limitation: HubSpot support staff
 * confirmed on their own community forum that the forecast report can
 * only bucket by close date, with no way to pick another date property -
 * e.g. a "contract start date" or "expected go-live date" a tenant tracks
 * separately from when the deal itself closes.
 */
export async function getForecastReport(
  db: TenantDb,
  params: { tenantId: string; pipelineId: string; valueProperty?: string; dateProperty?: string },
) {
  const pipeline = await db.pipeline.findFirstOrThrow({
    where: { id: params.pipelineId, tenantId: params.tenantId },
    include: { stages: { orderBy: { order: "asc" } } },
  });
  const objectType = await getObjectTypeByName(db, params.tenantId, pipeline.objectType);
  const valueProperty = params.valueProperty ?? "amount";
  const dateProperty = params.dateProperty ?? "close_date";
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
      if (!props[dateProperty]) continue;
      const bucketDate = new Date(String(props[dateProperty]));
      if (Number.isNaN(bucketDate.getTime())) continue;
      const month = `${bucketDate.getUTCFullYear()}-${String(bucketDate.getUTCMonth() + 1).padStart(2, "0")}`;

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
    dateProperty,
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

/** A rep marking a deal "Commit" or "Best case" is the rep's own call that
 * it's very likely to close - the natural "rep-committed" number to
 * compare against the stage-probability model below. "Pipeline"/
 * "Most likely"/unset deals are deliberately excluded - they're not yet a
 * real commitment, same reasoning getForecastByCategoryReport's own
 * category split already encodes. */
const REP_COMMITTED_CATEGORIES = new Set<string>(["commit", "best_case"]);

/**
 * Forecast reconciliation (added 2026-12-18, see docs/ARCHITECTURE.md ->
 * "Forecast reconciliation"). Third item under Phase 2 / Forecasting,
 * grounded in a real HubSpot community-ideas complaint: HubSpot's
 * stage-probability-weighted forecast and its deal-stage/category-based
 * forecast can show two different, disconnected totals for the same
 * pipeline with no way to see WHY they differ - confusing reps and
 * managers about which number is "real".
 *
 * Rather than hiding that gap, this report puts both numbers side by side
 * with the delta between them made explicit: `stageWeightedTotal` (the
 * same stageValue * stage.probability math getForecastReport/
 * getPipelineReport use, closed-won at full weight) vs `repCommittedTotal`
 * (the sum of deals a rep has actually marked "Commit" or "Best case" via
 * `forecast_category` - their own subjective call, independent of what the
 * stage model says). A large positive delta means the model is more
 * optimistic than what reps have actually committed to; a large negative
 * delta means reps have committed to deals the stage model doesn't yet
 * weight that highly. Same open-deals (non-closed-lost) scope as both
 * sibling reports above, and deliberately NOT bucketed by month/date -
 * this is a right-now snapshot comparison, not a trend.
 */
export async function getForecastReconciliationReport(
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

  let dealCount = 0;
  let stageWeightedTotal = 0;
  let repCommittedTotal = 0;

  for (const stage of pipeline.stages) {
    if (stage.isClosedLost) continue;
    const records = await db.crmRecord.findMany({
      where: { tenantId: params.tenantId, objectTypeId: objectType.id, properties: { path: ["stage_id"], equals: stage.id } },
    });
    const weight = stage.isClosedWon ? 1 : stage.probability;

    for (const record of records) {
      const props = record.properties as Record<string, unknown>;
      const raw = props[valueProperty];
      const rawNum = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(rawNum)) continue;
      const num = convertToBase(currencies, rawNum, props.currency as string | undefined);

      dealCount += 1;
      stageWeightedTotal += num * weight;

      const rawCategory = props.forecast_category;
      if (typeof rawCategory === "string" && REP_COMMITTED_CATEGORIES.has(rawCategory)) {
        repCommittedTotal += num;
      }
    }
  }

  return {
    pipelineId: pipeline.id,
    pipelineName: pipeline.name,
    valueProperty,
    dealCount,
    stageWeightedTotal,
    repCommittedTotal,
    delta: stageWeightedTotal - repCommittedTotal,
  };
}

/**
 * Forecast roll-up by owner, scoped to one Team (added 2026-12-18, see
 * docs/ARCHITECTURE.md -> "Forecast roll-up by owner"). Grounded in a real
 * HubSpot community-ideas complaint ("Include Zeros in Forecast Reports"):
 * a rep who currently has zero open pipeline simply doesn't appear in
 * HubSpot's forecast report at all, so a manager can't tell "this rep has
 * nothing in pipeline" apart from "this rep hasn't loaded/synced yet" -
 * both look identical (silence). This report fixes that by listing EVERY
 * member of the given team explicitly, even ones with zero weighted value,
 * with `hasPipeline: false` flagging the zero-pipeline case so it reads as
 * a real, visible status rather than an absence.
 *
 * Same weighted-value math as getForecastReport (stageValue * stage.
 * probability, closed-won at full weight), just grouped by `owner_id`
 * instead of by close-date month, and restricted to deals owned by someone
 * on the given team - a deal owned by a non-member never appears here, this
 * is a team roll-up view, not a tenant-wide one.
 */
export async function getForecastByOwnerReport(
  db: TenantDb,
  params: { tenantId: string; pipelineId: string; teamId: string; valueProperty?: string },
) {
  const pipeline = await db.pipeline.findFirstOrThrow({
    where: { id: params.pipelineId, tenantId: params.tenantId },
    include: { stages: { orderBy: { order: "asc" } } },
  });
  const team = await db.team.findFirstOrThrow({ where: { id: params.teamId, tenantId: params.tenantId } });
  const memberships = await db.teamMembership.findMany({
    where: { tenantId: params.tenantId, teamId: params.teamId },
    select: { userId: true, user: { select: { name: true, email: true } } },
  });

  const objectType = await getObjectTypeByName(db, params.tenantId, pipeline.objectType);
  const valueProperty = params.valueProperty ?? "amount";
  const currencies = await listCurrencies(db, params.tenantId);

  type OwnerBucket = { userId: string; userName: string; totalValue: number; weightedValue: number; count: number };
  const buckets = new Map<string, OwnerBucket>();
  for (const m of memberships) {
    buckets.set(m.userId, { userId: m.userId, userName: m.user.name || m.user.email, totalValue: 0, weightedValue: 0, count: 0 });
  }

  for (const stage of pipeline.stages) {
    if (stage.isClosedLost) continue;
    const records = await db.crmRecord.findMany({
      where: { tenantId: params.tenantId, objectTypeId: objectType.id, properties: { path: ["stage_id"], equals: stage.id } },
    });
    const weight = stage.isClosedWon ? 1 : stage.probability;

    for (const record of records) {
      const props = record.properties as Record<string, unknown>;
      const ownerId = props.owner_id as string | undefined;
      const bucket = ownerId ? buckets.get(ownerId) : undefined;
      if (!bucket) continue; // not owned by anyone on this team - out of scope for a team roll-up

      const raw = props[valueProperty];
      const rawNum = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(rawNum)) continue;
      const num = convertToBase(currencies, rawNum, props.currency as string | undefined);

      bucket.totalValue += num;
      bucket.weightedValue += num * weight;
      bucket.count += 1;
    }
  }

  const owners = Array.from(buckets.values())
    .sort((a, b) => a.userName.localeCompare(b.userName))
    .map((b) => ({ ...b, hasPipeline: b.count > 0 }));

  const teamTotal = owners.reduce(
    (acc, o) => ({ totalValue: acc.totalValue + o.totalValue, weightedValue: acc.weightedValue + o.weightedValue, count: acc.count + o.count }),
    { totalValue: 0, weightedValue: 0, count: 0 },
  );

  return {
    pipelineId: pipeline.id,
    pipelineName: pipeline.name,
    teamId: team.id,
    teamName: team.name,
    valueProperty,
    owners,
    teamTotal,
  };
}

/** One deal's recurring revenue can't stay active forever in this report -
 * caps how many months a single deal with no inactive date set contributes
 * to (36, i.e. 3 years), so one old test/demo deal can't make this report's
 * iteration unbounded. */
const MAX_MRR_MONTHS_PER_DEAL = 36;

function monthIndex(date: Date): number {
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

function monthKeyFromIndex(index: number): string {
  const year = Math.floor(index / 12);
  const month = index - year * 12;
  return `${year}-${String(month + 1).padStart(2, "0")}`;
}

/**
 * MRR/ARR by month (added 2026-12-11, HubSpot Sales Hub Enterprise
 * parity - see seedDefaults.ts's `recurring_revenue_*` Deal properties).
 * Distinct from getForecastReport above, which covers one-off `amount` on
 * OPEN deals weighted by stage probability: this only counts CLOSED-WON
 * deals (recurring revenue that hasn't actually closed isn't real revenue
 * yet) with a `recurring_revenue_amount` set, and a closed-won deal
 * contributes that amount to every month from its `close_date`'s month
 * through either the current month (still active) or the month before its
 * `recurring_revenue_inactive_date` (cancelled/downgraded), whichever is
 * sooner - same "skip, don't guess" posture as the rest of this file: a
 * deal missing `close_date` or `recurring_revenue_amount` contributes
 * nothing rather than being estimated.
 */
export async function getMrrByMonthReport(db: TenantDb, params: { tenantId: string; pipelineId: string }) {
  const pipeline = await db.pipeline.findFirstOrThrow({
    where: { id: params.pipelineId, tenantId: params.tenantId },
    include: { stages: { orderBy: { order: "asc" } } },
  });
  const objectType = await getObjectTypeByName(db, params.tenantId, pipeline.objectType);
  const currencies = await listCurrencies(db, params.tenantId);

  const buckets = new Map<string, { month: string; mrr: number; count: number }>();
  const nowIndex = monthIndex(new Date());

  for (const stage of pipeline.stages) {
    if (!stage.isClosedWon) continue;
    const records = await db.crmRecord.findMany({
      where: { tenantId: params.tenantId, objectTypeId: objectType.id, properties: { path: ["stage_id"], equals: stage.id } },
    });

    for (const record of records) {
      const props = record.properties as Record<string, unknown>;
      const raw = props.recurring_revenue_amount;
      const rawNum = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(rawNum) || rawNum === 0) continue;
      if (!props.close_date) continue;
      const closeDate = new Date(String(props.close_date));
      if (Number.isNaN(closeDate.getTime())) continue;
      const amount = convertToBase(currencies, rawNum, props.currency as string | undefined);

      const startIndex = monthIndex(closeDate);
      let endIndexExclusive = nowIndex + 1; // active through the current month, by default
      if (props.recurring_revenue_inactive_date) {
        const inactiveDate = new Date(String(props.recurring_revenue_inactive_date));
        if (!Number.isNaN(inactiveDate.getTime())) {
          endIndexExclusive = Math.min(endIndexExclusive, monthIndex(inactiveDate));
        }
      }
      endIndexExclusive = Math.min(endIndexExclusive, startIndex + MAX_MRR_MONTHS_PER_DEAL);
      if (endIndexExclusive <= startIndex) continue; // already inactive at or before its own close month

      for (let index = startIndex; index < endIndexExclusive; index++) {
        const key = monthKeyFromIndex(index);
        const bucket = buckets.get(key) ?? { month: key, mrr: 0, count: 0 };
        bucket.mrr += amount;
        bucket.count += 1;
        buckets.set(key, bucket);
      }
    }
  }

  const months = Array.from(buckets.values())
    .map((bucket) => ({ ...bucket, arr: bucket.mrr * 12 }))
    .sort((a, b) => a.month.localeCompare(b.month));

  return { pipelineId: pipeline.id, pipelineName: pipeline.name, months };
}

/**
 * Validates the stage actually belongs to a pipeline for this record's
 * object type before delegating to the generic property-update path - a
 * safety check the plain PATCH /records endpoint doesn't have.
 *
 * Required properties / stage-gating (added 2026-12-14, see
 * docs/ARCHITECTURE.md -> "Required properties per pipeline stage"): if
 * the destination stage has `requiredProperties` set, every one of them
 * must already be non-empty on the record - checked against the record's
 * CURRENT properties merged with whatever `properties` this same call is
 * also setting (so a UI can collect the missing fields and submit them
 * together with the stage move in one request, matching how HubSpot's own
 * stage-gating modal works, instead of forcing a separate edit-then-retry
 * round trip). Throws StageRequiredPropertiesError (mapped to a 400) with
 * the missing properties' labels if anything is still missing after that
 * merge - the move itself does not happen, the record is left exactly as
 * it was.
 */
export async function moveRecordToStage(
  db: TenantDb,
  params: {
    tenantId: string;
    objectTypeName: string;
    recordId: string;
    stageId: string;
    properties?: Record<string, unknown>;
    actorType: ActorType;
    actorId: string;
  },
) {
  const stage = await db.pipelineStage.findFirstOrThrow({
    where: { id: params.stageId, pipeline: { tenantId: params.tenantId, objectType: params.objectTypeName } },
    include: { pipeline: true },
  });

  const requiredProperties = (stage.requiredProperties as string[] | null) ?? [];
  if (requiredProperties.length > 0) {
    const record = await db.crmRecord.findFirstOrThrow({ where: { id: params.recordId, tenantId: params.tenantId } });
    const merged = { ...(record.properties as Record<string, unknown>), ...(params.properties ?? {}) };
    const missing = requiredProperties.filter((name) => isEmptyValue(merged[name]));
    if (missing.length > 0) {
      const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
      const labelByName = new Map(objectType.properties.map((p) => [p.name, p.label]));
      throw new StageRequiredPropertiesError(missing.map((name) => labelByName.get(name) ?? name));
    }
  }

  return updateRecord(db, {
    tenantId: params.tenantId,
    recordId: params.recordId,
    properties: { ...(params.properties ?? {}), pipeline_id: stage.pipelineId, stage_id: stage.id },
    actorType: params.actorType,
    actorId: params.actorId,
  });
}
