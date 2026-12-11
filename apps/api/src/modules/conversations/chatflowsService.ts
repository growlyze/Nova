import type { TenantDb } from "@nova/db";

/**
 * Admin-side CRUD for chatflows - the builder (`Chatflows.tsx`) talks to
 * this directly through `chatflowsRoutes.ts`. The visitor-facing engine
 * (starting a flow, advancing on an option click) lives in
 * conversationsService.ts instead, which imports only the read-only
 * `getActiveChatflow`/`getChatflowNodeWithOptions` from here - kept
 * one-directional on purpose so this file never needs to import back from
 * conversationsService.ts.
 */

export async function listChatflows(db: TenantDb, tenantId: string) {
  return db.chatflow.findMany({
    where: { tenantId },
    include: { nodes: { include: { options: { orderBy: { order: "asc" } } } } },
    orderBy: { createdAt: "asc" },
  });
}

export async function getChatflow(db: TenantDb, tenantId: string, chatflowId: string) {
  return db.chatflow.findFirstOrThrow({
    where: { id: chatflowId, tenantId },
    include: { nodes: { include: { options: { orderBy: { order: "asc" } } } } },
  });
}

export async function createChatflow(db: TenantDb, params: { tenantId: string; name: string }) {
  return db.chatflow.create({ data: { tenantId: params.tenantId, name: params.name } });
}

/**
 * Only one chatflow can be active per tenant - the widget isn't
 * page-targeted, so there's no way to pick between several. Sequential,
 * not a transaction - TenantDb (the RLS-scoped wrapper every service
 * function in this app receives) doesn't expose `$transaction`, same
 * constraint every other multi-step write in this codebase already works
 * within (see workflowsService.ts's reorder). A visitor who hits /start
 * in the narrow window between these two writes just gets no chatflow for
 * that one request - the same "it's just not active yet" outcome as
 * activating a brand-new flow at all, not a real correctness problem.
 */
export async function setChatflowActive(db: TenantDb, params: { tenantId: string; chatflowId: string; isActive: boolean }) {
  const flow = await db.chatflow.findFirstOrThrow({ where: { id: params.chatflowId, tenantId: params.tenantId } });
  if (params.isActive && !flow.startNodeId) {
    throw new Error("This chatflow has no nodes yet - add at least one before activating it");
  }
  if (params.isActive) {
    await db.chatflow.updateMany({ where: { tenantId: params.tenantId, isActive: true }, data: { isActive: false } });
  }
  return db.chatflow.update({ where: { id: params.chatflowId }, data: { isActive: params.isActive } });
}

export async function renameChatflow(db: TenantDb, params: { tenantId: string; chatflowId: string; name: string }) {
  await db.chatflow.findFirstOrThrow({ where: { id: params.chatflowId, tenantId: params.tenantId } });
  return db.chatflow.update({ where: { id: params.chatflowId }, data: { name: params.name } });
}

export async function setStartNode(db: TenantDb, params: { tenantId: string; chatflowId: string; nodeId: string }) {
  await db.chatflow.findFirstOrThrow({ where: { id: params.chatflowId, tenantId: params.tenantId } });
  await db.chatflowNode.findFirstOrThrow({ where: { id: params.nodeId, chatflowId: params.chatflowId, tenantId: params.tenantId } });
  return db.chatflow.update({ where: { id: params.chatflowId }, data: { startNodeId: params.nodeId } });
}

export async function addChatflowNode(db: TenantDb, params: { tenantId: string; chatflowId: string; body: string }) {
  const flow = await db.chatflow.findFirstOrThrow({ where: { id: params.chatflowId, tenantId: params.tenantId } });
  const node = await db.chatflowNode.create({
    data: { tenantId: params.tenantId, chatflowId: params.chatflowId, body: params.body },
  });
  // The flow's very first node becomes its start node automatically - a
  // tenant adding nodes one at a time shouldn't have to separately go set
  // one as the start before the flow is even activatable.
  if (!flow.startNodeId) {
    await db.chatflow.update({ where: { id: params.chatflowId }, data: { startNodeId: node.id } });
  }
  return node;
}

export async function updateChatflowNode(db: TenantDb, params: { tenantId: string; nodeId: string; body: string }) {
  await db.chatflowNode.findFirstOrThrow({ where: { id: params.nodeId, tenantId: params.tenantId } });
  return db.chatflowNode.update({ where: { id: params.nodeId }, data: { body: params.body } });
}

/**
 * Deletes a node, clearing (not cascading-deleting) any option elsewhere
 * in the flow that pointed at it - `nextNodeId` is a plain id, not a
 * foreign key, so Prisma won't do this automatically. A chatflow actively
 * being served still functions afterward: those options just become
 * flow-enders (same as any other `nextNodeId: null`) instead of dangling.
 */
export async function deleteChatflowNode(db: TenantDb, params: { tenantId: string; nodeId: string }) {
  const node = await db.chatflowNode.findFirstOrThrow({ where: { id: params.nodeId, tenantId: params.tenantId } });
  await db.chatflowOption.updateMany({
    where: { tenantId: params.tenantId, nextNodeId: params.nodeId },
    data: { nextNodeId: null },
  });
  await db.chatflow.updateMany({
    where: { tenantId: params.tenantId, id: node.chatflowId, startNodeId: params.nodeId },
    data: { startNodeId: null },
  });
  await db.chatflowNode.delete({ where: { id: params.nodeId } });
}

export async function addChatflowOption(
  db: TenantDb,
  params: { tenantId: string; nodeId: string; label: string; order?: number; nextNodeId?: string | null },
) {
  const node = await db.chatflowNode.findFirstOrThrow({ where: { id: params.nodeId, tenantId: params.tenantId } });
  if (params.nextNodeId) {
    await db.chatflowNode.findFirstOrThrow({ where: { id: params.nextNodeId, tenantId: params.tenantId, chatflowId: node.chatflowId } });
  }
  return db.chatflowOption.create({
    data: {
      tenantId: params.tenantId,
      nodeId: params.nodeId,
      label: params.label,
      order: params.order ?? 0,
      nextNodeId: params.nextNodeId ?? null,
    },
  });
}

export async function updateChatflowOption(
  db: TenantDb,
  params: { tenantId: string; optionId: string; label?: string; nextNodeId?: string | null },
) {
  const option = await db.chatflowOption.findFirstOrThrow({ where: { id: params.optionId, tenantId: params.tenantId } });
  if (params.nextNodeId) {
    const node = await db.chatflowNode.findFirstOrThrow({ where: { id: option.nodeId, tenantId: params.tenantId } });
    await db.chatflowNode.findFirstOrThrow({ where: { id: params.nextNodeId, tenantId: params.tenantId, chatflowId: node.chatflowId } });
  }
  return db.chatflowOption.update({
    where: { id: params.optionId },
    data: {
      ...(params.label !== undefined ? { label: params.label } : {}),
      ...(params.nextNodeId !== undefined ? { nextNodeId: params.nextNodeId } : {}),
    },
  });
}

export async function deleteChatflowOption(db: TenantDb, params: { tenantId: string; optionId: string }) {
  await db.chatflowOption.findFirstOrThrow({ where: { id: params.optionId, tenantId: params.tenantId } });
  await db.chatflowOption.delete({ where: { id: params.optionId } });
}

// --- Read-only helpers for the visitor-facing engine (conversationsService.ts) ---

export async function getActiveChatflow(db: TenantDb, tenantId: string) {
  return db.chatflow.findFirst({ where: { tenantId, isActive: true } });
}

export async function getChatflowNodeWithOptions(db: TenantDb, tenantId: string, nodeId: string) {
  return db.chatflowNode.findFirst({
    where: { id: nodeId, tenantId },
    include: { options: { orderBy: { order: "asc" } } },
  });
}

export async function getChatflowOption(db: TenantDb, tenantId: string, optionId: string) {
  return db.chatflowOption.findFirst({ where: { id: optionId, tenantId } });
}
