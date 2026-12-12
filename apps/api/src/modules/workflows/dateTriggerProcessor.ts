import { prisma, withTenant, type TenantDb } from "@nova/db";
import { executeActionsFrom, type TriggerContext } from "./workflowEngine.js";
import { recordWorkflowRun } from "./workflowRunsService.js";
import { matchesFilter, type FilterConfig } from "../../lib/conditionMatching.js";

/**
 * Background poller for the "date_reached" workflow trigger (added
 * 2026-12-12, see docs/ARCHITECTURE.md -> "Workflow date-based/recurring
 * triggers") - HubSpot's "X days before/on/after a date property" trigger
 * family, used heavily for renewal/anniversary/follow-up reminders. The
 * only trigger type this app has that isn't fired synchronously from a
 * mutation (record_created/property_changed/...) - nothing calls
 * evaluateTriggers for it, so this is its only entry point.
 *
 * Unlike the mutation triggers, evaluateTriggers' own workflow lookup
 * (`{triggerObjectType, triggerEvent, isActive}`) isn't reused here: that
 * path re-scans every matching workflow per call, which would be wasteful
 * and redundant from inside a loop already iterating one workflow at a
 * time. Instead this calls executeActionsFrom/recordWorkflowRun directly,
 * same as workflowDelayProcessor.ts's resumer.
 */
interface DateTriggerConfig {
  propertyName?: string;
  /** Negative = before the date, positive = after, 0 = on the day. */
  offsetDays?: number;
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function parseDateOnly(value: unknown): Date | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : startOfUtcDay(parsed);
}

async function processDateTriggersForTenant(db: TenantDb, tenantId: string, now: Date) {
  const workflows = await db.workflowDefinition.findMany({
    where: { tenantId, triggerEvent: "date_reached", isActive: true },
    include: { actions: { orderBy: { order: "asc" } } },
  });
  if (workflows.length === 0) return;

  const today = startOfUtcDay(now);

  for (const workflow of workflows) {
    const config = (workflow.triggerConfig ?? {}) as DateTriggerConfig;
    if (!config.propertyName) continue;
    const offsetDays = config.offsetDays ?? 0;

    const objectType = await db.objectTypeDefinition.findUnique({
      where: { tenantId_name: { tenantId, name: workflow.triggerObjectType } },
    });
    if (!objectType) continue;

    const records = await db.crmRecord.findMany({ where: { tenantId, objectTypeId: objectType.id } });

    for (const record of records) {
      const properties = record.properties as Record<string, unknown>;
      const target = parseDateOnly(properties[config.propertyName]);
      if (!target) continue;

      const fireDate = new Date(target);
      fireDate.setUTCDate(fireDate.getUTCDate() + offsetDays);
      if (fireDate.getTime() !== today.getTime()) continue;

      // Same re-enrollment semantics as evaluateTriggers, checked first -
      // allowReenrollment: false means "only once per record, ever,"
      // regardless of day.
      if (!workflow.allowReenrollment) {
        const everFired = await db.workflowRun.findFirst({
          where: { tenantId, workflowId: workflow.id, recordId: record.id },
          select: { id: true },
        });
        if (everFired) continue;
      } else {
        // A day-granularity match stays true for this entire calendar day,
        // so a poller that ticks more than once a day (or that restarts)
        // must not re-fire for the same day - exactly one run per
        // record/workflow/day. A later year's recurrence still fires
        // normally, since "today" has moved on by then.
        const firedToday = await db.workflowRun.findFirst({
          where: { tenantId, workflowId: workflow.id, recordId: record.id, startedAt: { gte: today } },
          select: { id: true },
        });
        if (firedToday) continue;
      }

      if (workflow.goalCondition && matchesFilter(properties, workflow.goalCondition as unknown as FilterConfig)) {
        await recordWorkflowRun(db, {
          tenantId,
          workflowId: workflow.id,
          objectType: objectType.name,
          recordId: record.id,
          steps: [],
          goalMet: true,
        });
        continue;
      }

      const ctx: TriggerContext = {
        tenantId,
        objectTypeId: objectType.id,
        recordId: record.id,
        after: properties,
        actorType: "SYSTEM",
        actorId: "date-trigger-processor",
      };

      const { steps, pausedAt, resolvedArmIds } = await executeActionsFrom(db, workflow, ctx, 0, -1);

      await recordWorkflowRun(db, {
        tenantId,
        workflowId: workflow.id,
        objectType: objectType.name,
        recordId: record.id,
        steps,
        waitingAt: pausedAt ? { ...pausedAt, resumeDepth: 0 } : undefined,
        resolvedArmIds,
      });
    }
  }
}

/**
 * Entry point for the background processor (see apps/api/src/index.ts) -
 * same per-tenant iteration shape as processAllDueWorkflowDelays/
 * processSlaRules (no job queue yet, see docs/ROADMAP.md). Day-granularity
 * on purpose - unlike every other poller in this codebase, there's no
 * "due at this exact minute" state to miss, so an hourly tick (comfortably
 * more often than once a day) is just belt-and-suspenders against a single
 * tick landing right at a UTC day boundary.
 */
export async function processAllDueDateTriggers(now: Date = new Date()): Promise<void> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  for (const tenant of tenants) {
    await withTenant(tenant.id, (db) => processDateTriggersForTenant(db, tenant.id, now));
  }
}
