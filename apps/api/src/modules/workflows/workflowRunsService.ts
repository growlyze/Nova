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

function computeRunStatus(steps: WorkflowRunStepInput[]): WorkflowRunStatus {
  const ran = steps.filter((s) => s.status === "RAN").length;
  const failed = steps.filter((s) => s.status === "FAILED").length;
  if (failed > 0 && ran > 0) return "PARTIAL_FAILURE";
  if (failed > 0) return "FAILED";
  if (ran > 0) return "SUCCESS";
  return "SKIPPED"; // every step skipped, or the workflow has no actions
}

/**
 * Writes one WorkflowRun + its WorkflowRunStep rows, ADDITIVELY alongside
 * (not instead of) the AuditLog rows evaluateTriggers already writes for
 * every action - see docs/ARCHITECTURE.md -> "Workflow execution
 * transparency". Called once per matched workflow, after its whole action
 * loop has finished, so the run's status can be derived from the complete
 * step list in one shot.
 */
export async function recordWorkflowRun(
  db: TenantDb,
  params: { tenantId: string; workflowId: string; objectType: string; recordId: string; steps: WorkflowRunStepInput[] },
) {
  await db.workflowRun.create({
    data: {
      tenantId: params.tenantId,
      workflowId: params.workflowId,
      objectType: params.objectType,
      recordId: params.recordId,
      status: computeRunStatus(params.steps),
      finishedAt: new Date(),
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
      stepCount: r._count.steps,
    })),
    total,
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
