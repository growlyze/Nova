import type { TenantDb } from "@nova/db";
import { prisma, withTenant } from "@nova/db";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, updateRecord, ValidationError } from "../records/recordsService.js";
import { createAssociation, listAssociationsForRecord } from "../associations/associationsService.js";
import { createPipeline, addStage, listPipelines } from "../pipelines/pipelinesService.js";
import { matchesCondition, type ConditionOperator } from "../../lib/conditionMatching.js";

/**
 * Help desk agent workflow (added 2026-12-03): queues (reuses the generic
 * Pipeline system - see ensureDefaultTicketPipeline below), assignment rules
 * + least-loaded round-robin, canned replies (plain generic records, no
 * dedicated CRUD here - see seedDefaults.ts's "canned_reply"), and the
 * staff-facing side of ticket replies (portalService.ts already has the
 * customer-facing half). See docs/ARCHITECTURE.md -> "Help desk agent
 * workflow".
 */

const TICKET_CLOSED_STATUS = "closed";
const DEFAULT_PIPELINE_NAME = "Support";
const DEFAULT_STAGE_NAMES = ["New", "Open", "Waiting on customer", "Closed"];

// ---------------------------------------------------------------------------
// Default "Support" pipeline (queues) - reuses pipelinesService.ts wholesale,
// nothing ticket-specific about Pipeline/PipelineStage themselves.
// ---------------------------------------------------------------------------

/** Idempotent: if this tenant already has any pipeline for "ticket", reuses
 * the first one instead of creating a second "Support" pipeline. Called both
 * at signup (new tenants) and from backfillDefaultTicketPipelines (existing
 * tenants), so it has to be safe to call more than once. */
export async function ensureDefaultTicketPipeline(db: TenantDb, tenantId: string) {
  const existing = await listPipelines(db, tenantId, "ticket");
  if (existing.length > 0) return existing[0];

  const pipeline = await createPipeline(db, {
    tenantId,
    objectTypeName: "ticket",
    name: DEFAULT_PIPELINE_NAME,
    isDefault: true,
    actorType: "SYSTEM",
    actorId: "system:help_desk_bootstrap",
  });

  for (const [index, name] of DEFAULT_STAGE_NAMES.entries()) {
    await addStage(db, {
      tenantId,
      pipelineId: pipeline.id,
      name,
      order: index,
      isClosedWon: name === "Closed",
    });
  }

  const [withStages] = await listPipelines(db, tenantId, "ticket");
  return withStages;
}

/** Boot-time sweep for tenants that existed before this feature shipped -
 * same per-tenant try/catch isolation as backfillObjectTypes, so one
 * tenant's failure can't abort the rest. */
export async function backfillDefaultTicketPipelines(): Promise<void> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  for (const tenant of tenants) {
    await withTenant(tenant.id, (db) => ensureDefaultTicketPipeline(db, tenant.id)).catch((err) => {
      console.error(`default ticket pipeline backfill failed for tenant ${tenant.id}`, err);
    });
  }
}

// ---------------------------------------------------------------------------
// Assignment rules CRUD - mirrors slaService.ts's shape exactly, swapping
// threshold/action for order/assigneeUserIds.
// ---------------------------------------------------------------------------

export async function listAssignmentRules(db: TenantDb, tenantId: string) {
  return db.ticketAssignmentRule.findMany({ where: { tenantId }, orderBy: { order: "asc" } });
}

export async function createAssignmentRule(
  db: TenantDb,
  params: {
    tenantId: string;
    name: string;
    order: number;
    conditionProperty: string;
    conditionOperator: ConditionOperator;
    conditionValue?: string;
    assigneeUserIds: string[];
  },
) {
  if (params.assigneeUserIds.length === 0) {
    throw new ValidationError("At least one assignee is required");
  }
  return db.ticketAssignmentRule.create({
    data: {
      tenantId: params.tenantId,
      name: params.name,
      order: params.order,
      conditionProperty: params.conditionProperty,
      conditionOperator: params.conditionOperator,
      conditionValue: params.conditionValue,
      assigneeUserIds: params.assigneeUserIds,
    },
  });
}

export async function updateAssignmentRule(
  db: TenantDb,
  params: {
    tenantId: string;
    ruleId: string;
    name?: string;
    order?: number;
    conditionProperty?: string;
    conditionOperator?: ConditionOperator;
    conditionValue?: string | null;
    assigneeUserIds?: string[];
  },
) {
  await db.ticketAssignmentRule.findFirstOrThrow({ where: { id: params.ruleId, tenantId: params.tenantId } });
  if (params.assigneeUserIds !== undefined && params.assigneeUserIds.length === 0) {
    throw new ValidationError("At least one assignee is required");
  }
  return db.ticketAssignmentRule.update({
    where: { id: params.ruleId },
    data: {
      ...(params.name !== undefined ? { name: params.name } : {}),
      ...(params.order !== undefined ? { order: params.order } : {}),
      ...(params.conditionProperty !== undefined ? { conditionProperty: params.conditionProperty } : {}),
      ...(params.conditionOperator !== undefined ? { conditionOperator: params.conditionOperator } : {}),
      ...(params.conditionValue !== undefined ? { conditionValue: params.conditionValue } : {}),
      ...(params.assigneeUserIds !== undefined ? { assigneeUserIds: params.assigneeUserIds } : {}),
    },
  });
}

export async function setAssignmentRuleActive(db: TenantDb, tenantId: string, ruleId: string, isActive: boolean) {
  await db.ticketAssignmentRule.findFirstOrThrow({ where: { id: ruleId, tenantId } });
  return db.ticketAssignmentRule.update({ where: { id: ruleId }, data: { isActive } });
}

export async function deleteAssignmentRule(db: TenantDb, tenantId: string, ruleId: string) {
  await db.ticketAssignmentRule.deleteMany({ where: { id: ruleId, tenantId } });
}

// ---------------------------------------------------------------------------
// Assignment - first matching active rule wins (by `order`), then the
// least-loaded candidate within that rule's pool. "Load" is open (non-closed)
// ticket count. No stored ENUM default exists for `status` (see
// seedDefaults.ts) - an absent status reads as "open" everywhere below.
// ---------------------------------------------------------------------------

/** owner_id is filtered at the DB level (cheap, exact JSON-path match);
 * "not closed" is evaluated in application code via matchesCondition, same
 * "fetch then filter" fallback listRecords already uses for anything
 * matchesFilter's operators can't express as a Prisma `where` clause -
 * there's no clean Prisma JSON-path "not equals" shape here, and an absent
 * `status` has to read as "open" (not "unknown"), which matchesCondition
 * already encodes correctly. */
async function countOpenTicketsForOwner(
  db: TenantDb,
  params: { tenantId: string; objectTypeId: string; ownerId: string },
): Promise<number> {
  const records = await db.crmRecord.findMany({
    where: {
      tenantId: params.tenantId,
      objectTypeId: params.objectTypeId,
      properties: { path: ["owner_id"], equals: params.ownerId },
    },
  });
  return records.filter((r) =>
    matchesCondition(r.properties as Record<string, unknown>, {
      property: "status",
      operator: "not_equals",
      value: TICKET_CLOSED_STATUS,
    }),
  ).length;
}

/** Evaluates active assignment rules in order, first match wins. Within
 * that rule's assigneeUserIds pool, picks whoever currently has the fewest
 * open tickets (least-loaded, not strict alternation - same reasoning as
 * bookingPagesService.ts's pickRotationHost: alternating turns can hand one
 * to someone already overloaded). Leaves the ticket unassigned (does not
 * throw) if no rule matches. */
export async function assignTicket(db: TenantDb, params: { tenantId: string; ticketId: string }) {
  const ticketType = await getObjectTypeByName(db, params.tenantId, "ticket");
  const ticket = await db.crmRecord.findFirstOrThrow({
    where: { id: params.ticketId, tenantId: params.tenantId, objectTypeId: ticketType.id },
  });
  const properties = ticket.properties as Record<string, unknown>;

  const rules = await db.ticketAssignmentRule.findMany({
    where: { tenantId: params.tenantId, isActive: true },
    orderBy: { order: "asc" },
  });

  const matchedRule = rules.find((rule) =>
    matchesCondition(properties, {
      property: rule.conditionProperty,
      operator: rule.conditionOperator as ConditionOperator,
      value: rule.conditionValue ?? undefined,
    }),
  );
  if (!matchedRule) return ticket;

  const candidates = (matchedRule.assigneeUserIds as unknown as string[]) ?? [];
  if (candidates.length === 0) return ticket;

  const loads = await Promise.all(
    candidates.map(async (userId) => ({
      userId,
      load: await countOpenTicketsForOwner(db, { tenantId: params.tenantId, objectTypeId: ticketType.id, ownerId: userId }),
    })),
  );
  loads.sort((a, b) => a.load - b.load);
  const chosen = loads[0].userId;

  return updateRecord(db, {
    tenantId: params.tenantId,
    recordId: ticket.id,
    properties: { owner_id: chosen },
    actorType: "SYSTEM",
    actorId: `ticket_assignment_rule:${matchedRule.id}`,
  });
}

// ---------------------------------------------------------------------------
// Staff-facing ticket creation/reply - the parallel to portalService.ts's
// customer-facing flow (createPortalTicket/createPortalTicketReply), same
// underlying ticket/ticket_reply object types and "reply_to" association
// label, but no contact-ownership check (any staff member in the tenant can
// touch any ticket) and author_type: "staff".
// ---------------------------------------------------------------------------

export async function createStaffTicket(
  db: TenantDb,
  params: { tenantId: string; properties: Record<string, unknown>; actorId: string },
) {
  const ticketType = await getObjectTypeByName(db, params.tenantId, "ticket");
  const pipeline = await ensureDefaultTicketPipeline(db, params.tenantId);
  const firstStage = pipeline.stages[0];

  const ticket = await createRecord(db, {
    tenantId: params.tenantId,
    objectTypeId: ticketType.id,
    properties: {
      ...params.properties,
      pipeline_id: pipeline.id,
      ...(firstStage ? { stage_id: firstStage.id } : {}),
    },
    actorType: "USER",
    actorId: params.actorId,
  });

  return assignTicket(db, { tenantId: params.tenantId, ticketId: ticket.id });
}

export async function addStaffTicketReply(
  db: TenantDb,
  params: { tenantId: string; ticketId: string; body: string; actorId: string },
) {
  const ticketType = await getObjectTypeByName(db, params.tenantId, "ticket");
  await db.crmRecord.findFirstOrThrow({
    where: { id: params.ticketId, tenantId: params.tenantId, objectTypeId: ticketType.id },
  });
  const replyType = await getObjectTypeByName(db, params.tenantId, "ticket_reply");
  const author = await db.user.findFirstOrThrow({ where: { id: params.actorId, tenantId: params.tenantId } });

  const reply = await createRecord(db, {
    tenantId: params.tenantId,
    objectTypeId: replyType.id,
    properties: { body: params.body, author_name: author.name, author_type: "staff" },
    actorType: "USER",
    actorId: params.actorId,
  });

  await createAssociation(db, {
    tenantId: params.tenantId,
    fromRecordId: params.ticketId,
    toRecordId: reply.id,
    fromObjectType: "ticket",
    toObjectType: "ticket_reply",
    label: "reply_to",
    actorType: "USER",
    actorId: params.actorId,
  });

  return reply;
}

/** A ticket's full reply thread (both customer and staff replies), oldest
 * first - same "fetch, filter to the reply object type, sort by createdAt"
 * pattern as portalService.ts's getPortalTicketDetail, just without the
 * contact-ownership gate. */
export async function getStaffTicketDetail(db: TenantDb, params: { tenantId: string; ticketId: string }) {
  const ticketType = await getObjectTypeByName(db, params.tenantId, "ticket");
  const replyType = await getObjectTypeByName(db, params.tenantId, "ticket_reply");
  const ticket = await db.crmRecord.findFirstOrThrow({
    where: { id: params.ticketId, tenantId: params.tenantId, objectTypeId: ticketType.id },
  });

  const associations = await listAssociationsForRecord(db, params.tenantId, params.ticketId);
  const replies = associations
    .map((a) => (a.fromRecordId === params.ticketId ? a.toRecord : a.fromRecord))
    .filter((r) => r.objectTypeId === replyType.id)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

  return { ticket, replies };
}

/** Tickets owned by `userId` that aren't closed, newest first - the "my
 * open tickets" view. Same owner_id DB-level filter + app-level status
 * filter as countOpenTicketsForOwner above. */
export async function listMyOpenTickets(db: TenantDb, params: { tenantId: string; userId: string }) {
  const ticketType = await getObjectTypeByName(db, params.tenantId, "ticket");
  const records = await db.crmRecord.findMany({
    where: {
      tenantId: params.tenantId,
      objectTypeId: ticketType.id,
      properties: { path: ["owner_id"], equals: params.userId },
    },
    orderBy: { createdAt: "desc" },
  });
  return records.filter((r) =>
    matchesCondition(r.properties as Record<string, unknown>, {
      property: "status",
      operator: "not_equals",
      value: TICKET_CLOSED_STATUS,
    }),
  );
}

export async function setTicketStatus(
  db: TenantDb,
  params: { tenantId: string; ticketId: string; status: string; actorId: string },
) {
  const ticketType = await getObjectTypeByName(db, params.tenantId, "ticket");
  await db.crmRecord.findFirstOrThrow({
    where: { id: params.ticketId, tenantId: params.tenantId, objectTypeId: ticketType.id },
  });
  return updateRecord(db, {
    tenantId: params.tenantId,
    recordId: params.ticketId,
    properties: { status: params.status },
    actorType: "USER",
    actorId: params.actorId,
  });
}

/** Manual override of the auto-assignment - verifies the ticket exists for
 * this tenant first (findFirstOrThrow), same "fail loudly on a bad id"
 * posture as every other service in this codebase. */
export async function reassignTicket(
  db: TenantDb,
  params: { tenantId: string; ticketId: string; ownerId: string; actorId: string },
) {
  const ticketType = await getObjectTypeByName(db, params.tenantId, "ticket");
  await db.crmRecord.findFirstOrThrow({
    where: { id: params.ticketId, tenantId: params.tenantId, objectTypeId: ticketType.id },
  });
  return updateRecord(db, {
    tenantId: params.tenantId,
    recordId: params.ticketId,
    properties: { owner_id: params.ownerId },
    actorType: "USER",
    actorId: params.actorId,
  });
}
