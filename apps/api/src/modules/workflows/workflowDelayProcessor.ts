import { prisma, withTenant, type TenantDb } from "@nova/db";
import { executeActionsFrom, type TriggerContext } from "./workflowEngine.js";
import { appendWorkflowRunSteps } from "./workflowRunsService.js";
import { matchesFilter, type FilterConfig } from "../../lib/conditionMatching.js";

/**
 * Background resumer for the "delay" workflow action (added 2026-12-07, see
 * docs/ARCHITECTURE.md -> "Workflow delay action"). Same `FOR UPDATE SKIP
 * LOCKED` claim-then-process shape as sequencesService.ts's
 * processDueEnrollmentsForTenant - a second API instance's concurrent poller
 * tick simply skips any WorkflowRun row this instance already claimed,
 * rather than double-resuming it.
 */
async function resumeDueWorkflowRunsForTenant(db: TenantDb, tenantId: string, now: Date) {
  const claimed = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "WorkflowRun"
    WHERE "tenantId" = ${tenantId} AND status = 'WAITING' AND "resumeAt" <= ${now}
    ORDER BY "resumeAt" ASC
    FOR UPDATE SKIP LOCKED
  `;
  if (claimed.length === 0) return;

  const due = await db.workflowRun.findMany({
    where: { id: { in: claimed.map((r) => r.id) } },
    include: { workflow: { include: { actions: { orderBy: { order: "asc" } } } } },
  });

  for (const run of due) {
    const objectType = await db.objectTypeDefinition.findUnique({
      where: { tenantId_name: { tenantId, name: run.objectType } },
    });
    const record = await db.crmRecord.findUnique({ where: { id: run.recordId } });

    // The object type or record was deleted while this run was waiting -
    // there's nothing sane to resume into (runAction's targets all assume
    // both exist). Close the run out as FAILED instead of leaving it
    // WAITING forever, which would otherwise have the poller re-claim (and
    // re-fail to resume) it on every tick.
    if (!objectType || !record) {
      await db.workflowRun.update({
        where: { id: run.id },
        data: { status: "FAILED", finishedAt: now, resumeAt: null, resumeActionOrder: null, resumeDepth: null },
      });
      continue;
    }

    // Goal criteria (added 2026-12-09, see docs/ARCHITECTURE.md -> "Workflow
    // goal criteria + re-enrollment"): re-checked here, not just at
    // enrollment, because real time has actually passed while this run sat
    // WAITING - the record may have reached the goal independently of this
    // workflow. `record` is already fetched fresh above for this exact
    // tenant/run, so this reuses it rather than a second fetch.
    if (
      run.workflow.goalCondition &&
      matchesFilter(record.properties as Record<string, unknown>, run.workflow.goalCondition as unknown as FilterConfig)
    ) {
      await db.workflowRun.update({
        where: { id: run.id },
        data: { status: "GOAL_MET", finishedAt: now, resumeAt: null, resumeActionOrder: null, resumeDepth: null },
      });
      continue;
    }

    const ctx: TriggerContext = {
      tenantId,
      objectTypeId: objectType.id,
      recordId: run.recordId,
      actorType: "SYSTEM",
      actorId: "workflow-delay-processor",
    };

    const { steps, pausedAt, resolvedArmIds } = await executeActionsFrom(
      db,
      run.workflow,
      ctx,
      run.resumeDepth ?? 0,
      run.resumeActionOrder ?? -1,
      run.resolvedBranchArmIds as string[],
    );

    await appendWorkflowRunSteps(db, {
      runId: run.id,
      steps,
      waitingAt: pausedAt ? { ...pausedAt, resumeDepth: run.resumeDepth ?? 0 } : undefined,
      resolvedArmIds,
    });
  }
}

/**
 * Entry point for the background processor (see apps/api/src/index.ts) -
 * same per-tenant iteration shape as processAllDueEmailSequences/
 * processSlaRules (no job queue yet, see docs/ROADMAP.md).
 */
export async function processAllDueWorkflowDelays(now: Date = new Date()): Promise<void> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  for (const tenant of tenants) {
    await withTenant(tenant.id, (db) => resumeDueWorkflowRunsForTenant(db, tenant.id, now));
  }
}
