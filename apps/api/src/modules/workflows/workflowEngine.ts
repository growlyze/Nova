import type { TenantDb } from "@nova/db";
import type { ActorType, WorkflowAction as WorkflowActionRow } from "@prisma/client";
import { recordAudit } from "../audit/auditService.js";
import { createRecord, updateRecord } from "../records/recordsService.js";
import { createAssociation } from "../associations/associationsService.js";
import { renderTemplate, sendEmail } from "../email/emailSender.js";
import { dispatchWebhookEvent, type PublicWebhookEvent } from "../webhooks/webhookDispatchService.js";
import { matchesCondition, matchesFilter, type FilterCondition, type FilterConfig } from "../../lib/conditionMatching.js";
import { assertPublicHttpUrl } from "../../lib/urlSafety.js";
import { safeFetch } from "../../lib/safeFetch.js";
import { runSandboxedCode } from "../../lib/sandboxedCodeRunner.js";
import { getDecryptedSlackWebhookUrl, SlackNotConnectedError, SlackRequestFailedError } from "../slack/slackIntegrationService.js";
import { sendSms } from "../sms/smsService.js";
import { enrollRecord } from "../email/sequencesService.js";
import { registerContact } from "../marketingEvents/marketingEventsService.js";
import {
  recordWorkflowRun,
  summarizeSkipReason,
  summarizeStepAction,
  type WorkflowRunPauseInput,
  type WorkflowRunStepInput,
} from "./workflowRunsService.js";

export type TriggerEvent =
  | "record_created"
  | "property_changed"
  | "association_created"
  | "list_membership_changed"
  | "email_opened"
  | "email_clicked"
  | "call_logged"
  | "sms_received"
  | "date_reached";

/** Bridges this engine's internal trigger names to the public webhook event
 * names a tenant subscribes to - kept distinct so the public API surface
 * doesn't have to change if internal trigger naming ever does. Partial, not
 * a full Record: "list_membership_changed" (added 2026-12-10) is a
 * synthetic, internally-derived event (see detectDynamicListTransitions
 * below) with no corresponding PublicWebhookEvent - adding one is a
 * separate, orthogonal feature (the outbound webhook subscription surface)
 * not needed to close the HubSpot "Memberships" trigger gap this closes. */
const WEBHOOK_EVENT_MAP: Partial<Record<TriggerEvent, PublicWebhookEvent>> = {
  record_created: "record.created",
  property_changed: "record.updated",
  association_created: "association.created",
};

/** Hard ceiling on cascades (workflow A updates a record, which fires workflow
 * B, which updates another record, ...). This is a safety net, not real cycle
 * detection - see docs/ROADMAP.md. */
const MAX_TRIGGER_DEPTH = 5;

export interface TriggerContext {
  tenantId: string;
  objectTypeId: string;
  recordId: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  actorType: ActorType;
  actorId: string;
}

interface PropertyChangedTriggerConfig {
  propertyName?: string;
  toValue?: unknown;
}

interface ListMembershipTriggerConfig {
  listId?: string;
  direction?: "entered" | "exited";
}

function matchesTriggerConfig(
  event: TriggerEvent,
  triggerConfig: unknown,
  ctx: TriggerContext,
): boolean {
  if (event === "list_membership_changed") {
    const config = (triggerConfig ?? {}) as ListMembershipTriggerConfig;
    // `ctx.after` here isn't record properties (unlike every other event) -
    // it's the synthetic {listId, direction} payload detectDynamicListTransitions
    // / listsService.ts's addToStaticList/removeFromStaticList build for
    // this event specifically.
    const after = ctx.after as { listId?: string; direction?: string } | undefined;
    if (!config.listId || !after?.listId || config.listId !== after.listId) return false;
    if (config.direction && config.direction !== after.direction) return false;
    return true;
  }
  if (event !== "property_changed") return true;
  const config = (triggerConfig ?? {}) as PropertyChangedTriggerConfig;
  if (!config.propertyName) return true; // no filter configured -> any property change matches
  const before = ctx.before?.[config.propertyName];
  const after = ctx.after?.[config.propertyName];
  if (before === after) return false; // the property this trigger cares about didn't change
  if (config.toValue !== undefined && after !== config.toValue) return false;
  return true;
}

interface ScopeConfig {
  target?: "self" | "associated";
  label?: string;
}

/**
 * Resolves which record(s) an action applies to from its REQUIRED scopeConfig.
 * There is no "all associated records" default - "associated" always names an
 * explicit label, or this throws. This is the direct fix for the HubSpot
 * lifecycle-stage bug documented in docs/ARCHITECTURE.md.
 */
async function resolveTargetRecordIds(
  db: TenantDb,
  ctx: TriggerContext,
  scopeConfig: unknown,
): Promise<string[]> {
  const scope = (scopeConfig ?? {}) as ScopeConfig;
  const target = scope.target ?? "self";

  if (target === "self") return [ctx.recordId];

  if (target === "associated") {
    if (!scope.label) {
      throw new Error('scopeConfig.target "associated" requires an explicit "label"');
    }
    const associations = await db.association.findMany({
      where: {
        tenantId: ctx.tenantId,
        label: scope.label,
        OR: [{ fromRecordId: ctx.recordId }, { toRecordId: ctx.recordId }],
      },
    });
    return associations.map((a) => (a.fromRecordId === ctx.recordId ? a.toRecordId : a.fromRecordId));
  }

  throw new Error(`Unknown scopeConfig.target "${target}"`);
}

/**
 * If/then gate (added 2026-11-30): an action with no `condition` runs
 * unconditionally, exactly as before this existed. When set, it's checked
 * against the triggering record's CURRENT properties fetched fresh from
 * the DB - not `ctx.after`, which is only the full property set for
 * record_created/property_changed and just `{label, toRecordId}` for
 * association_created. Fetching fresh is correct for all three triggers
 * and reflects anything an earlier action in the same run already wrote.
 */
async function actionConditionMatches(db: TenantDb, action: WorkflowActionRow, ctx: TriggerContext): Promise<boolean> {
  if (!action.condition) return true;
  const record = await db.crmRecord.findUnique({ where: { id: ctx.recordId } });
  if (!record) return false;
  return matchesCondition(record.properties as Record<string, unknown>, action.condition as unknown as FilterCondition);
}

/**
 * Goal criteria (added 2026-12-09, see docs/ARCHITECTURE.md -> "Workflow
 * goal criteria + re-enrollment") - same "fetch fresh, not ctx.after"
 * reasoning as actionConditionMatches above. Checked once at enrollment
 * (evaluateTriggers, below) and again when a WAITING run wakes up
 * (workflowDelayProcessor.ts, which already has the record fetched fresh
 * for its own purposes and calls matchesFilter directly rather than this
 * helper - this one exists for the enrollment-time check, which doesn't
 * otherwise fetch the record at all).
 */
async function recordMatchesGoal(db: TenantDb, ctx: TriggerContext, goalCondition: FilterConfig): Promise<boolean> {
  const record = await db.crmRecord.findUnique({ where: { id: ctx.recordId } });
  if (!record) return false;
  return matchesFilter(record.properties as Record<string, unknown>, goalCondition);
}

/** Territory-based record routing (added 2026-12-14, see
 * docs/ARCHITECTURE.md -> "Territory-based record routing") - one entry in
 * a "rotate_owner" action's `rules` list. Same shape as a `BranchArm`'s
 * condition (a single FilterCondition, `null` meaning "always matches" -
 * the catch-all, which should be last), plus its own pool - exactly
 * `rotate_owner`'s existing teamId/userIds fields, just one per rule
 * instead of one for the whole action. */
export interface TerritoryRule {
  id: string;
  label: string;
  condition: FilterCondition | null;
  teamId?: string;
  userIds?: string[];
}

interface RotateOwnerConfig {
  teamId?: string;
  userIds?: string[];
  strategy?: "round_robin" | "random" | "load_balanced";
  fallbackUserId?: string;
  lastAssignedIndex?: number;
  /** When present and non-empty, routes each target record to the pool of
   * the first rule whose condition matches ITS OWN properties, instead of
   * every target sharing the single teamId/userIds pool above (which are
   * then unused). A record matching no rule, or whose matched rule's pool
   * is empty, falls back to `fallbackUserId` - required whenever `rules`
   * is used. */
  rules?: TerritoryRule[];
  /** Round-robin position per rule id, so each territory's rotation is
   * independent of the others - same "persist onto the action's own JSON
   * config" convention as the single-pool `lastAssignedIndex` above. */
  ruleLastAssignedIndex?: Record<string, number>;
}

/** Picks one owner from `candidates` for a single target record, per
 * `strategy` - the exact same three strategies `rotate_owner` has always
 * supported, factored out so the territory-rules path (one pool per
 * matched rule) and the original single-pool path can share this instead
 * of duplicating it. Returns `nextIndex` only for round_robin (the
 * caller persists it; random/load_balanced have no position to track). */
async function pickRotationOwner(
  db: TenantDb,
  ctx: TriggerContext,
  candidates: string[],
  strategy: "round_robin" | "random" | "load_balanced",
  lastIndex: number,
): Promise<{ ownerId: string; nextIndex?: number }> {
  if (strategy === "random") {
    return { ownerId: candidates[Math.floor(Math.random() * candidates.length)] };
  }
  if (strategy === "load_balanced") {
    // "Load" = how many records of this object type each candidate
    // already owns, tenant-wide - same reasoning as the single-pool path.
    const counts = await Promise.all(
      candidates.map((candidateId) =>
        db.crmRecord.count({
          where: { tenantId: ctx.tenantId, objectTypeId: ctx.objectTypeId, properties: { path: ["owner_id"], equals: candidateId } },
        }),
      ),
    );
    let bestIndex = 0;
    for (let i = 1; i < counts.length; i++) {
      if (counts[i] < counts[bestIndex]) bestIndex = i;
    }
    return { ownerId: candidates[bestIndex] };
  }
  const nextIndex = (lastIndex + 1) % candidates.length;
  return { ownerId: candidates[nextIndex], nextIndex };
}

/** Exported for direct unit testing (constructing a WorkflowActionRow-shaped
 * object and calling this skips the full trigger-matching machinery -
 * see workflowEngine.test.ts). Does NOT handle "delay" - that action type
 * can suspend a run rather than just running to completion or failure, so
 * it's handled specially by executeActionsFrom below, before this is ever
 * called; reaching the switch's default case below with "delay" would be a
 * bug in that caller, not a normal error path. */
export async function runAction(
  db: TenantDb,
  action: WorkflowActionRow,
  ctx: TriggerContext,
  depth: number,
): Promise<void> {
  switch (action.actionType) {
    case "update_property": {
      const config = action.config as { propertyName?: string; value?: unknown };
      if (!config.propertyName) throw new Error('update_property action is missing "propertyName"');
      const targetIds = await resolveTargetRecordIds(db, ctx, action.scopeConfig);
      for (const targetId of targetIds) {
        await updateRecord(db, {
          tenantId: ctx.tenantId,
          recordId: targetId,
          properties: { [config.propertyName]: config.value },
          actorType: "SYSTEM",
          actorId: `workflow-action:${action.id}`,
          triggerChainDepth: depth + 1,
        });
      }
      return;
    }
    case "create_record": {
      const config = action.config as { objectTypeName?: string; properties?: Record<string, unknown> };
      if (!config.objectTypeName || !config.properties) {
        throw new Error('create_record action requires "objectTypeName" and "properties"');
      }
      const objectType = await db.objectTypeDefinition.findUniqueOrThrow({
        where: { tenantId_name: { tenantId: ctx.tenantId, name: config.objectTypeName } },
      });
      const created = await createRecord(db, {
        tenantId: ctx.tenantId,
        objectTypeId: objectType.id,
        properties: config.properties,
        actorType: "SYSTEM",
        actorId: `workflow-action:${action.id}`,
        triggerChainDepth: depth + 1,
      });

      // scopeConfig.target "associated" also links the new record back to
      // the triggering record under that label - "self" creates it unlinked.
      const scope = (action.scopeConfig ?? {}) as ScopeConfig;
      if (scope.target === "associated") {
        if (!scope.label) throw new Error('scopeConfig.target "associated" requires an explicit "label"');
        const triggerObjectType = await db.objectTypeDefinition.findUniqueOrThrow({ where: { id: ctx.objectTypeId } });
        await createAssociation(db, {
          tenantId: ctx.tenantId,
          fromRecordId: ctx.recordId,
          toRecordId: created.id,
          fromObjectType: triggerObjectType.name,
          toObjectType: config.objectTypeName,
          label: scope.label,
          actorType: "SYSTEM",
          actorId: `workflow-action:${action.id}`,
        });
      }
      return;
    }

    case "create_association": {
      const config = action.config as { toRecordId?: string; toObjectType?: string; label?: string };
      if (!config.toRecordId || !config.toObjectType || !config.label) {
        throw new Error('create_association action requires "toRecordId", "toObjectType", and "label"');
      }
      const triggerObjectType = await db.objectTypeDefinition.findUniqueOrThrow({ where: { id: ctx.objectTypeId } });
      const fromIds = await resolveTargetRecordIds(db, ctx, action.scopeConfig);
      for (const fromRecordId of fromIds) {
        await createAssociation(db, {
          tenantId: ctx.tenantId,
          fromRecordId,
          toRecordId: config.toRecordId,
          fromObjectType: triggerObjectType.name,
          toObjectType: config.toObjectType,
          label: config.label,
          actorType: "SYSTEM",
          actorId: `workflow-action:${action.id}`,
        });
      }
      return;
    }

    case "send_email": {
      const config = action.config as { subject?: string; body?: string };
      if (!config.subject || !config.body) {
        throw new Error('send_email action requires "subject" and "body"');
      }
      const targetIds = await resolveTargetRecordIds(db, ctx, action.scopeConfig);
      for (const targetId of targetIds) {
        const record = await db.crmRecord.findUniqueOrThrow({ where: { id: targetId } });
        const properties = record.properties as Record<string, unknown>;
        const toAddress = properties.email;
        if (typeof toAddress !== "string" || !toAddress) {
          throw new Error(`Record ${targetId} has no "email" property to send to`);
        }
        await sendEmail(db, {
          tenantId: ctx.tenantId,
          toAddress,
          subject: renderTemplate(config.subject, properties),
          body: renderTemplate(config.body, properties),
          recordId: targetId,
        });
      }
      return;
    }

    case "call_webhook": {
      const config = action.config as { url?: string; extraPayload?: Record<string, unknown> };
      if (!config.url) throw new Error('call_webhook action is missing "url"');
      assertPublicHttpUrl(config.url);

      const targetIds = await resolveTargetRecordIds(db, ctx, action.scopeConfig);
      for (const targetId of targetIds) {
        const record = await db.crmRecord.findUniqueOrThrow({ where: { id: targetId } });
        const body = JSON.stringify({
          objectType: ctx.objectTypeId,
          recordId: record.id,
          properties: record.properties,
          ...config.extraPayload,
        });
        // safeFetch (lib/safeFetch.ts) both re-validates at the exact
        // moment of connecting - closing assertPublicHttpUrl's documented
        // DNS-rebinding gap - and carries its own timeout: this action
        // runs inside the same db transaction as the record mutation that
        // triggered it, which has its own ~5s timeout, and an
        // unresponsive endpoint used to blow that and fail the entire
        // transaction, not just this action, before that timeout existed.
        const res = await safeFetch(config.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        });
        if (!res.ok) {
          throw new Error(`call_webhook to ${config.url} failed with status ${res.status}`);
        }
      }
      return;
    }

    case "send_slack_message": {
      const config = action.config as { template?: string };
      if (!config.template) throw new Error('send_slack_message action is missing "template"');

      const webhookUrl = await getDecryptedSlackWebhookUrl(db, ctx.tenantId);
      if (!webhookUrl) {
        throw new SlackNotConnectedError("Slack is not connected for this tenant - connect it from the Marketplace first.");
      }

      const targetIds = await resolveTargetRecordIds(db, ctx, action.scopeConfig);
      for (const targetId of targetIds) {
        const record = await db.crmRecord.findUniqueOrThrow({ where: { id: targetId } });
        const properties = record.properties as Record<string, unknown>;
        const text = renderTemplate(config.template, properties);
        // Same safeFetch/DNS-rebinding reasoning as call_webhook above -
        // the URL here is this app's own encrypted storage, not tenant
        // input at call time, but it's still an outbound POST to a
        // stored external URL, so the same dispatch-time guard applies.
        const res = await safeFetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
        });
        if (!res.ok) {
          throw new SlackRequestFailedError(`send_slack_message failed with status ${res.status}`);
        }
      }
      return;
    }

    case "send_sms": {
      const config = action.config as { body?: string };
      if (!config.body) throw new Error('send_sms action is missing "body"');
      const targetIds = await resolveTargetRecordIds(db, ctx, action.scopeConfig);
      for (const targetId of targetIds) {
        const record = await db.crmRecord.findUniqueOrThrow({ where: { id: targetId } });
        const properties = record.properties as Record<string, unknown>;
        const toNumber = properties.phone;
        if (typeof toNumber !== "string" || !toNumber) {
          throw new Error(`Record ${targetId} has no "phone" property to text`);
        }
        const result = await sendSms(db, {
          tenantId: ctx.tenantId,
          recordId: targetId,
          toNumber,
          body: renderTemplate(config.body, properties),
          actorId: `workflow-action:${action.id}`,
        });
        // sendSms itself never throws for a Twilio-side send failure (same
        // contract as placeCall, for the direct UI caller) - but a workflow
        // action SHOULD surface that as a failed step, matching send_email/
        // call_webhook's own throw-on-failure behavior, hence this check.
        if (result.status === "FAILED") {
          throw new Error(`send_sms to ${toNumber} failed${result.errorCode ? ` (${result.errorCode})` : ""}`);
        }
      }
      return;
    }

    case "run_code": {
      const config = action.config as { code?: string; timeoutMs?: number };
      if (!config.code) throw new Error('run_code action is missing "code"');

      const targetIds = await resolveTargetRecordIds(db, ctx, action.scopeConfig);
      for (const targetId of targetIds) {
        const record = await db.crmRecord.findUniqueOrThrow({ where: { id: targetId } });
        const updates = await runSandboxedCode({
          code: config.code,
          properties: record.properties as Record<string, unknown>,
          timeoutMs: config.timeoutMs,
        });
        if (Object.keys(updates).length === 0) continue;
        await updateRecord(db, {
          tenantId: ctx.tenantId,
          recordId: targetId,
          properties: updates,
          actorType: "SYSTEM",
          actorId: `workflow-action:${action.id}`,
          triggerChainDepth: depth + 1,
        });
      }
      return;
    }

    case "enroll_in_sequence": {
      const config = action.config as { sequenceId?: string };
      if (!config.sequenceId) throw new Error('enroll_in_sequence action is missing "sequenceId"');
      const targetIds = await resolveTargetRecordIds(db, ctx, action.scopeConfig);
      for (const targetId of targetIds) {
        // Checked before inserting, not caught after - enrollRecord itself
        // isn't idempotent (EmailSequenceEnrollment's [sequenceId,
        // recordId] unique constraint - see sequencesService.ts), and the
        // whole trigger evaluation runs inside one DB transaction
        // (withTenant), where letting a unique-violation reach Postgres
        // would abort that transaction outright - every later statement in
        // the same run (audit rows, the step/run bookkeeping itself) would
        // then fail with "current transaction is aborted", not just this
        // one action. A re-enrolling workflow re-running this action for a
        // record still mid-sequence is an expected case, so this is a
        // no-op, not a failure.
        const alreadyEnrolled = await db.emailSequenceEnrollment.findUnique({
          where: { sequenceId_recordId: { sequenceId: config.sequenceId, recordId: targetId } },
        });
        if (alreadyEnrolled) continue;
        await enrollRecord(db, {
          tenantId: ctx.tenantId,
          sequenceId: config.sequenceId,
          recordId: targetId,
          actorType: "SYSTEM",
          actorId: `workflow-action:${action.id}`,
        });
      }
      return;
    }

    case "rotate_owner": {
      const config = action.config as RotateOwnerConfig;
      const strategy = config.strategy ?? "round_robin";
      const targetIds = await resolveTargetRecordIds(db, ctx, action.scopeConfig);

      // Territory-based routing (added 2026-12-14, see
      // docs/ARCHITECTURE.md -> "Territory-based record routing") - rules
      // present means the pool is chosen PER TARGET RECORD by matching its
      // own properties against `rules` in array order (first match wins,
      // same precedence as a "branch" action's arms), instead of every
      // target sharing one fixed teamId/userIds pool. No rules (the
      // original, still-supported shape) behaves exactly as before this
      // feature - a single pool for every target.
      if (config.rules && config.rules.length > 0) {
        if (!config.fallbackUserId) {
          throw new Error('rotate_owner action with "rules" requires a "fallbackUserId"');
        }
        const ruleLastAssignedIndex = { ...(config.ruleLastAssignedIndex ?? {}) };
        let indexChanged = false;

        for (const targetId of targetIds) {
          const record = await db.crmRecord.findUnique({ where: { id: targetId } });
          const properties = (record?.properties as Record<string, unknown>) ?? {};
          const rule = config.rules.find((r) => r.condition === null || matchesCondition(properties, r.condition));

          const candidates = rule
            ? rule.teamId
              ? (await db.teamMembership.findMany({ where: { tenantId: ctx.tenantId, teamId: rule.teamId }, select: { userId: true } })).map(
                  (m) => m.userId,
                )
              : (rule.userIds ?? [])
            : [];

          let ownerId = config.fallbackUserId;
          if (rule && candidates.length > 0) {
            const picked = await pickRotationOwner(db, ctx, candidates, strategy, ruleLastAssignedIndex[rule.id] ?? -1);
            ownerId = picked.ownerId;
            if (picked.nextIndex !== undefined) {
              ruleLastAssignedIndex[rule.id] = picked.nextIndex;
              indexChanged = true;
            }
          }

          await updateRecord(db, {
            tenantId: ctx.tenantId,
            recordId: targetId,
            properties: { owner_id: ownerId },
            actorType: "SYSTEM",
            actorId: `workflow-action:${action.id}`,
            triggerChainDepth: depth + 1,
          });
        }

        if (indexChanged) {
          await db.workflowAction.update({ where: { id: action.id }, data: { config: { ...config, ruleLastAssignedIndex } as object } });
        }
        return;
      }

      if (!config.teamId && (!config.userIds || config.userIds.length === 0)) {
        throw new Error('rotate_owner action requires either "teamId" or a non-empty "userIds"');
      }

      const candidates = config.teamId
        ? (await db.teamMembership.findMany({ where: { tenantId: ctx.tenantId, teamId: config.teamId }, select: { userId: true } })).map(
            (m) => m.userId,
          )
        : config.userIds!;

      // Empty pool (e.g. a team with no members) falls back to the
      // required fallback owner for every target - same shape as
      // HubSpot's own "pool unavailable" behavior, just without an
      // availability concept to model here.
      if (candidates.length === 0) {
        if (!config.fallbackUserId) {
          throw new Error('rotate_owner action\'s pool is empty and no "fallbackUserId" is configured');
        }
        for (const targetId of targetIds) {
          await updateRecord(db, {
            tenantId: ctx.tenantId,
            recordId: targetId,
            properties: { owner_id: config.fallbackUserId },
            actorType: "SYSTEM",
            actorId: `workflow-action:${action.id}`,
            triggerChainDepth: depth + 1,
          });
        }
        return;
      }

      // round_robin's position is persisted onto the action's own config
      // (same JSON column every other action type's config already lives
      // in - no new model/migration needed) so the next run continues
      // where this one left off, rather than always starting at index 0.
      let nextIndex = typeof config.lastAssignedIndex === "number" ? config.lastAssignedIndex : -1;
      for (const targetId of targetIds) {
        let ownerId: string;
        if (strategy === "random") {
          ownerId = candidates[Math.floor(Math.random() * candidates.length)];
        } else if (strategy === "load_balanced") {
          // "Load" = how many records of this object type each candidate
          // already owns, tenant-wide - not just among this run's
          // targets, so a fresh workflow run still spreads evenly against
          // whatever a candidate was already carrying.
          const counts = await Promise.all(
            candidates.map((candidateId) =>
              db.crmRecord.count({
                where: { tenantId: ctx.tenantId, objectTypeId: ctx.objectTypeId, properties: { path: ["owner_id"], equals: candidateId } },
              }),
            ),
          );
          let bestIndex = 0;
          for (let i = 1; i < counts.length; i++) {
            if (counts[i] < counts[bestIndex]) bestIndex = i;
          }
          ownerId = candidates[bestIndex];
        } else {
          nextIndex = (nextIndex + 1) % candidates.length;
          ownerId = candidates[nextIndex];
        }

        await updateRecord(db, {
          tenantId: ctx.tenantId,
          recordId: targetId,
          properties: { owner_id: ownerId },
          actorType: "SYSTEM",
          actorId: `workflow-action:${action.id}`,
          triggerChainDepth: depth + 1,
        });
      }

      if (strategy === "round_robin") {
        await db.workflowAction.update({ where: { id: action.id }, data: { config: { ...config, lastAssignedIndex: nextIndex } as object } });
      }
      return;
    }

    case "register_for_marketing_event": {
      const config = action.config as { eventId?: string };
      if (!config.eventId) throw new Error('register_for_marketing_event action is missing "eventId"');
      const targetIds = await resolveTargetRecordIds(db, ctx, action.scopeConfig);
      for (const targetId of targetIds) {
        // registerContact is itself idempotent (a re-triggered workflow
        // re-running this for an already-registered contact is a no-op,
        // not a failure) - same posture as enroll_in_sequence above.
        await registerContact(db, {
          tenantId: ctx.tenantId,
          eventId: config.eventId,
          contactId: targetId,
          actorType: "SYSTEM",
          actorId: `workflow-action:${action.id}`,
        });
      }
      return;
    }

    default:
      throw new Error(`Unknown action type "${action.actionType}"`);
  }
}

export interface BranchArm {
  id: string;
  label: string;
  /** null = the "else"/default arm - always matches, should be last. */
  condition: FilterCondition | null;
}

/** Evaluates a "branch" action's arms in array order, first match wins -
 * exactly the same precedence as a normal if/elseif/.../else chain. An arm
 * with `condition: null` always matches (the "else" catch-all) - the caller
 * decides where to put it, this just checks in order. Returns null when no
 * arm matched (no default arm present), in which case nothing "inside" this
 * branch runs and execution falls straight through to the join point. */
function resolveBranchArm(properties: Record<string, unknown>, arms: BranchArm[]): BranchArm | null {
  for (const arm of arms) {
    if (arm.condition === null || matchesCondition(properties, arm.condition)) return arm;
  }
  return null;
}

export interface ActionRunResult {
  steps: WorkflowRunStepInput[];
  /** Set only when a "delay" action was reached - see "Workflow delay
   * action" in docs/ARCHITECTURE.md. The caller must persist a WAITING
   * WorkflowRun (or update an already-WAITING one) with this and stop;
   * workflowDelayProcessor.ts's poller resumes execution later by calling
   * this same function again with `fromOrderExclusive` set to
   * `resumeActionOrder`. */
  pausedAt?: Pick<WorkflowRunPauseInput, "resumeAt" | "resumeActionOrder">;
  /** Multi-path branching (added 2026-12-10, see docs/ARCHITECTURE.md ->
   * "Workflow branching") - every branch arm id that has won so far in this
   * run, INCLUDING ones carried over from `resolvedArmIds` on entry. The
   * caller persists this onto WorkflowRun.resolvedBranchArmIds so a run that
   * pauses on a later delay action resumes with the same arms still
   * "active" - a `branch` action only ever resolves once per run. */
  resolvedArmIds: string[];
}

/**
 * Runs a workflow's actions in ascending `order`, skipping any whose order
 * is <= `fromOrderExclusive` (pass -1 to run every action - `order` is
 * always >= 0, see addWorkflowAction/addSequenceStep's shared
 * max(order)+1 convention). Stops immediately when a "delay" action's own
 * condition matches, WITHOUT running anything after it, and reports where
 * to resume via `pausedAt` instead of throwing or completing - the only
 * action type that can suspend a run rather than running to completion or
 * failure.
 *
 * Shared by evaluateTriggers (the normal synchronous path, triggered
 * in-transaction by a record mutation, `fromOrderExclusive = -1`) and
 * workflowDelayProcessor.ts's poller (resuming an already-WAITING run,
 * `fromOrderExclusive = that run's resumeActionOrder`) - extracted so
 * resuming is calling the exact same per-action logic a fresh run uses,
 * not a second hand-written copy of it.
 *
 * `resolvedArmIds` (added 2026-12-10, multi-path branching - see
 * docs/ARCHITECTURE.md -> "Workflow branching") seeds which branch arms
 * have already won in this run: empty for a fresh run, or the WorkflowRun's
 * own `resolvedBranchArmIds` when resuming after a delay (a `branch` action
 * resolves only once per run, so a resume must not re-evaluate one it
 * already passed).
 */
export async function executeActionsFrom(
  db: TenantDb,
  workflow: { id: string; actions: WorkflowActionRow[] },
  ctx: TriggerContext,
  depth: number,
  fromOrderExclusive: number,
  resolvedArmIds: string[] = [],
): Promise<ActionRunResult> {
  const steps: WorkflowRunStepInput[] = [];
  const executingArmIds = new Set(resolvedArmIds);

  for (const action of workflow.actions) {
    if (action.order <= fromOrderExclusive) continue;

    // Branch scoping (added 2026-12-10): an action tagged with a
    // `branchArmId` only runs if that arm already won - checked ahead of
    // the action's own `condition` gate below (both apply independently;
    // an arm-scoped action can still have its own if/then on top).
    if (action.branchArmId && !executingArmIds.has(action.branchArmId)) continue;

    try {
      if (!(await actionConditionMatches(db, action, ctx))) {
        await recordAudit(db, {
          tenantId: ctx.tenantId,
          actorType: "SYSTEM",
          actorId: `workflow:${workflow.id}`,
          action: "workflow.action.skipped",
          objectType: ctx.objectTypeId,
          recordId: ctx.recordId,
          after: { actionType: action.actionType, condition: action.condition },
        });
        steps.push({
          actionId: action.id,
          actionType: action.actionType,
          order: action.order,
          status: "SKIPPED",
          summary: summarizeSkipReason(action.condition as unknown as FilterCondition),
        });
        continue;
      }

      if (action.actionType === "branch") {
        const config = action.config as { arms?: BranchArm[] };
        const arms = config.arms ?? [];
        const record = await db.crmRecord.findUniqueOrThrow({ where: { id: ctx.recordId } });
        const matched = resolveBranchArm(record.properties as Record<string, unknown>, arms);
        if (matched) executingArmIds.add(matched.id);

        await recordAudit(db, {
          tenantId: ctx.tenantId,
          actorType: "SYSTEM",
          actorId: `workflow:${workflow.id}`,
          action: "workflow.action.branch",
          objectType: ctx.objectTypeId,
          recordId: ctx.recordId,
          after: { matchedArmId: matched?.id ?? null, matchedLabel: matched?.label ?? null },
        });
        steps.push({
          actionId: action.id,
          actionType: action.actionType,
          order: action.order,
          status: "RAN",
          summary: matched ? `Branch: matched "${matched.label}"` : "Branch: no path matched",
        });
        continue;
      }

      if (action.actionType === "delay") {
        const config = action.config as { durationHours?: number };
        if (typeof config.durationHours !== "number" || config.durationHours <= 0) {
          throw new Error('delay action requires a positive "durationHours"');
        }
        const resumeAt = new Date(Date.now() + config.durationHours * 3600_000);
        await recordAudit(db, {
          tenantId: ctx.tenantId,
          actorType: "SYSTEM",
          actorId: `workflow:${workflow.id}`,
          action: "workflow.action.delay",
          objectType: ctx.objectTypeId,
          recordId: ctx.recordId,
          after: { durationHours: config.durationHours, resumeAt: resumeAt.toISOString() },
        });
        steps.push({
          actionId: action.id,
          actionType: action.actionType,
          order: action.order,
          status: "RAN",
          summary: `Waiting ${config.durationHours}h (resumes ${resumeAt.toISOString()})`,
        });
        return { steps, pausedAt: { resumeAt, resumeActionOrder: action.order }, resolvedArmIds: [...executingArmIds] };
      }

      await runAction(db, action, ctx, depth);
      await recordAudit(db, {
        tenantId: ctx.tenantId,
        actorType: "SYSTEM",
        actorId: `workflow:${workflow.id}`,
        action: `workflow.action.${action.actionType}`,
        objectType: ctx.objectTypeId,
        recordId: ctx.recordId,
        after: { config: action.config, scopeConfig: action.scopeConfig },
      });
      steps.push({
        actionId: action.id,
        actionType: action.actionType,
        order: action.order,
        status: "RAN",
        summary: summarizeStepAction(action.actionType, action.config as Record<string, unknown>),
      });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      await recordAudit(db, {
        tenantId: ctx.tenantId,
        actorType: "SYSTEM",
        actorId: `workflow:${workflow.id}`,
        action: "workflow.action.failed",
        objectType: ctx.objectTypeId,
        recordId: ctx.recordId,
        after: { actionType: action.actionType, error: errorMessage },
      });
      steps.push({
        actionId: action.id,
        actionType: action.actionType,
        order: action.order,
        status: "FAILED",
        summary: summarizeStepAction(action.actionType, action.config as Record<string, unknown>),
        errorMessage,
      });
    }
  }

  return { steps, resolvedArmIds: [...executingArmIds] };
}

/**
 * DYNAMIC lists (lists/listsService.ts) have no stored membership - it's
 * recomputed from filterConfig on every read, same "never a stale cached
 * counter" philosophy as rollups. So unlike a STATIC list (whose
 * enter/exit is an explicit write - see addToStaticList/removeFromStaticList
 * below), a DYNAMIC list's membership can only change as a SIDE EFFECT of a
 * record being created or having a property changed - this diffs
 * "would this record have matched before" vs "does it match now" for every
 * DYNAMIC list on the record's object type, right after evaluateTriggers'
 * own direct-match workflows have run for the real event. A record with no
 * `before` (record_created) is treated as not-a-member beforehand, same
 * "didn't exist yet" reasoning as a brand-new row having no prior state.
 */
async function detectDynamicListTransitions(
  db: TenantDb,
  ctx: TriggerContext,
): Promise<{ listId: string; direction: "entered" | "exited" }[]> {
  const lists = await db.list.findMany({ where: { tenantId: ctx.tenantId, objectTypeId: ctx.objectTypeId, type: "DYNAMIC" } });
  const transitions: { listId: string; direction: "entered" | "exited" }[] = [];
  for (const list of lists) {
    const filter = list.filterConfig as unknown as FilterConfig;
    const wasMember = ctx.before ? matchesFilter(ctx.before, filter) : false;
    const isMember = ctx.after ? matchesFilter(ctx.after, filter) : false;
    if (wasMember === isMember) continue;
    transitions.push({ listId: list.id, direction: isMember ? "entered" : "exited" });
  }
  return transitions;
}

/**
 * Finds every active workflow matching this event on this object type, and
 * runs each one's actions in order. Called from inside the same transaction
 * as the mutation that triggered it (records/associations services), so a
 * workflow side effect can never be partially applied if the transaction
 * rolls back.
 */
export async function evaluateTriggers(
  db: TenantDb,
  event: TriggerEvent,
  ctx: TriggerContext,
  depth = 0,
): Promise<void> {
  if (depth >= MAX_TRIGGER_DEPTH) {
    await recordAudit(db, {
      tenantId: ctx.tenantId,
      actorType: "SYSTEM",
      actorId: "workflow-engine",
      action: "workflow.max_depth_exceeded",
      objectType: ctx.objectTypeId,
      recordId: ctx.recordId,
      after: { event, depth },
    });
    return;
  }

  const objectType = await db.objectTypeDefinition.findUniqueOrThrow({ where: { id: ctx.objectTypeId } });

  const webhookEventType = WEBHOOK_EVENT_MAP[event];
  if (webhookEventType) {
    await dispatchWebhookEvent(db, {
      tenantId: ctx.tenantId,
      eventType: webhookEventType,
      payload: {
        objectType: objectType.name,
        recordId: ctx.recordId,
        before: ctx.before,
        after: ctx.after,
      },
    });
  }

  const workflows = await db.workflowDefinition.findMany({
    where: {
      tenantId: ctx.tenantId,
      triggerObjectType: objectType.name,
      triggerEvent: event,
      isActive: true,
    },
    include: { actions: { orderBy: { order: "asc" } } },
  });

  for (const workflow of workflows) {
    if (!matchesTriggerConfig(event, workflow.triggerConfig, ctx)) continue;

    // Re-enrollment (added 2026-12-09): every workflow created before this
    // field existed always re-ran on every matching trigger (no dedup
    // existed at all), so allowReenrollment defaults true to preserve that
    // exact behavior - this check only ever SKIPS enrollment when a tenant
    // has explicitly opted into "once per record."
    if (!workflow.allowReenrollment) {
      const alreadyEnrolled = await db.workflowRun.findFirst({
        where: { tenantId: ctx.tenantId, workflowId: workflow.id, recordId: ctx.recordId },
        select: { id: true },
      });
      if (alreadyEnrolled) continue;
    }

    // Goal criteria (added 2026-12-09): already met at the moment of
    // enrollment - skip running any actions at all, same as HubSpot's own
    // "already met the goal" enrollment behavior.
    if (workflow.goalCondition && (await recordMatchesGoal(db, ctx, workflow.goalCondition as unknown as FilterConfig))) {
      await recordWorkflowRun(db, {
        tenantId: ctx.tenantId,
        workflowId: workflow.id,
        objectType: objectType.name,
        recordId: ctx.recordId,
        steps: [],
        goalMet: true,
      });
      continue;
    }

    const { steps, pausedAt, resolvedArmIds } = await executeActionsFrom(db, workflow, ctx, depth, -1);

    await recordWorkflowRun(db, {
      tenantId: ctx.tenantId,
      workflowId: workflow.id,
      objectType: objectType.name,
      recordId: ctx.recordId,
      steps,
      waitingAt: pausedAt ? { ...pausedAt, resumeDepth: depth } : undefined,
      resolvedArmIds,
    });
  }

  // DYNAMIC list membership (added 2026-12-10) - a derived side effect of
  // this same event, not a new entry point: a record creation/update can
  // silently cross a DYNAMIC list's filter boundary, so every such event
  // re-checks for that here and recurses into this same function with a
  // synthetic "list_membership_changed" event per list actually crossed.
  // STATIC list membership instead fires directly from
  // listsService.ts's addToStaticList/removeFromStaticList, since that's
  // an explicit write, not something to detect.
  if (event === "record_created" || event === "property_changed") {
    const transitions = await detectDynamicListTransitions(db, ctx);
    for (const transition of transitions) {
      await evaluateTriggers(
        db,
        "list_membership_changed",
        { ...ctx, after: { listId: transition.listId, direction: transition.direction } },
        depth + 1,
      );
    }
  }
}

/**
 * Closes the "Events" tab gap from HubSpot's own trigger picker (added
 * 2026-12-11): email opened/clicked, a call logged, an SMS received. Unlike
 * record_created/property_changed/association_created (fired from
 * recordsService.ts/associationsService.ts, which already have a resolved
 * ObjectTypeDefinition in hand), the models behind these three events -
 * EmailSendLog, CallActivity, SmsMessage - carry only an optional `recordId`
 * and no `objectTypeId` of their own, so this resolves it by looking the
 * record up. No-ops when `recordId` is null/undefined (an unattributed
 * inbound call/text, or an email sent with no linked record) or doesn't
 * resolve to a real record - same "skip, don't guess" rule record_created
 * already applies implicitly by requiring a real record to begin with.
 */
export async function evaluateTriggersForRecord(
  db: TenantDb,
  event: TriggerEvent,
  params: { tenantId: string; recordId: string | null | undefined; actorType: ActorType; actorId: string },
): Promise<void> {
  if (!params.recordId) return;
  const record = await db.crmRecord.findUnique({ where: { id: params.recordId }, select: { objectTypeId: true } });
  if (!record) return;
  await evaluateTriggers(db, event, {
    tenantId: params.tenantId,
    objectTypeId: record.objectTypeId,
    recordId: params.recordId,
    actorType: params.actorType,
    actorId: params.actorId,
  });
}
