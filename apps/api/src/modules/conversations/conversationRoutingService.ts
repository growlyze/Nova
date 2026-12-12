import type { TenantDb } from "@nova/db";
import { recordAudit } from "../audit/auditService.js";

export class ConversationRoutingError extends Error {}

export type ConversationRoutingStrategy = "round_robin" | "random" | "load_balanced";

export async function getConversationRoutingRule(db: TenantDb, tenantId: string) {
  return db.conversationRoutingRule.findUnique({ where: { tenantId } });
}

/**
 * One rule per tenant (see schema.prisma's doc comment) - upsert rather
 * than separate create/update routes, same shape as every other
 * single-row-per-tenant setting in this app (e.g. ensureInboundEmailToken).
 */
export async function upsertConversationRoutingRule(
  db: TenantDb,
  params: {
    tenantId: string;
    isActive: boolean;
    teamId?: string | null;
    userIds?: string[];
    strategy?: ConversationRoutingStrategy;
    actorId: string;
  },
) {
  if (params.isActive && !params.teamId && (!params.userIds || params.userIds.length === 0)) {
    throw new ConversationRoutingError('An active routing rule requires either "teamId" or a non-empty "userIds"');
  }

  const rule = await db.conversationRoutingRule.upsert({
    where: { tenantId: params.tenantId },
    create: {
      tenantId: params.tenantId,
      isActive: params.isActive,
      teamId: params.teamId ?? null,
      userIds: params.userIds ?? [],
      strategy: params.strategy ?? "round_robin",
    },
    update: {
      isActive: params.isActive,
      teamId: params.teamId ?? null,
      userIds: params.userIds ?? [],
      strategy: params.strategy ?? "round_robin",
    },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "conversation_routing_rule.set",
    after: { isActive: rule.isActive, teamId: rule.teamId, userIds: rule.userIds, strategy: rule.strategy },
  });

  return rule;
}

/**
 * Picks who a brand-new conversation should be assigned to, or null if no
 * active rule is configured (or its candidate pool is empty - a
 * conversation just stays unassigned, unlike rotate_owner's required
 * fallbackUserId, since an unassigned conversation is already this app's
 * normal starting state and needs no fallback to be a sane outcome).
 * Exact same three strategies as the "rotate_owner" workflow action
 * (workflowEngine.ts) - round_robin persists its position on the rule row
 * itself (instead of a WorkflowAction's config, since there is no workflow
 * action involved here).
 */
export async function pickRoutedAssignee(db: TenantDb, tenantId: string): Promise<string | null> {
  const rule = await db.conversationRoutingRule.findUnique({ where: { tenantId } });
  if (!rule || !rule.isActive) return null;

  const candidates = rule.teamId
    ? (await db.teamMembership.findMany({ where: { tenantId, teamId: rule.teamId }, select: { userId: true } })).map((m) => m.userId)
    : rule.userIds;
  if (candidates.length === 0) return null;

  if (rule.strategy === "random") {
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  if (rule.strategy === "load_balanced") {
    // "Load" = how many conversations each candidate has ever been
    // assigned, tenant-wide - same all-time (not just-currently-open)
    // reasoning rotate_owner's own load_balanced strategy uses for
    // CrmRecord ownership.
    const counts = await Promise.all(
      candidates.map((candidateId) => db.conversation.count({ where: { tenantId, assignedToUserId: candidateId } })),
    );
    let bestIndex = 0;
    for (let i = 1; i < counts.length; i++) {
      if (counts[i] < counts[bestIndex]) bestIndex = i;
    }
    return candidates[bestIndex];
  }

  // round_robin (default)
  const previousIndex = typeof rule.lastAssignedIndex === "number" ? rule.lastAssignedIndex : -1;
  const nextIndex = (previousIndex + 1) % candidates.length;
  await db.conversationRoutingRule.update({ where: { id: rule.id }, data: { lastAssignedIndex: nextIndex } });
  return candidates[nextIndex];
}
