import type { TenantDb } from "@nova/db";
import { prisma, withTenant } from "@nova/db";
import type { ActorType, SequenceStepType } from "@prisma/client";
import { recordAudit } from "../audit/auditService.js";
import { renderTemplate, sendEmail } from "./emailSender.js";
import { createRecord } from "../records/recordsService.js";
import { createAssociation } from "../associations/associationsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { hashPropertyValue } from "../properties/propertiesService.js";
import { renderMeetingLinks } from "../meetings/bookingPagesService.js";

export class SequenceEnrollmentError extends Error {}

export async function createSequence(
  db: TenantDb,
  params: { tenantId: string; name: string; objectType: string; actorType: ActorType; actorId: string },
) {
  const sequence = await db.emailSequence.create({
    data: { tenantId: params.tenantId, name: params.name, objectType: params.objectType, isActive: false },
  });
  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "sequence.create",
    recordId: sequence.id,
    after: { name: params.name, objectType: params.objectType },
  });
  return sequence;
}

export class InvalidSequenceStepError extends Error {}

export type AddSequenceStepInput =
  | { stepType: "EMAIL"; subject: string; body: string; delayHours?: number }
  | { stepType: "TASK"; taskType: string; taskSubject: string; pauseUntilDone?: boolean; delayHours?: number };

const TASK_TYPES = ["call", "email", "todo"] as const;

export async function addSequenceStep(
  db: TenantDb,
  params: { tenantId: string; sequenceId: string } & AddSequenceStepInput,
) {
  if (params.stepType === "TASK" && !TASK_TYPES.includes(params.taskType as (typeof TASK_TYPES)[number])) {
    throw new InvalidSequenceStepError(`taskType must be one of: ${TASK_TYPES.join(", ")}`);
  }

  // max(order)+1, not a count: once a step can be deleted (see
  // removeSequenceStep below), the count no longer matches the highest
  // order in use, and a count-based number would collide with a surviving
  // row's order under the (sequenceId, order) unique constraint.
  const existing = await db.emailSequenceStep.findMany({
    where: { sequenceId: params.sequenceId },
    select: { order: true },
  });
  const nextOrder = existing.reduce((max, s) => Math.max(max, s.order), -1) + 1;

  return db.emailSequenceStep.create({
    data:
      params.stepType === "EMAIL"
        ? {
            sequenceId: params.sequenceId,
            order: nextOrder,
            stepType: "EMAIL",
            subject: params.subject,
            body: params.body,
            delayHours: params.delayHours ?? 0,
          }
        : {
            sequenceId: params.sequenceId,
            order: nextOrder,
            stepType: "TASK",
            taskType: params.taskType,
            taskSubject: params.taskSubject,
            pauseUntilDone: params.pauseUntilDone ?? false,
            delayHours: params.delayHours ?? 0,
          },
  });
}

/**
 * Conditional open-based branching (added 2026-12-16, see
 * docs/ARCHITECTURE.md -> "Conditional open/click branching") - sets or
 * clears an EMAIL step's single binary branch condition: if NOT opened
 * within `branchAfterHours`, skip straight to `branchIfNotOpenedStepId`
 * instead of the normal next step. Pass `branch: null` to clear it.
 *
 * The target must be a strictly later step in the same sequence - this is
 * the whole safety net against a cycle (a branch can only ever skip
 * forward), so there's no need for general cycle detection.
 */
export async function setSequenceStepBranch(
  db: TenantDb,
  params: {
    tenantId: string;
    sequenceId: string;
    stepId: string;
    branch: { branchAfterHours: number; branchIfNotOpenedStepId: string } | null;
  },
) {
  await db.emailSequence.findFirstOrThrow({ where: { id: params.sequenceId, tenantId: params.tenantId } });
  const step = await db.emailSequenceStep.findFirstOrThrow({ where: { id: params.stepId, sequenceId: params.sequenceId } });
  if (step.stepType !== "EMAIL") {
    throw new InvalidSequenceStepError("Only EMAIL steps support open-based branching");
  }

  if (params.branch) {
    if (params.branch.branchAfterHours < 1) {
      throw new InvalidSequenceStepError("branchAfterHours must be at least 1");
    }
    const target = await db.emailSequenceStep.findFirstOrThrow({
      where: { id: params.branch.branchIfNotOpenedStepId, sequenceId: params.sequenceId },
    });
    if (target.order <= step.order) {
      throw new InvalidSequenceStepError("A branch target must be a later step in the sequence");
    }
  }

  return db.emailSequenceStep.update({
    where: { id: params.stepId },
    data: {
      branchAfterHours: params.branch?.branchAfterHours ?? null,
      branchIfNotOpenedStepId: params.branch?.branchIfNotOpenedStepId ?? null,
    },
  });
}

/**
 * Lightweight A/B testing (added 2026-12-16, see docs/ARCHITECTURE.md ->
 * "Lightweight sequence step A/B testing") - sets or clears an EMAIL
 * step's variant B subject/body. Pass `variantB: null` to clear. No
 * statistical-significance engine or auto-winner selection here - just
 * the 50/50 split at send time (see processDueEnrollmentsForTenant) and
 * the per-variant numbers in getSequenceAnalytics.
 */
export async function setSequenceStepVariant(
  db: TenantDb,
  params: {
    tenantId: string;
    sequenceId: string;
    stepId: string;
    variantB: { subject: string; body: string } | null;
  },
) {
  await db.emailSequence.findFirstOrThrow({ where: { id: params.sequenceId, tenantId: params.tenantId } });
  const step = await db.emailSequenceStep.findFirstOrThrow({ where: { id: params.stepId, sequenceId: params.sequenceId } });
  if (step.stepType !== "EMAIL") {
    throw new InvalidSequenceStepError("Only EMAIL steps support A/B testing");
  }
  if (params.variantB && (!params.variantB.subject || !params.variantB.body)) {
    throw new InvalidSequenceStepError("Variant B needs both a subject and a body");
  }

  return db.emailSequenceStep.update({
    where: { id: params.stepId },
    data: {
      variantBSubject: params.variantB?.subject ?? null,
      variantBBody: params.variantB?.body ?? null,
    },
  });
}

export async function removeSequenceStep(
  db: TenantDb,
  params: { tenantId: string; sequenceId: string; stepId: string; actorType: ActorType; actorId: string },
) {
  await db.emailSequence.findFirstOrThrow({ where: { id: params.sequenceId, tenantId: params.tenantId } });
  await db.emailSequenceStep.findFirstOrThrow({ where: { id: params.stepId, sequenceId: params.sequenceId } });
  // Don't leave a dangling branch target pointing at a step that's about
  // to stop existing.
  await db.emailSequenceStep.updateMany({
    where: { sequenceId: params.sequenceId, branchIfNotOpenedStepId: params.stepId },
    data: { branchAfterHours: null, branchIfNotOpenedStepId: null },
  });
  await db.emailSequenceStep.delete({ where: { id: params.stepId } });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "sequence.step.remove",
    after: { sequenceId: params.sequenceId, stepId: params.stepId },
  });
}

export async function deleteSequence(
  db: TenantDb,
  params: { tenantId: string; sequenceId: string; actorType: ActorType; actorId: string },
) {
  await db.emailSequence.findFirstOrThrow({ where: { id: params.sequenceId, tenantId: params.tenantId } });
  await db.emailSequence.delete({ where: { id: params.sequenceId } });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "sequence.delete",
    after: { sequenceId: params.sequenceId },
  });
}

export async function setSequenceActive(
  db: TenantDb,
  params: { tenantId: string; sequenceId: string; isActive: boolean; actorType: ActorType; actorId: string },
) {
  const sequence = await db.emailSequence.update({
    where: { id: params.sequenceId },
    data: { isActive: params.isActive },
  });
  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: params.isActive ? "sequence.activate" : "sequence.deactivate",
    recordId: sequence.id,
  });
  return sequence;
}

export async function listSequences(db: TenantDb, tenantId: string) {
  return db.emailSequence.findMany({
    where: { tenantId },
    include: { steps: { orderBy: { order: "asc" } } },
    orderBy: { createdAt: "desc" },
  });
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Same open/click rate definition as emailBlastsService.ts's statsForVariant
 * and reportsService.ts's getCommunicationsAnalytics - only among rows with
 * status "sent", never the failed/suppressed ones. */
function pct(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : round1((numerator / denominator) * 100);
}

export interface SequenceStepVariantStats {
  variantBSubject: string;
  variantBBody: string;
  a: { sent: number; opened: number; openRatePct: number; clicked: number; clickRatePct: number };
  b: { sent: number; opened: number; openRatePct: number; clicked: number; clickRatePct: number };
}

export interface SequenceStepStats {
  stepId: string;
  order: number;
  stepType: SequenceStepType;
  subject: string | null;
  sent: number;
  opened: number;
  openRatePct: number;
  clicked: number;
  clickRatePct: number;
  /** See docs/ARCHITECTURE.md -> "Lightweight sequence step A/B testing".
   * Null unless the step has a variant B configured. */
  variantTest: SequenceStepVariantStats | null;
}

/**
 * Sequence performance dashboard (added 2026-12-16, see
 * docs/ARCHITECTURE.md -> "Sequence performance dashboard") - the enrollment
 * funnel plus per-step open/click rates, the same kind of rollup HubSpot
 * shows for every sequence. The raw data (EmailSendLog.sequenceId/
 * sequenceStepId) already existed from the step processor; this was the
 * first place anything aggregated it. TASK steps are left out of `steps` -
 * they never call sendEmail, so they'd only ever show zero rows.
 */
export async function getSequenceAnalytics(db: TenantDb, params: { tenantId: string; sequenceId: string }) {
  const sequence = await db.emailSequence.findFirstOrThrow({
    where: { id: params.sequenceId, tenantId: params.tenantId },
    include: { steps: { orderBy: { order: "asc" } } },
  });

  const [enrollmentCounts, sendLogs] = await Promise.all([
    db.emailSequenceEnrollment.groupBy({
      by: ["status"],
      where: { tenantId: params.tenantId, sequenceId: params.sequenceId },
      _count: { _all: true },
    }),
    db.emailSendLog.findMany({
      where: { tenantId: params.tenantId, sequenceId: params.sequenceId },
      select: { sequenceStepId: true, status: true, openedAt: true, clickCount: true, variant: true },
    }),
  ]);

  const countByStatus = new Map(enrollmentCounts.map((r) => [r.status, r._count._all]));
  const enrollments = {
    active: countByStatus.get("ACTIVE") ?? 0,
    paused: countByStatus.get("PAUSED") ?? 0,
    completed: countByStatus.get("COMPLETED") ?? 0,
    // Stopped by a genuine reply (see handleInboundReplyForSequences) -
    // kept apart from COMPLETED so it's clear the sequence didn't run its
    // full course.
    replied: countByStatus.get("REPLIED") ?? 0,
    total: enrollmentCounts.reduce((sum, r) => sum + r._count._all, 0),
  };

  const steps: SequenceStepStats[] = sequence.steps
    .filter((step) => step.stepType === "EMAIL")
    .map((step) => {
      const rows = sendLogs.filter((l) => l.sequenceStepId === step.id);
      const sentRows = rows.filter((r) => r.status === "sent");
      const opened = sentRows.filter((r) => r.openedAt !== null).length;
      const clicked = sentRows.filter((r) => r.clickCount > 0).length;

      const variantTest: SequenceStepVariantStats | null =
        step.variantBSubject && step.variantBBody
          ? (() => {
              const statsFor = (variant: "A" | "B") => {
                const vRows = sentRows.filter((r) => r.variant === variant);
                const vOpened = vRows.filter((r) => r.openedAt !== null).length;
                const vClicked = vRows.filter((r) => r.clickCount > 0).length;
                return {
                  sent: vRows.length,
                  opened: vOpened,
                  openRatePct: pct(vOpened, vRows.length),
                  clicked: vClicked,
                  clickRatePct: pct(vClicked, vRows.length),
                };
              };
              return {
                variantBSubject: step.variantBSubject!,
                variantBBody: step.variantBBody!,
                a: statsFor("A"),
                b: statsFor("B"),
              };
            })()
          : null;

      return {
        stepId: step.id,
        order: step.order,
        stepType: step.stepType,
        subject: step.subject,
        sent: sentRows.length,
        opened,
        openRatePct: pct(opened, sentRows.length),
        clicked,
        clickRatePct: pct(clicked, sentRows.length),
        variantTest,
      };
    });

  const sentLogs = sendLogs.filter((r) => r.status === "sent");
  const opened = sentLogs.filter((r) => r.openedAt !== null).length;
  const clicked = sentLogs.filter((r) => r.clickCount > 0).length;
  const overall = {
    sent: sentLogs.length,
    opened,
    openRatePct: pct(opened, sentLogs.length),
    clicked,
    clickRatePct: pct(clicked, sentLogs.length),
  };

  return { sequenceId: params.sequenceId, enrollments, steps, overall };
}

export async function enrollRecord(
  db: TenantDb,
  params: { tenantId: string; sequenceId: string; recordId: string; actorType: ActorType; actorId: string },
) {
  const sequence = await db.emailSequence.findFirstOrThrow({
    where: { id: params.sequenceId, tenantId: params.tenantId },
    include: { steps: { orderBy: { order: "asc" } } },
  });
  if (!sequence.isActive) {
    throw new SequenceEnrollmentError("Cannot enroll a record in an inactive sequence - activate it first");
  }
  const firstStep = sequence.steps[0];
  if (!firstStep) {
    throw new SequenceEnrollmentError("Sequence has no steps yet");
  }

  const enrollment = await db.emailSequenceEnrollment.create({
    data: {
      tenantId: params.tenantId,
      sequenceId: params.sequenceId,
      recordId: params.recordId,
      currentStepIndex: 0,
      nextSendAt: new Date(Date.now() + firstStep.delayHours * 3600_000),
      // See docs/ARCHITECTURE.md -> "Meeting-link merge tag" - who's
      // actually running this enrollment, so a bare {{meeting_link}} tag
      // resolves to the right person's booking page. Null for a non-human
      // enroll (e.g. a workflow action) - sendEmail just leaves the tag
      // unresolved in that case, same as an unknown {{property}}.
      enrolledByUserId: params.actorType === "USER" ? params.actorId : null,
    },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "sequence.enroll",
    recordId: params.recordId,
    after: { sequenceId: params.sequenceId, enrollmentId: enrollment.id },
  });

  return enrollment;
}

const EMAIL_PROPERTY_NAME = "email";

// A failed send retries the SAME step up to this many times, with
// exponential backoff (1h, 2h, 4h), before giving up and advancing anyway -
// see docs/ARCHITECTURE.md. Not a general job-retry framework: this is
// specific to "the SMTP send for this one step failed," bounded so a
// permanently-broken record (bad address, SMTP down) can't stall an
// enrollment forever.
const MAX_RETRIES = 3;
const BACKOFF_BASE_HOURS = 1;

/** Shared by advanceOrComplete (the normal "move past the CURRENT step"
 * case) and resolveBranchCheck (which needs to advance from an arbitrary
 * index - the step it just finished checking, not necessarily
 * `enrollment.currentStepIndex`). */
function stepAfter(
  steps: { delayHours: number }[],
  fromIndex: number,
  now: Date,
): { currentStepIndex: number; retryCount: number; nextSendAt?: Date; status?: "COMPLETED" } {
  const nextStep = steps[fromIndex + 1];
  if (nextStep) {
    return {
      currentStepIndex: fromIndex + 1,
      retryCount: 0,
      nextSendAt: new Date(now.getTime() + nextStep.delayHours * 3600_000),
    };
  }
  return { currentStepIndex: fromIndex, retryCount: 0, status: "COMPLETED" };
}

function advanceOrComplete(
  enrollment: { sequence: { steps: { delayHours: number }[] }; currentStepIndex: number },
  now: Date,
): { currentStepIndex: number; retryCount: number; nextSendAt?: Date; status?: "COMPLETED" } {
  return stepAfter(enrollment.sequence.steps, enrollment.currentStepIndex, now);
}

/**
 * `withTenant` already wraps this whole function in one transaction (see
 * packages/db/src/client.ts), so a `SELECT ... FOR UPDATE SKIP LOCKED`
 * here holds its row locks for the entire processing loop below - a
 * second API instance's concurrent poller tick, running this same query
 * for the same tenant, simply skips any row this instance already
 * claimed instead of fetching (and re-sending) it too. This is the
 * documented "horizontal scaling" gap from docs/ROADMAP.md, closed at the
 * row-lock level rather than by standing up a separate job queue - no new
 * infra (Redis, a queue service), reusing the transaction `withTenant`
 * already provides.
 */
async function processDueEnrollmentsForTenant(db: TenantDb, tenantId: string, now: Date) {
  const claimed = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "EmailSequenceEnrollment"
    WHERE "tenantId" = ${tenantId} AND status = 'ACTIVE' AND "nextSendAt" <= ${now}
    ORDER BY "nextSendAt" ASC
    FOR UPDATE SKIP LOCKED
  `;

  const due =
    claimed.length === 0
      ? []
      : await db.emailSequenceEnrollment.findMany({
          where: { id: { in: claimed.map((r) => r.id) } },
          include: { sequence: { include: { steps: { orderBy: { order: "asc" } } } } },
        });

  for (const enrollment of due) {
    if (enrollment.pendingBranchCheckStepId) {
      await resolveBranchCheck(db, tenantId, enrollment, now);
      continue;
    }

    const record = await db.crmRecord.findUnique({ where: { id: enrollment.recordId } });
    const step = enrollment.sequence.steps[enrollment.currentStepIndex];
    if (!record || !step) continue;

    if (step.stepType === "TASK") {
      await processTaskStep(db, tenantId, enrollment, step, record.properties as Record<string, unknown>, now);
      continue;
    }

    const properties = record.properties as Record<string, unknown>;
    const toAddress = properties[EMAIL_PROPERTY_NAME];

    try {
      if (typeof toAddress !== "string" || !toAddress) {
        throw new Error(`Record has no "${EMAIL_PROPERTY_NAME}" property to send to`);
      }
      // EMAIL steps always have subject/body (enforced by addSequenceStep at
      // creation time) - they're nullable at the schema level only because
      // TASK steps don't use them.
      if (step.subject === null || step.body === null) {
        throw new Error("EMAIL step is missing subject/body");
      }
      // Lightweight A/B testing (see docs/ARCHITECTURE.md -> "Lightweight
      // sequence step A/B testing") - a 50/50 coin flip per send, recorded
      // on the EmailSendLog row via `variant` so getSequenceAnalytics can
      // split open/click rate by variant. undefined (not a test) behaves
      // exactly as before this feature existed.
      const variant: "A" | "B" | undefined =
        step.variantBSubject && step.variantBBody ? (Math.random() < 0.5 ? "B" : "A") : undefined;
      const subjectTemplate = variant === "B" ? step.variantBSubject! : step.subject;
      const bodyTemplate = variant === "B" ? step.variantBBody! : step.body;
      await sendEmail(db, {
        tenantId,
        toAddress,
        subject: await renderMeetingLinks(db, renderTemplate(subjectTemplate, properties), {
          tenantId,
          senderUserId: enrollment.enrolledByUserId,
        }),
        body: await renderMeetingLinks(db, renderTemplate(bodyTemplate, properties), {
          tenantId,
          senderUserId: enrollment.enrolledByUserId,
        }),
        sequenceId: enrollment.sequenceId,
        sequenceStepId: step.id,
        recordId: enrollment.recordId,
        variant,
      });
      await recordAudit(db, {
        tenantId,
        actorType: "SYSTEM",
        actorId: "email-sequence-processor",
        action: "sequence.step.sent",
        recordId: enrollment.recordId,
        after: { sequenceId: enrollment.sequenceId, stepIndex: enrollment.currentStepIndex },
      });

      if (step.branchAfterHours && step.branchIfNotOpenedStepId) {
        // Hold here instead of advancing - resolveBranchCheck below decides
        // where to go once branchAfterHours has actually elapsed.
        await db.emailSequenceEnrollment.update({
          where: { id: enrollment.id },
          data: {
            pendingBranchCheckStepId: step.id,
            nextSendAt: new Date(now.getTime() + step.branchAfterHours * 3600_000),
            retryCount: 0,
          },
        });
      } else {
        await db.emailSequenceEnrollment.update({
          where: { id: enrollment.id },
          data: advanceOrComplete(enrollment, now),
        });
      }
      continue;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      // Logged in detail by sendEmail already (or here, if the record had
      // no email property); this audit entry is the sequence-level record.
      if (enrollment.retryCount < MAX_RETRIES) {
        const backoffHours = BACKOFF_BASE_HOURS * 2 ** enrollment.retryCount;
        await recordAudit(db, {
          tenantId,
          actorType: "SYSTEM",
          actorId: "email-sequence-processor",
          action: "sequence.step.retry_scheduled",
          recordId: enrollment.recordId,
          after: {
            sequenceId: enrollment.sequenceId,
            stepIndex: enrollment.currentStepIndex,
            error,
            attempt: enrollment.retryCount + 1,
            retryInHours: backoffHours,
          },
        });
        await db.emailSequenceEnrollment.update({
          where: { id: enrollment.id },
          data: {
            retryCount: enrollment.retryCount + 1,
            nextSendAt: new Date(now.getTime() + backoffHours * 3600_000),
          },
        });
      } else {
        await recordAudit(db, {
          tenantId,
          actorType: "SYSTEM",
          actorId: "email-sequence-processor",
          action: "sequence.step.permanently_failed",
          recordId: enrollment.recordId,
          after: { sequenceId: enrollment.sequenceId, stepIndex: enrollment.currentStepIndex, error, attempts: enrollment.retryCount + 1 },
        });
        await db.emailSequenceEnrollment.update({
          where: { id: enrollment.id },
          data: advanceOrComplete(enrollment, now),
        });
      }
    }
  }

  await resumePausedEnrollments(db, tenantId, now);
}

/**
 * Resolves one enrollment's pending open-based branch check (see
 * EmailSequenceStep.branchAfterHours in schema.prisma) once
 * `branchAfterHours` has elapsed since the checked step was sent: not
 * opened in time -> jump straight to `branchIfNotOpenedStepId`; opened (or
 * the branch target has since been removed - see removeSequenceStep) ->
 * continue to the normal next step after the checked one.
 */
async function resolveBranchCheck(
  db: TenantDb,
  tenantId: string,
  enrollment: {
    id: string;
    recordId: string;
    sequenceId: string;
    currentStepIndex: number;
    pendingBranchCheckStepId: string | null;
    sequence: { steps: { id: string; delayHours: number; branchIfNotOpenedStepId: string | null }[] };
  },
  now: Date,
) {
  const steps = enrollment.sequence.steps;
  const checkedStepId = enrollment.pendingBranchCheckStepId;
  const checkedIndex = steps.findIndex((s) => s.id === checkedStepId);
  const checkedStep = checkedIndex === -1 ? undefined : steps[checkedIndex];

  const sendLog = checkedStepId
    ? await db.emailSendLog.findFirst({
        where: { tenantId, sequenceId: enrollment.sequenceId, sequenceStepId: checkedStepId, recordId: enrollment.recordId, status: "sent" },
        orderBy: { createdAt: "desc" },
      })
    : null;
  const opened = sendLog?.openedAt != null;

  const targetIndex = checkedStep?.branchIfNotOpenedStepId
    ? steps.findIndex((s) => s.id === checkedStep.branchIfNotOpenedStepId)
    : -1;

  if (!opened && targetIndex !== -1) {
    await recordAudit(db, {
      tenantId,
      actorType: "SYSTEM",
      actorId: "email-sequence-processor",
      action: "sequence.step.branch_taken",
      recordId: enrollment.recordId,
      after: { sequenceId: enrollment.sequenceId, fromStepId: checkedStepId, toStepId: checkedStep?.branchIfNotOpenedStepId },
    });
    await db.emailSequenceEnrollment.update({
      where: { id: enrollment.id },
      data: { pendingBranchCheckStepId: null, currentStepIndex: targetIndex, nextSendAt: now, retryCount: 0 },
    });
    return;
  }

  const advance =
    checkedIndex === -1
      ? { currentStepIndex: enrollment.currentStepIndex, retryCount: 0, status: "COMPLETED" as const }
      : stepAfter(steps, checkedIndex, now);
  await db.emailSequenceEnrollment.update({
    where: { id: enrollment.id },
    data: { pendingBranchCheckStepId: null, ...advance },
  });
}

/**
 * TASK steps (added 2026-12-11, see docs/ARCHITECTURE.md -> "Sequences:
 * task steps") - creates a real `task` CrmRecord (the same object type
 * `engagementsService.ts`'s manual call/task logging already uses) instead
 * of sending an email, associated back to the enrolled record under the
 * same "Task" label `logEngagement` uses. No assignee is set (same as a
 * manually-logged task via `logEngagement` - this app has no universal
 * "owner" property to pull one from across arbitrary object types).
 * `pauseUntilDone` (HubSpot's own "don't continue until this is marked
 * done" option) parks the enrollment at PAUSED with `pendingTaskRecordId`
 * set, instead of advancing immediately - see `resumePausedEnrollments`.
 */
async function processTaskStep(
  db: TenantDb,
  tenantId: string,
  enrollment: {
    id: string;
    recordId: string;
    sequenceId: string;
    currentStepIndex: number;
    sequence: { objectType: string; steps: { delayHours: number }[] };
  },
  step: { taskType: string | null; taskSubject: string | null; pauseUntilDone: boolean },
  recordProperties: Record<string, unknown>,
  now: Date,
) {
  const originObjectType = await getObjectTypeByName(db, tenantId, enrollment.sequence.objectType);
  const taskObjectType = await getObjectTypeByName(db, tenantId, "task");
  const subject = renderTemplate(step.taskSubject ?? "Follow up", recordProperties);

  const task = await createRecord(db, {
    tenantId,
    objectTypeId: taskObjectType.id,
    properties: { subject, task_type: step.taskType ?? "todo", status: "not_started", due_date: now.toISOString() },
    primaryLabel: subject,
    actorType: "SYSTEM",
    actorId: "email-sequence-processor",
  });

  await createAssociation(db, {
    tenantId,
    fromRecordId: enrollment.recordId,
    toRecordId: task.id,
    fromObjectType: originObjectType.name,
    toObjectType: "task",
    label: "Task",
    actorType: "SYSTEM",
    actorId: "email-sequence-processor",
  });

  await recordAudit(db, {
    tenantId,
    actorType: "SYSTEM",
    actorId: "email-sequence-processor",
    action: "sequence.step.task_created",
    recordId: enrollment.recordId,
    after: { sequenceId: enrollment.sequenceId, stepIndex: enrollment.currentStepIndex, taskId: task.id },
  });

  if (step.pauseUntilDone) {
    await db.emailSequenceEnrollment.update({
      where: { id: enrollment.id },
      data: { status: "PAUSED", pendingTaskRecordId: task.id },
    });
    return;
  }

  await db.emailSequenceEnrollment.update({
    where: { id: enrollment.id },
    data: advanceOrComplete(enrollment, now),
  });
}

/**
 * Resumes any enrollment PAUSED by a `pauseUntilDone` TASK step once that
 * task's `status` property reads "completed" - polled on the same tick as
 * due ACTIVE enrollments above, under the same `FOR UPDATE SKIP LOCKED`
 * claim pattern (row-lock-based concurrency safety, no separate job queue).
 */
async function resumePausedEnrollments(db: TenantDb, tenantId: string, now: Date) {
  const claimed = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "EmailSequenceEnrollment"
    WHERE "tenantId" = ${tenantId} AND status = 'PAUSED' AND "pendingTaskRecordId" IS NOT NULL
    FOR UPDATE SKIP LOCKED
  `;
  if (claimed.length === 0) return;

  const paused = await db.emailSequenceEnrollment.findMany({
    where: { id: { in: claimed.map((r) => r.id) } },
    include: { sequence: { include: { steps: { orderBy: { order: "asc" } } } } },
  });

  for (const enrollment of paused) {
    if (!enrollment.pendingTaskRecordId) continue;
    const task = await db.crmRecord.findUnique({ where: { id: enrollment.pendingTaskRecordId } });
    const taskStatus = (task?.properties as Record<string, unknown> | undefined)?.status;
    if (taskStatus !== "completed") continue;

    await recordAudit(db, {
      tenantId,
      actorType: "SYSTEM",
      actorId: "email-sequence-processor",
      action: "sequence.step.task_completed_resumed",
      recordId: enrollment.recordId,
      after: { sequenceId: enrollment.sequenceId, stepIndex: enrollment.currentStepIndex, taskId: enrollment.pendingTaskRecordId },
    });

    const advance = advanceOrComplete(enrollment, now);
    await db.emailSequenceEnrollment.update({
      where: { id: enrollment.id },
      data: {
        currentStepIndex: advance.currentStepIndex,
        retryCount: advance.retryCount,
        nextSendAt: advance.nextSendAt,
        status: advance.status ?? "ACTIVE",
        pendingTaskRecordId: null,
      },
    });
  }
}

/**
 * Entry point for the background processor (see apps/api/src/index.ts).
 * There is no job queue yet, so this just iterates tenants and processes each
 * one's due enrollments inside its own RLS-scoped transaction - correct for
 * an MVP's traffic, not horizontally scalable. See docs/ROADMAP.md.
 */
export async function processAllDueEmailSequences(now: Date = new Date()): Promise<void> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  for (const tenant of tenants) {
    await withTenant(tenant.id, (db) => processDueEnrollmentsForTenant(db, tenant.id, now));
  }
}

/**
 * Smart reply detection for sequences (added 2026-12-16, see
 * docs/ARCHITECTURE.md -> "Smart reply detection for sequences") -
 * HubSpot's own community has years of complaints that its blunt
 * "unenroll on any reply" behavior force-unenrolls a contact over a wrongly-
 * matched out-of-office/auto-reply, with no way to tell the two apart (only
 * a plan-gated on/off switch for the whole rule). This is a crude keyword
 * match, not a classifier - good enough to catch the overwhelmingly common
 * OOO/auto-reply phrasing real mail clients generate, not a guarantee.
 */
const AUTO_REPLY_PATTERNS: RegExp[] = [
  /out of (the )?office/i,
  /automatic reply/i,
  /auto-?reply/i,
  /away from (the|my) (office|email|desk)/i,
  /on (vacation|leave|holiday)/i,
  /vacation responder/i,
  /currently unavailable/i,
  /i('| a)m (currently )?(out|away)/i,
  /i will be (out|away|back)/i,
];

export function isLikelyAutoReply(subject: string, text: string): boolean {
  // Only the start of the body - a long reply quoting the original message
  // below a short "I'm OOO until Monday" line shouldn't get diluted, and an
  // auto-reply's own boilerplate is always at the top.
  const haystack = `${subject}\n${text.slice(0, 500)}`;
  return AUTO_REPLY_PATTERNS.some((pattern) => pattern.test(haystack));
}

/**
 * Called from conversationsService.ts's receiveInboundEmail for EVERY
 * inbound message, not just ones tied to a sequence - a no-op (`handled:
 * false`) whenever the sender isn't a known contact or has no ACTIVE
 * enrollment, which is the common case for ordinary support/conversations
 * email. An auto-reply/OOO is deliberately left ACTIVE (the sequence keeps
 * running) rather than either HubSpot extreme (always unenroll, or a
 * tenant-wide on/off toggle for the whole rule). A genuine reply moves
 * every ACTIVE enrollment for that contact to REPLIED, across every
 * sequence they're in - a contact who replies to one rep's outreach isn't
 * still fair game for a different sequence either.
 */
export async function handleInboundReplyForSequences(
  db: TenantDb,
  params: { tenantId: string; fromAddress: string; subject: string; text: string },
): Promise<{ handled: boolean; outcome?: "ignored_auto_reply" | "unenrolled_on_reply"; enrollments?: number }> {
  const contactType = await getObjectTypeByName(db, params.tenantId, "contact").catch(() => null);
  if (!contactType) return { handled: false };

  const match = await db.propertyUniqueValue.findUnique({
    where: {
      objectTypeId_propertyName_valueHash: {
        objectTypeId: contactType.id,
        propertyName: "email",
        valueHash: hashPropertyValue(params.fromAddress),
      },
    },
  });
  if (!match) return { handled: false };

  const activeEnrollments = await db.emailSequenceEnrollment.findMany({
    where: { tenantId: params.tenantId, recordId: match.recordId, status: "ACTIVE" },
  });
  if (activeEnrollments.length === 0) return { handled: false };

  if (isLikelyAutoReply(params.subject, params.text)) {
    return { handled: true, outcome: "ignored_auto_reply", enrollments: activeEnrollments.length };
  }

  await db.emailSequenceEnrollment.updateMany({
    where: { id: { in: activeEnrollments.map((e) => e.id) }, status: "ACTIVE" },
    data: { status: "REPLIED" },
  });
  for (const enrollment of activeEnrollments) {
    await recordAudit(db, {
      tenantId: params.tenantId,
      actorType: "SYSTEM",
      actorId: "email-sequence-processor",
      action: "sequence.enrollment.replied",
      recordId: match.recordId,
      after: { sequenceId: enrollment.sequenceId },
    });
  }
  return { handled: true, outcome: "unenrolled_on_reply", enrollments: activeEnrollments.length };
}
