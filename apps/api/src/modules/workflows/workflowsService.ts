import type { TenantDb } from "@nova/db";
import { recordAudit } from "../audit/auditService.js";
import type { ActorType } from "@prisma/client";
import type { TriggerEvent } from "./workflowEngine.js";
import type { FilterCondition } from "../../lib/conditionMatching.js";

export async function listWorkflows(db: TenantDb, tenantId: string) {
  return db.workflowDefinition.findMany({
    where: { tenantId },
    include: { actions: { orderBy: { order: "asc" } } },
    orderBy: { createdAt: "desc" },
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
    throw new Error('scopeConfig.target "associated" requires an explicit "label" - there is no "all associated" option');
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
