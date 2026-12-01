import type { TenantDb } from "@nova/db";
import { prisma, withTenant } from "@nova/db";

export class VisitorTokenMismatchError extends Error {}

/** Same tenant-by-slug pattern as getPublicLeadForm/getPublicBookingPage -
 * no session exists yet for a site visitor's browser. */
export async function resolvePublicTenant(tenantSlug: string) {
  const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
  return tenant;
}

/**
 * The widget calls this once on load with a `visitorToken` it generates
 * and keeps in localStorage - same conversation across page reloads
 * without a login. First call for a token creates the conversation;
 * every later call just returns the existing one.
 */
export async function findOrCreateConversation(
  db: TenantDb,
  params: { tenantId: string; visitorToken: string; visitorName?: string; visitorEmail?: string },
) {
  const existing = await db.conversation.findUnique({
    where: { tenantId_visitorToken: { tenantId: params.tenantId, visitorToken: params.visitorToken } },
  });
  if (existing) return existing;

  return db.conversation.create({
    data: {
      tenantId: params.tenantId,
      visitorToken: params.visitorToken,
      visitorName: params.visitorName,
      visitorEmail: params.visitorEmail,
    },
  });
}

async function requireConversation(db: TenantDb, tenantId: string, conversationId: string) {
  return db.conversation.findFirstOrThrow({ where: { id: conversationId, tenantId } });
}

/** Public (visitor) side - requires the exact visitorToken the
 * conversation was created with, so one visitor can't post into or read
 * another's conversation by guessing a conversation id. */
async function requireOwnConversation(db: TenantDb, tenantId: string, conversationId: string, visitorToken: string) {
  const conversation = await requireConversation(db, tenantId, conversationId);
  if (conversation.visitorToken !== visitorToken) {
    throw new VisitorTokenMismatchError("This conversation does not belong to this visitor");
  }
  return conversation;
}

export async function addVisitorMessage(
  db: TenantDb,
  params: { tenantId: string; conversationId: string; visitorToken: string; body: string },
) {
  await requireOwnConversation(db, params.tenantId, params.conversationId, params.visitorToken);
  return addMessage(db, { tenantId: params.tenantId, conversationId: params.conversationId, senderType: "VISITOR", body: params.body });
}

export async function addAgentMessage(
  db: TenantDb,
  params: { tenantId: string; conversationId: string; senderId: string; body: string },
) {
  await requireConversation(db, params.tenantId, params.conversationId);
  return addMessage(db, {
    tenantId: params.tenantId,
    conversationId: params.conversationId,
    senderType: "AGENT",
    senderId: params.senderId,
    body: params.body,
  });
}

async function addMessage(
  db: TenantDb,
  params: { tenantId: string; conversationId: string; senderType: "VISITOR" | "AGENT"; senderId?: string; body: string },
) {
  const message = await db.conversationMessage.create({
    data: {
      tenantId: params.tenantId,
      conversationId: params.conversationId,
      senderType: params.senderType,
      senderId: params.senderId,
      body: params.body,
    },
  });

  // A new visitor message reopens a conversation the agent had closed -
  // same convention as a typical support inbox. An agent message never
  // changes status on its own; closing is an explicit action.
  await db.conversation.update({
    where: { id: params.conversationId },
    data: {
      lastMessageAt: message.createdAt,
      ...(params.senderType === "VISITOR" ? { status: "OPEN" as const } : {}),
    },
  });

  return message;
}

export async function listMessages(
  db: TenantDb,
  params: { tenantId: string; conversationId: string; after?: Date },
) {
  return db.conversationMessage.findMany({
    where: {
      tenantId: params.tenantId,
      conversationId: params.conversationId,
      ...(params.after ? { createdAt: { gt: params.after } } : {}),
    },
    orderBy: { createdAt: "asc" },
  });
}

/** Public (visitor) polling - same visitorToken check as posting. */
export async function listVisitorMessages(
  db: TenantDb,
  params: { tenantId: string; conversationId: string; visitorToken: string; after?: Date },
) {
  await requireOwnConversation(db, params.tenantId, params.conversationId, params.visitorToken);
  return listMessages(db, params);
}

export async function listConversations(db: TenantDb, tenantId: string) {
  const conversations = await db.conversation.findMany({
    where: { tenantId },
    orderBy: { lastMessageAt: "desc" },
  });
  const lastMessages = await db.conversationMessage.findMany({
    where: { tenantId, conversationId: { in: conversations.map((c) => c.id) } },
    orderBy: { createdAt: "desc" },
    distinct: ["conversationId"],
  });
  const lastByConversation = new Map(lastMessages.map((m) => [m.conversationId, m]));
  return conversations.map((c) => ({ ...c, lastMessage: lastByConversation.get(c.id) ?? null }));
}

export async function getConversation(db: TenantDb, tenantId: string, conversationId: string) {
  return requireConversation(db, tenantId, conversationId);
}

export async function updateConversation(
  db: TenantDb,
  params: { tenantId: string; conversationId: string; status?: "OPEN" | "CLOSED"; assignedToUserId?: string | null },
) {
  await requireConversation(db, params.tenantId, params.conversationId);
  return db.conversation.update({
    where: { id: params.conversationId },
    data: {
      ...(params.status ? { status: params.status } : {}),
      ...(params.assignedToUserId !== undefined ? { assignedToUserId: params.assignedToUserId } : {}),
    },
  });
}

/** Called from the public widget's own routes, which have no tenant
 * session yet - resolves the tenant by slug first, same as every other
 * public/* route in this app. */
export async function withPublicTenant<T>(tenantSlug: string, fn: (db: TenantDb, tenantId: string) => Promise<T>): Promise<T | null> {
  const tenant = await resolvePublicTenant(tenantSlug);
  if (!tenant) return null;
  return withTenant(tenant.id, (db) => fn(db, tenant.id));
}
