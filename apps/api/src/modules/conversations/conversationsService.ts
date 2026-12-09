import { randomBytes, randomUUID } from "node:crypto";
import type { TenantDb } from "@nova/db";
import { prisma, withTenant } from "@nova/db";
import { brand } from "@nova/config";
import { sendEmail } from "../email/emailSender.js";
import { createNotification } from "../notifications/notificationsService.js";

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

/** A unique `Message-ID` for an outbound (agent) email - generated here
 * rather than left to nodemailer's own default so the exact value can also
 * be stored on the ConversationMessage row, letting a later inbound reply's
 * In-Reply-To header be matched back to this conversation. */
function buildMessageId(): string {
  return `<${randomUUID()}@${new URL(brand.url).hostname}>`;
}

/**
 * Agent reply. For an EMAIL-channel conversation this also sends a real
 * email (category "transactional" - this is a 1:1 support reply, not a bulk
 * marketing send, so it skips the suppression check and gets no unsubscribe
 * footer, same reasoning as a team invite). A CHAT_WIDGET reply is
 * unchanged - just a row, picked up by the widget's own poll.
 */
export async function addAgentMessage(
  db: TenantDb,
  params: { tenantId: string; conversationId: string; senderId: string; body: string },
) {
  const conversation = await requireConversation(db, params.tenantId, params.conversationId);

  let messageId: string | undefined;
  let inReplyTo: string | undefined;
  if (conversation.channel === "EMAIL") {
    if (!conversation.visitorEmail) {
      throw new Error("This email conversation has no reply address on file");
    }
    const lastInbound = await db.conversationMessage.findFirst({
      where: { tenantId: params.tenantId, conversationId: params.conversationId, senderType: "VISITOR" },
      orderBy: { createdAt: "desc" },
    });
    messageId = buildMessageId();
    inReplyTo = lastInbound?.messageId ?? undefined;
    await sendEmail(db, {
      tenantId: params.tenantId,
      toAddress: conversation.visitorEmail,
      subject: conversation.subject ? `Re: ${conversation.subject}` : "Re: your message",
      body: params.body,
      category: "transactional",
      messageId,
      inReplyTo,
    });
  }

  return addMessage(db, {
    tenantId: params.tenantId,
    conversationId: params.conversationId,
    senderType: "AGENT",
    senderId: params.senderId,
    body: params.body,
    messageId,
    inReplyTo,
  });
}

async function addMessage(
  db: TenantDb,
  params: {
    tenantId: string;
    conversationId: string;
    senderType: "VISITOR" | "AGENT";
    senderId?: string;
    body: string;
    messageId?: string;
    inReplyTo?: string;
  },
) {
  const message = await db.conversationMessage.create({
    data: {
      tenantId: params.tenantId,
      conversationId: params.conversationId,
      senderType: params.senderType,
      senderId: params.senderId,
      body: params.body,
      messageId: params.messageId,
      inReplyTo: params.inReplyTo,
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
  params: {
    tenantId: string;
    conversationId: string;
    status?: "OPEN" | "CLOSED";
    assignedToUserId?: string | null;
    actorId?: string;
  },
) {
  const existing = await requireConversation(db, params.tenantId, params.conversationId);
  const updated = await db.conversation.update({
    where: { id: params.conversationId },
    data: {
      ...(params.status ? { status: params.status } : {}),
      ...(params.assignedToUserId !== undefined ? { assignedToUserId: params.assignedToUserId } : {}),
    },
  });

  // Notification center (added 2026-12-10): mirrors recordsService.ts's
  // notifyUserPropertyAssignments, but Conversation isn't a generic
  // CrmRecord - assignedToUserId is a real column, not a FieldType.USER
  // property - so this one trigger point gets its own one-line hook
  // instead of going through that generic helper.
  if (
    params.assignedToUserId &&
    params.assignedToUserId !== existing.assignedToUserId &&
    params.assignedToUserId !== params.actorId
  ) {
    await createNotification(db, {
      tenantId: params.tenantId,
      userId: params.assignedToUserId,
      type: "conversation_assigned",
      message: `You were assigned a conversation${existing.subject ? `: "${existing.subject}"` : ""}`,
      // No per-conversation route exists (Conversations.tsx is a single
      // list+thread view, not deep-linkable by id) - links to the inbox,
      // same as every other notification type links to where the thing
      // lives, not a sub-page that doesn't exist.
      linkUrl: "/conversations",
    }).catch(() => {});
  }

  return updated;
}

/** Called from the public widget's own routes, which have no tenant
 * session yet - resolves the tenant by slug first, same as every other
 * public/* route in this app. */
export async function withPublicTenant<T>(tenantSlug: string, fn: (db: TenantDb, tenantId: string) => Promise<T>): Promise<T | null> {
  const tenant = await resolvePublicTenant(tenantSlug);
  if (!tenant) return null;
  return withTenant(tenant.id, (db) => fn(db, tenant.id));
}

/** Strips a leading "Re:"/"Fwd:"/"Fw:" (any casing, possibly repeated by a
 * client that doesn't dedupe them) so "Re: Re: Pricing question" and
 * "Pricing question" group into the same thread when there's no
 * correlating Message-ID to go on. */
function normalizeSubject(subject: string): string {
  let s = subject.trim();
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const stripped = s.replace(/^(re|fwd?)\s*:\s*/i, "");
    if (stripped === s) break;
    s = stripped.trim();
  }
  return s || "(no subject)";
}

/**
 * Finds the conversation an inbound email belongs to, or starts a new one.
 * Threading is tried in order of reliability: an In-Reply-To header that
 * matches a Message-ID this app itself generated (either side of a prior
 * exchange) wins outright; otherwise, same sender + same normalized subject
 * groups into the most recently active match; otherwise it's a new thread.
 * `visitorToken` has no real meaning for this channel (there's no widget
 * session to persist) - a fresh random value satisfies the column's
 * NOT NULL/unique constraint without being used for anything.
 */
async function findOrCreateEmailConversation(
  db: TenantDb,
  params: { tenantId: string; from: string; fromName?: string; subject: string; inReplyTo?: string },
) {
  if (params.inReplyTo) {
    const threaded = await db.conversationMessage.findFirst({
      where: { tenantId: params.tenantId, messageId: params.inReplyTo },
    });
    if (threaded) {
      return db.conversation.findUniqueOrThrow({ where: { id: threaded.conversationId } });
    }
  }

  const subject = normalizeSubject(params.subject);
  // Case-insensitive: a reply's subject commonly differs from the original
  // only in casing (mail clients don't guarantee it's preserved verbatim),
  // and that shouldn't be enough to start a whole new thread.
  const existing = await db.conversation.findFirst({
    where: { tenantId: params.tenantId, channel: "EMAIL", visitorEmail: params.from, subject: { equals: subject, mode: "insensitive" } },
    orderBy: { lastMessageAt: "desc" },
  });
  if (existing) return existing;

  return db.conversation.create({
    data: {
      tenantId: params.tenantId,
      channel: "EMAIL",
      visitorToken: randomUUID(),
      visitorEmail: params.from,
      visitorName: params.fromName,
      subject,
    },
  });
}

/** Entry point for the inbound email webhook (inboundEmailRoutes.ts). */
export async function receiveInboundEmail(
  db: TenantDb,
  params: { tenantId: string; from: string; fromName?: string; subject: string; text: string; messageId?: string; inReplyTo?: string },
) {
  const conversation = await findOrCreateEmailConversation(db, params);
  return addMessage(db, {
    tenantId: params.tenantId,
    conversationId: conversation.id,
    senderType: "VISITOR",
    body: params.text,
    messageId: params.messageId,
    inReplyTo: params.inReplyTo,
  });
}

/**
 * The unguessable token in `/inbound/email/:token` IS the tenant's
 * identity for this channel - same "URL token as bearer credential"
 * pattern as IncomingWebhookEndpoint, but stored directly on Tenant (one
 * inbox address per tenant, not per-object-type) and looked up via the
 * plain, no-RLS `prisma` client, same as resolvePublicTenant's slug
 * lookup - Tenant has no RLS to bypass in the first place.
 */
export async function resolveTenantByInboundEmailToken(token: string) {
  return prisma.tenant.findUnique({ where: { inboundEmailToken: token } });
}

/** Lazily creates the tenant's inbound email token the first time they ask
 * for it (Conversations.tsx's "Connect email" panel), rather than at
 * signup - most tenants will only ever use the chat widget channel. */
export async function ensureInboundEmailToken(tenantId: string): Promise<string> {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  if (tenant.inboundEmailToken) return tenant.inboundEmailToken;
  const token = randomBytes(24).toString("base64url");
  await prisma.tenant.update({ where: { id: tenantId }, data: { inboundEmailToken: token } });
  return token;
}
