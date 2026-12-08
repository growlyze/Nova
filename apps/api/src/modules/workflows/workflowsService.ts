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
    actorType: ActorType;
    actorId: string;
  },
) {
  await db.workflowDefinition.findFirstOrThrow({ where: { id: params.workflowId, tenantId: params.tenantId } });
  await db.workflowAction.findFirstOrThrow({ where: { id: params.actionId, workflowId: params.workflowId } });

  if (params.scopeConfig.target === "associated" && !params.scopeConfig.label) {
    throw new WorkflowActionValidationError(
      'An association label is required when applying this action to an associated record - there is no "all associated" option.',
    );
  }

  const updated = await db.workflowAction.update({
    where: { id: params.actionId },
    data: {
      actionType: params.actionType,
      config: params.config as object,
      scopeConfig: params.scopeConfig as object,
      condition: params.condition ? (params.condition as object) : Prisma.JsonNull,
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
