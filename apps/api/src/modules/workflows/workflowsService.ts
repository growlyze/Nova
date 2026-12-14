import { Prisma, type TenantDb } from "@nova/db";
import { recordAudit } from "../audit/auditService.js";
import type { ActorType } from "@prisma/client";
import type { TriggerEvent } from "./workflowEngine.js";
import type { FilterCondition, FilterConfig } from "../../lib/conditionMatching.js";

/** Found live-testing the new visual workflow builder (2026-12-02): adding
 * an "associated" action with no label used to throw a bare `Error`, which
 * server.ts's generic handler has no specific mapping for - it fell through
 * to the final branch and surfaced as a bare 500 "internal_server_error"
 * instead of a clear 400 message. */
export class WorkflowActionValidationError extends Error {}

/** Multi-path branching (added 2026-12-10, see docs/ARCHITECTURE.md ->
 * "Workflow branching") - a "branch" action's config must carry at least
 * one arm, with unique ids (an arm's id is what later actions' own
 * `branchArmId` points at - a duplicate would make that ambiguous). Every
 * other action type's config shape is validated by the Zod schema at the
 * route layer, same as before; this one extra check needs the config's
 * actual contents, not just its outer shape, so it lives here. */
function assertValidBranchConfig(actionType: string, config: unknown) {
  if (actionType !== "branch") return;
  const arms = (config as { arms?: { id?: string }[] }).arms;
  if (!arms || arms.length === 0) {
    throw new WorkflowActionValidationError('A "branch" action requires at least one path.');
  }
  const ids = new Set<string>();
  for (const arm of arms) {
    if (!arm.id || ids.has(arm.id)) {
      throw new WorkflowActionValidationError("Each branch path needs its own unique id.");
    }
    ids.add(arm.id);
  }
}

/** Territory-based record routing (added 2026-12-14, see
 * docs/ARCHITECTURE.md -> "Territory-based record routing") - a
 * "rotate_owner" action's `rules` (if present) must carry at least one
 * rule, with unique ids - same two checks `assertValidBranchConfig` makes
 * for a "branch" action's arms, since a territory rule is the exact same
 * shape (a condition picking a path) just reused for picking a pool
 * instead of a branch. Each rule's own "does it have a pool" check
 * (teamId or non-empty userIds) is left to runtime (workflowEngine.ts),
 * same as the single-pool rotate_owner shape has always done. */
function assertValidTerritoryRulesConfig(actionType: string, config: unknown) {
  if (actionType !== "rotate_owner") return;
  const rules = (config as { rules?: { id?: string }[] }).rules;
  if (!rules) return;
  if (rules.length === 0) {
    throw new WorkflowActionValidationError('A "rotate_owner" action\'s "rules" must have at least one rule, or be omitted entirely.');
  }
  const ids = new Set<string>();
  for (const rule of rules) {
    if (!rule.id || ids.has(rule.id)) {
      throw new WorkflowActionValidationError("Each territory rule needs its own unique id.");
    }
    ids.add(rule.id);
  }
}

/** A non-branch action's `branchArmId` (if set) must reference an arm id
 * some "branch" action in this same workflow actually declared - otherwise
 * it can never run (executeActionsFrom only ever adds REAL arm ids to its
 * winning set). Checked against every branch action currently in the
 * workflow regardless of order, same "exists somewhere in this workflow"
 * looseness addWorkflowAction/updateWorkflowAction already apply to
 * scopeConfig labels - enforcing "must come after its own branch action" is
 * left to the builder UI, not this guard. */
function assertValidBranchArmReference(existingActions: { actionType: string; config: unknown }[], branchArmId: string | undefined) {
  if (!branchArmId) return;
  const knownArmIds = new Set(
    existingActions
      .filter((a) => a.actionType === "branch")
      .flatMap((a) => ((a.config as { arms?: { id: string }[] }).arms ?? []).map((arm) => arm.id)),
  );
  if (!knownArmIds.has(branchArmId)) {
    throw new WorkflowActionValidationError("This step's branch path doesn't match any path on a branch step in this workflow.");
  }
}

export async function listWorkflows(db: TenantDb, tenantId: string) {
  return db.workflowDefinition.findMany({
    where: { tenantId },
    include: { actions: { orderBy: { order: "asc" } } },
    orderBy: { createdAt: "desc" },
  });
}

export async function getWorkflow(db: TenantDb, tenantId: string, workflowId: string) {
  return db.workflowDefinition.findFirstOrThrow({
    where: { id: workflowId, tenantId },
    include: { actions: { orderBy: { order: "asc" } } },
  });
}

export async function createWorkflow(
  db: TenantDb,
  params: {
    tenantId: string;
    name: string;
    triggerObjectType: string;
    triggerEvent: TriggerEvent;
    triggerConfig?: unknown;
    actorType: ActorType;
    actorId: string;
  },
) {
  const workflow = await db.workflowDefinition.create({
    data: {
      tenantId: params.tenantId,
      name: params.name,
      triggerObjectType: params.triggerObjectType,
      triggerEvent: params.triggerEvent,
      triggerConfig: (params.triggerConfig ?? {}) as object,
      isActive: false, // starts inactive - must be explicitly activated once actions are added
    },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "workflow.create",
    after: { name: params.name, triggerObjectType: params.triggerObjectType, triggerEvent: params.triggerEvent },
  });

  return workflow;
}

export async function addWorkflowAction(
  db: TenantDb,
  params: {
    tenantId: string;
    workflowId: string;
    actionType: string;
    config: unknown;
    scopeConfig: { target: "self" | "associated"; label?: string };
    condition?: FilterCondition;
    branchArmId?: string;
    actorType: ActorType;
    actorId: string;
  },
) {
  const workflow = await db.workflowDefinition.findFirstOrThrow({
    where: { id: params.workflowId, tenantId: params.tenantId },
    include: { actions: true },
  });

  if (params.scopeConfig.target === "associated" && !params.scopeConfig.label) {
    throw new WorkflowActionValidationError(
      'An association label is required when applying this action to an associated record - there is no "all associated" option.',
    );
  }
  assertValidBranchConfig(params.actionType, params.config);
  assertValidTerritoryRulesConfig(params.actionType, params.config);
  assertValidBranchArmReference(workflow.actions, params.branchArmId);

  // max(order)+1, not actions.length: once an action can be deleted (see
  // removeWorkflowAction below), the count no longer matches the highest
  // order in use - e.g. [0,1,2] minus order 1 leaves [0,2], and
  // length-based numbering would collide with the existing order-2 row
  // against the (workflowId, order) unique constraint.
  const nextOrder = workflow.actions.reduce((max, a) => Math.max(max, a.order), -1) + 1;

  const action = await db.workflowAction.create({
    data: {
      workflowId: workflow.id,
      order: nextOrder,
      actionType: params.actionType,
      config: params.config as object,
      scopeConfig: params.scopeConfig as object,
      condition: params.condition ? (params.condition as object) : undefined,
      branchArmId: params.branchArmId ?? null,
    },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "workflow.action.add",
    after: { workflowId: workflow.id, actionType: params.actionType, scopeConfig: params.scopeConfig },
  });

  return action;
}

/** Edits an existing action in place (actionType/config/scopeConfig/
 * condition) - added 2026-12-02 alongside the visual builder redesign
 * (previously the only way to change an action was delete + re-add, which
 * also loses its position unless re-added last). `order` is deliberately
 * NOT settable here - see reorderWorkflowActions below, a separate,
 * narrower operation. */
export async function updateWorkflowAction(
  db: TenantDb,
  params: {
    tenantId: string;
    workflowId: string;
    actionId: string;
    actionType: string;
    config: unknown;
    scopeConfig: { target: "self" | "associated"; label?: string };
    condition?: FilterCondition;
    branchArmId?: string;
    actorType: ActorType;
    actorId: string;
  },
) {
  const workflow = await db.workflowDefinition.findFirstOrThrow({
    where: { id: params.workflowId, tenantId: params.tenantId },
    include: { actions: true },
  });
  await db.workflowAction.findFirstOrThrow({ where: { id: params.actionId, workflowId: params.workflowId } });

  if (params.scopeConfig.target === "associated" && !params.scopeConfig.label) {
    throw new WorkflowActionValidationError(
      'An association label is required when applying this action to an associated record - there is no "all associated" option.',
    );
  }
  assertValidBranchConfig(params.actionType, params.config);
  assertValidTerritoryRulesConfig(params.actionType, params.config);
  assertValidBranchArmReference(
    workflow.actions.filter((a) => a.id !== params.actionId),
    params.branchArmId,
  );

  const updated = await db.workflowAction.update({
    where: { id: params.actionId },
    data: {
      actionType: params.actionType,
      config: params.config as object,
      scopeConfig: params.scopeConfig as object,
      condition: params.condition ? (params.condition as object) : Prisma.JsonNull,
      branchArmId: params.branchArmId ?? null,
    },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "workflow.action.update",
    after: { workflowId: params.workflowId, actionId: params.actionId, actionType: params.actionType },
  });

  return updated;
}

/** Reassigns `order` 0..n-1 from the given id list - the drag-to-reorder
 * step list in the visual builder (WorkflowBuilder.tsx) calls this after
 * every drop. Rejects an id list that doesn't contain EXACTLY this
 * workflow's current actions (no add/remove/cross-workflow-move through
 * this narrow operation - addWorkflowAction/removeWorkflowAction own those). */
export async function reorderWorkflowActions(
  db: TenantDb,
  params: { tenantId: string; workflowId: string; actionIds: string[]; actorType: ActorType; actorId: string },
) {
  const workflow = await db.workflowDefinition.findFirstOrThrow({
    where: { id: params.workflowId, tenantId: params.tenantId },
    include: { actions: true },
  });

  const currentIds = new Set(workflow.actions.map((a) => a.id));
  const givenIds = new Set(params.actionIds);
  if (currentIds.size !== givenIds.size || [...currentIds].some((id) => !givenIds.has(id))) {
    throw new WorkflowActionValidationError("The given action list doesn't match this workflow's current actions.");
  }

  // Two-phase, not a single pass: WorkflowAction has a (workflowId, order)
  // unique constraint, so writing final order values one at a time can hit
  // another row's CURRENT order mid-sequence (e.g. swapping [a,b,c] to
  // [c,a,b] tries to set c's order to 0 while a still holds 0) - caught by
  // a real constraint-violation error live-testing this, not anticipated
  // up front. Standard fix: move every row to a distinctly negative,
  // collision-free range first, then assign the real final values once
  // nothing can collide with anything else in the set.
  //
  // Sequential, not a transaction - TenantDb (the RLS-scoped wrapper every
  // service function in this app receives) doesn't expose $transaction,
  // same constraint every other multi-step write in this codebase already
  // works within. A reorder is lower-stakes than the "one write partially
  // fails" risk a wrapping transaction would protect against here.
  for (const [index, id] of params.actionIds.entries()) {
    await db.workflowAction.update({ where: { id }, data: { order: -1 - index } });
  }
  for (const [index, id] of params.actionIds.entries()) {
    await db.workflowAction.update({ where: { id }, data: { order: index } });
  }

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "workflow.actions.reorder",
    after: { workflowId: params.workflowId, actionIds: params.actionIds },
  });

  return db.workflowAction.findMany({ where: { workflowId: params.workflowId }, orderBy: { order: "asc" } });
}

export async function renameWorkflow(
  db: TenantDb,
  params: { tenantId: string; workflowId: string; name: string; actorType: ActorType; actorId: string },
) {
  const updated = await db.workflowDefinition.update({
    where: { id: params.workflowId },
    data: { name: params.name },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "workflow.rename",
    recordId: updated.id,
    after: { name: params.name },
  });

  return updated;
}

/** Known limitation (branching, added 2026-12-10): deleting a "branch"
 * action, or editing one to drop an arm, orphans any action still tagged
 * with that arm's id - it simply never runs again (executeActionsFrom only
 * ever adds REAL arm ids from a still-existing branch action to its
 * winning set), rather than erroring. Acceptable for this MVP; cascading
 * that cleanup is a reasonable future enhancement, not required for
 * correctness today. */
export async function removeWorkflowAction(
  db: TenantDb,
  params: { tenantId: string; workflowId: string; actionId: string; actorType: ActorType; actorId: string },
) {
  await db.workflowDefinition.findFirstOrThrow({ where: { id: params.workflowId, tenantId: params.tenantId } });
  await db.workflowAction.findFirstOrThrow({ where: { id: params.actionId, workflowId: params.workflowId } });
  await db.workflowAction.delete({ where: { id: params.actionId } });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "workflow.action.remove",
    after: { workflowId: params.workflowId, actionId: params.actionId },
  });
}

export async function deleteWorkflow(
  db: TenantDb,
  params: { tenantId: string; workflowId: string; actorType: ActorType; actorId: string },
) {
  await db.workflowDefinition.findFirstOrThrow({ where: { id: params.workflowId, tenantId: params.tenantId } });
  await db.workflowDefinition.delete({ where: { id: params.workflowId } });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "workflow.delete",
    after: { workflowId: params.workflowId },
  });
}

export async function setWorkflowActive(
  db: TenantDb,
  params: { tenantId: string; workflowId: string; isActive: boolean; actorType: ActorType; actorId: string },
) {
  const workflow = await db.workflowDefinition.update({
    where: { id: params.workflowId },
    data: { isActive: params.isActive },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: params.isActive ? "workflow.activate" : "workflow.deactivate",
    recordId: workflow.id,
  });

  return workflow;
}

/** Goal criteria (added 2026-12-09, see docs/ARCHITECTURE.md -> "Workflow
 * goal criteria + re-enrollment") - null clears a previously-set goal. */
export async function setWorkflowGoal(
  db: TenantDb,
  params: { tenantId: string; workflowId: string; goalCondition: FilterConfig | null; actorType: ActorType; actorId: string },
) {
  const workflow = await db.workflowDefinition.update({
    where: { id: params.workflowId },
    data: { goalCondition: params.goalCondition ? (params.goalCondition as object) : Prisma.JsonNull },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "workflow.set_goal",
    recordId: workflow.id,
    after: { goalCondition: params.goalCondition },
  });

  return workflow;
}

/** Re-enrollment (added 2026-12-09, see docs/ARCHITECTURE.md -> "Workflow
 * goal criteria + re-enrollment") - see schema.prisma's allowReenrollment
 * doc comment for why this defaults true rather than HubSpot's own
 * once-per-record default. */
export async function setWorkflowReenrollment(
  db: TenantDb,
  params: { tenantId: string; workflowId: string; allowReenrollment: boolean; actorType: ActorType; actorId: string },
) {
  const workflow = await db.workflowDefinition.update({
    where: { id: params.workflowId },
    data: { allowReenrollment: params.allowReenrollment },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "workflow.set_reenrollment",
    recordId: workflow.id,
    after: { allowReenrollment: params.allowReenrollment },
  });

  return workflow;
}
