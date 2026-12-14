import type { TenantDb } from "@nova/db";
import type { WorkflowRunStatus, WorkflowRunStepStatus } from "@prisma/client";
import type { FilterCondition } from "../../lib/conditionMatching.js";

export interface WorkflowRunStepInput {
  actionId: string | null;
  actionType: string;
  order: number;
  status: WorkflowRunStepStatus;
  summary: string;
  errorMessage?: string;
}

/**
 * Plain-language description of what an action did (or attempted to do),
 * from its own config - used both for a RAN step and a FAILED one (the
 * action's intent is the same either way; status + errorMessage carry the
 * outcome). Deliberately mirrors WorkflowBuilder.tsx's describeConfig, but
 * kept as its own copy rather than shared - that one renders live
 * `WorkflowActionDto.config` for the builder canvas, this one renders a
 * step's config exactly as it was at run time, for a different audience
 * (what happened, not what's configured).
 */
export function summarizeStepAction(actionType: string, config: Record<string, unknown>): string {
  switch (actionType) {
    case "update_property":
      return `Set "${config.propertyName}" to "${String(config.value)}"`;
    case "create_record":
      return `Created a new "${config.objectTypeName}" record`;
    case "create_association":
      return `Linked to a "${config.toObjectType}" record as "${config.label}"`;
    case "send_email":
      return `Sent an email: "${config.subject}"`;
    case "call_webhook":
      return `Called webhook ${config.url}`;
    case "run_code":
      return "Ran custom code";
    case "send_slack_message":
      return "Sent a Slack message";
    case "branch":
      return "Evaluated branch paths";
    case "enroll_in_sequence":
      return `Enrolled in sequence "${config.sequenceName ?? config.sequenceId}"`;
    default:
      return actionType;
  }
}

/** Plain-language reason a step was skipped, from the action's own if/then
 * gate (see actionConditionMatches in workflowEngine.ts) - null condition
 * never reaches here (an action with no condition always runs). */
export function summarizeSkipReason(condition: FilterCondition): string {
  const value = condition.value !== undefined && condition.value !== null ? ` "${String(condition.value)}"` : "";
  return `Skipped - condition not met (${condition.property} ${condition.operator}${value})`;
}

function computeRunStatus(steps: { status: WorkflowRunStepStatus }[]): WorkflowRunStatus {
  const ran = steps.filter((s) => s.status === "RAN").length;
  const failed = steps.filter((s) => s.status === "FAILED").length;
  if (failed > 0 && ran > 0) return "PARTIAL_FAILURE";
  if (failed > 0) return "FAILED";
  if (ran > 0) return "SUCCESS";
  return "SKIPPED"; // every step skipped, or the workflow has no actions
}

/** Where a run paused on a "delay" action - see docs/ARCHITECTURE.md ->
 * "Workflow delay action". resumeActionOrder is the paused delay action's
 * own WorkflowAction.order (resuming runs actions with order > this);
 * resumeDepth is the trigger-cascade depth to resume with (see
 * workflowEngine.ts's MAX_TRIGGER_DEPTH). */
export interface WorkflowRunPauseInput {
  resumeAt: Date;
  resumeActionOrder: number;
  resumeDepth: number;
}

/**
 * Writes one WorkflowRun + its WorkflowRunStep rows, ADDITIVELY alongside
 * (not instead of) the AuditLog rows evaluateTriggers already writes for
 * every action - see docs/ARCHITECTURE.md -> "Workflow execution
 * transparency". Called once per matched workflow, after its action loop
 * has either finished or hit a "delay" action (`waitingAt` set) - in the
 * delay case, status is WAITING, finishedAt stays null, and
 * workflowDelayProcessor.ts's poller later calls appendWorkflowRunSteps to
 * continue this same run rather than creating a new one.
 */
export async function recordWorkflowRun(
  db: TenantDb,
  params: {
    tenantId: string;
    workflowId: string;
    objectType: string;
    recordId: string;
    steps: WorkflowRunStepInput[];
    waitingAt?: WorkflowRunPauseInput;
    /** Goal criteria (added 2026-12-09) - the record already matched the
     * workflow's goal at enrollment, before any action ran. Takes
     * precedence over waitingAt/computeRunStatus (mutually exclusive in
     * practice - evaluateTriggers never sets both). */
    goalMet?: boolean;
    /** Multi-path branching (added 2026-12-10) - every branch arm id
     * resolved so far in this run, from executeActionsFrom's own return
     * value. Persisted unconditionally (not just while WAITING) so a
     * finished run's history still shows which paths it took. */
    resolvedArmIds?: string[];
  },
) {
  await db.workflowRun.create({
    data: {
      tenantId: params.tenantId,
      workflowId: params.workflowId,
      objectType: params.objectType,
      recordId: params.recordId,
      status: params.goalMet ? "GOAL_MET" : params.waitingAt ? "WAITING" : computeRunStatus(params.steps),
      finishedAt: params.goalMet || !params.waitingAt ? new Date() : null,
      resumeAt: params.waitingAt?.resumeAt ?? null,
      resumeActionOrder: params.waitingAt?.resumeActionOrder ?? null,
      resumeDepth: params.waitingAt?.resumeDepth ?? null,
      resolvedBranchArmIds: params.resolvedArmIds ?? [],
      steps: {
        create: params.steps.map((s) => ({
          actionId: s.actionId,
          actionType: s.actionType,
          order: s.order,
          status: s.status,
          summary: s.summary,
          errorMessage: s.errorMessage,
        })),
      },
    },
  });
}

/**
 * Continues an already-WAITING run (see recordWorkflowRun above) with the
 * next batch of executed steps - called only from
 * workflowDelayProcessor.ts's poller. If `waitingAt` is set again (a second
 * "delay" action was hit), the run stays WAITING at the new resume point;
 * otherwise this closes the run out, computing its final status from EVERY
 * step across both the original run and every resume batch (fetched fresh
 * from the DB, not just the steps passed here).
 */
export async function appendWorkflowRunSteps(
  db: TenantDb,
  params: {
    runId: string;
    steps: WorkflowRunStepInput[];
    waitingAt?: WorkflowRunPauseInput;
    /** Multi-path branching (added 2026-12-10) - see recordWorkflowRun's
     * own doc comment; persisted here too since a resume batch can resolve
     * further branch actions after the original pause. */
    resolvedArmIds?: string[];
  },
) {
  if (params.steps.length > 0) {
    await db.workflowRunStep.createMany({
      data: params.steps.map((s) => ({
        runId: params.runId,
        actionId: s.actionId,
        actionType: s.actionType,
        order: s.order,
        status: s.status,
        summary: s.summary,
        errorMessage: s.errorMessage,
      })),
    });
  }

  if (params.waitingAt) {
    await db.workflowRun.update({
      where: { id: params.runId },
      data: {
        resumeAt: params.waitingAt.resumeAt,
        resumeActionOrder: params.waitingAt.resumeActionOrder,
        resumeDepth: params.waitingAt.resumeDepth,
        ...(params.resolvedArmIds ? { resolvedBranchArmIds: params.resolvedArmIds } : {}),
      },
    });
    return;
  }

  const allSteps = await db.workflowRunStep.findMany({ where: { runId: params.runId }, select: { status: true } });
  await db.workflowRun.update({
    where: { id: params.runId },
    data: {
      status: computeRunStatus(allSteps),
      finishedAt: new Date(),
      resumeAt: null,
      resumeActionOrder: null,
      resumeDepth: null,
      ...(params.resolvedArmIds ? { resolvedBranchArmIds: params.resolvedArmIds } : {}),
    },
  });
}

/** Most-recent-first, paginated by offset - a workflow's run history is
 * expected to stay in the hundreds/low thousands even for a busy tenant, so
 * offset pagination (simple, matches every other paginated list in this
 * codebase) is fine; cursor-based paging would only pay for itself at a
 * scale this feature doesn't need yet. */
export async function listWorkflowRuns(
  db: TenantDb,
  params: { tenantId: string; workflowId: string; limit?: number; offset?: number },
) {
  const limit = Math.min(params.limit ?? 25, 100);
  const offset = params.offset ?? 0;

  const [runs, total] = await Promise.all([
    db.workflowRun.findMany({
      where: { tenantId: params.tenantId, workflowId: params.workflowId },
      orderBy: { startedAt: "desc" },
      take: limit,
      skip: offset,
      include: { _count: { select: { steps: true } } },
    }),
    db.workflowRun.count({ where: { tenantId: params.tenantId, workflowId: params.workflowId } }),
  ]);

  const recordIds = [...new Set(runs.map((r) => r.recordId))];
  const records = recordIds.length
    ? await db.crmRecord.findMany({ where: { id: { in: recordIds } }, select: { id: true, primaryLabel: true } })
    : [];
  const labelByRecordId = new Map(records.map((r) => [r.id, r.primaryLabel]));

  return {
    runs: runs.map((r) => ({
      id: r.id,
      objectType: r.objectType,
      recordId: r.recordId,
      // null ONLY when the record has since been deleted - WorkflowRun keeps
      // no FK to CrmRecord on purpose (see schema.prisma), so history
      // survives record deletion; the UI falls back to "Deleted record" for
      // that case. A record that still exists but has no computed
      // primaryLabel yet must NOT collapse into the same null - `has()`
      // (existence) is checked separately from the label value itself, or a
      // perfectly fine record gets mislabeled "deleted" and loses its link.
      recordLabel: labelByRecordId.has(r.recordId) ? (labelByRecordId.get(r.recordId) ?? "(untitled record)") : null,
      status: r.status,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      // Only meaningful while status is WAITING - see "Workflow delay
      // action" in docs/ARCHITECTURE.md.
      resumeAt: r.resumeAt,
      stepCount: r._count.steps,
    })),
    total,
  };
}

/** Aggregate "Performance" view (added 2026-12-14, see
 * docs/ARCHITECTURE.md -> "Workflow performance/enrollment analytics") -
 * total enrolled (every WorkflowRun ever created for this workflow, a
 * terminal run and a still-WAITING one both count), a breakdown by status,
 * and a goal-met rate (GOAL_MET runs over ALL runs, not just finished ones -
 * matches how HubSpot frames "goal met" as a fraction of everyone enrolled).
 * `groupBy` does the counting in the database rather than pulling every run
 * row into Node, since a busy workflow's run count can be in the thousands. */
export async function getWorkflowRunStats(db: TenantDb, params: { tenantId: string; workflowId: string }) {
  const counts = await db.workflowRun.groupBy({
    by: ["status"],
    where: { tenantId: params.tenantId, workflowId: params.workflowId },
    _count: { _all: true },
  });

  const byStatus: Record<WorkflowRunStatus, number> = {
    SUCCESS: 0,
    PARTIAL_FAILURE: 0,
    SKIPPED: 0,
    FAILED: 0,
    WAITING: 0,
    GOAL_MET: 0,
  };
  for (const row of counts) byStatus[row.status] = row._count._all;

  const totalEnrolled = Object.values(byStatus).reduce((sum, n) => sum + n, 0);

  return {
    totalEnrolled,
    currentlyActive: byStatus.WAITING,
    succeeded: byStatus.SUCCESS,
    failed: byStatus.FAILED + byStatus.PARTIAL_FAILURE,
    goalMet: byStatus.GOAL_MET,
    goalMetRate: totalEnrolled > 0 ? byStatus.GOAL_MET / totalEnrolled : 0,
    byStatus,
  };
}

export async function getWorkflowRun(db: TenantDb, params: { tenantId: string; workflowId: string; runId: string }) {
  const run = await db.workflowRun.findFirstOrThrow({
    where: { id: params.runId, tenantId: params.tenantId, workflowId: params.workflowId },
    include: { steps: { orderBy: { order: "asc" } } },
  });

  const record = await db.crmRecord.findUnique({ where: { id: run.recordId }, select: { primaryLabel: true } });

  return {
    id: run.id,
    objectType: run.objectType,
    recordId: run.recordId,
    // See listWorkflowRuns's comment - null only means "deleted", never
    // "exists but unlabeled".
    recordLabel: record ? (record.primaryLabel ?? "(untitled record)") : null,
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    resumeAt: run.resumeAt,
    steps: run.steps.map((s) => ({
      id: s.id,
      actionId: s.actionId,
      actionType: s.actionType,
      order: s.order,
      status: s.status,
      summary: s.summary,
      errorMessage: s.errorMessage,
    })),
  };
}
