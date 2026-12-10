import type { TenantDb } from "@nova/db";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { listRecords, type RecordViewer } from "../records/recordsService.js";
import { convertToBase, listCurrencies } from "../currencies/currenciesService.js";

export type GoalMetric =
  | "deals_closed_count"
  | "deals_closed_revenue"
  | "new_contacts_count"
  | "calls_logged_count"
  | "tasks_completed_count";

async function getClosedWonStageIds(db: TenantDb, tenantId: string): Promise<string[]> {
  const stages = await db.pipelineStage.findMany({
    where: { isClosedWon: true, pipeline: { tenantId, objectType: "deal" } },
    select: { id: true },
  });
  return stages.map((s) => s.id);
}

function inPeriod(dateValue: unknown, periodStart: Date, periodEnd: Date): boolean {
  if (!dateValue) return false;
  const d = new Date(String(dateValue));
  if (Number.isNaN(d.getTime())) return false;
  return d >= periodStart && d <= periodEnd;
}

/**
 * Each metric is computed fresh from the real records on every call - same
 * "never a stale cached counter" philosophy as rollups/forecast/lead
 * scoring elsewhere in this app (see docs/ARCHITECTURE.md -> "Goals").
 * `userId` undefined means a company-wide goal: sum/count across every
 * record in the tenant regardless of who created/was assigned it.
 */
async function computeMetricValue(
  db: TenantDb,
  tenantId: string,
  metric: GoalMetric,
  userId: string | undefined,
  periodStart: Date,
  periodEnd: Date,
): Promise<number> {
  switch (metric) {
    case "deals_closed_count":
    case "deals_closed_revenue": {
      const dealType = await getObjectTypeByName(db, tenantId, "deal");
      const closedWonStageIds = new Set(await getClosedWonStageIds(db, tenantId));
      const deals = await db.crmRecord.findMany({
        where: { tenantId, objectTypeId: dealType.id, ...(userId ? { createdBy: userId } : {}) },
      });
      const currencies = metric === "deals_closed_revenue" ? await listCurrencies(db, tenantId) : [];

      let count = 0;
      let revenue = 0;
      for (const deal of deals) {
        const props = deal.properties as Record<string, unknown>;
        if (!closedWonStageIds.has(String(props.stage_id ?? ""))) continue;
        if (!inPeriod(props.close_date, periodStart, periodEnd)) continue;
        count += 1;
        if (metric === "deals_closed_revenue") {
          const raw = props.amount;
          const num = typeof raw === "number" ? raw : Number(raw);
          if (Number.isFinite(num)) revenue += convertToBase(currencies, num, props.currency as string | undefined);
        }
      }
      return metric === "deals_closed_count" ? count : revenue;
    }
    case "new_contacts_count": {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const contacts = await db.crmRecord.findMany({
        where: {
          tenantId,
          objectTypeId: contactType.id,
          ...(userId ? { createdBy: userId } : {}),
          createdAt: { gte: periodStart, lte: periodEnd },
        },
        select: { id: true },
      });
      return contacts.length;
    }
    case "calls_logged_count": {
      return db.callActivity.count({
        where: {
          tenantId,
          ...(userId ? { createdBy: userId } : {}),
          createdAt: { gte: periodStart, lte: periodEnd },
        },
      });
    }
    case "tasks_completed_count": {
      const taskType = await getObjectTypeByName(db, tenantId, "task");
      const tasks = await db.crmRecord.findMany({
        where: {
          tenantId,
          objectTypeId: taskType.id,
          ...(userId ? { properties: { path: ["assigned_to_user_id"], equals: userId } } : {}),
        },
      });
      let count = 0;
      for (const task of tasks) {
        const props = task.properties as Record<string, unknown>;
        if (props.status !== "completed") continue;
        // No dedicated "completed at" timestamp exists on `task` - updatedAt
        // is the closest proxy available (a known approximation: any later
        // edit to an already-completed task would also count as "just
        // completed"; acceptable at this app's scale, flagged here rather
        // than silently assumed correct).
        if (!inPeriod(task.updatedAt, periodStart, periodEnd)) continue;
        count += 1;
      }
      return count;
    }
    default:
      return 0;
  }
}

export interface GoalWithProgress {
  id: string;
  name: string;
  metric: GoalMetric;
  targetValue: number;
  periodStart: string;
  periodEnd: string;
  assignedUserId: string | null;
  currentValue: number;
  progressPercent: number;
}

export async function listGoalsWithProgress(
  db: TenantDb,
  tenantId: string,
  viewer: RecordViewer,
  options?: { forUserId?: string },
): Promise<GoalWithProgress[]> {
  const goalType = await getObjectTypeByName(db, tenantId, "goal");
  const goals = await listRecords(db, { tenantId, objectTypeId: goalType.id, viewer, take: 1000 });

  const filtered = options?.forUserId
    ? goals.filter((g) => (g.properties as Record<string, unknown>).assigned_user_id === options.forUserId)
    : goals;

  const results: GoalWithProgress[] = [];
  for (const goal of filtered) {
    const props = goal.properties as Record<string, unknown>;
    const metric = props.metric as GoalMetric;
    const targetValue = Number(props.target_value ?? 0);
    const periodStart = new Date(String(props.period_start));
    const periodEnd = new Date(String(props.period_end));
    const assignedUserId = (props.assigned_user_id as string | undefined) || null;

    const currentValue =
      Number.isNaN(periodStart.getTime()) || Number.isNaN(periodEnd.getTime())
        ? 0
        : await computeMetricValue(db, tenantId, metric, assignedUserId ?? undefined, periodStart, periodEnd);

    results.push({
      id: goal.id,
      name: String(props.name ?? ""),
      metric,
      targetValue,
      periodStart: String(props.period_start ?? ""),
      periodEnd: String(props.period_end ?? ""),
      assignedUserId,
      currentValue,
      progressPercent: targetValue > 0 ? Math.min(100, Math.round((currentValue / targetValue) * 100)) : 0,
    });
  }

  return results;
}
