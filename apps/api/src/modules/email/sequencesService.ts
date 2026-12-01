import type { TenantDb } from "@nova/db";
import { prisma, withTenant } from "@nova/db";
import type { ActorType } from "@prisma/client";
import { recordAudit } from "../audit/auditService.js";
import { renderTemplate, sendEmail } from "./emailSender.js";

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

export async function addSequenceStep(
  db: TenantDb,
  params: { tenantId: string; sequenceId: string; subject: string; body: string; delayHours?: number },
) {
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
    data: {
      sequenceId: params.sequenceId,
      order: nextOrder,
      subject: params.subject,
      body: params.body,
      delayHours: params.delayHours ?? 0,
    },
  });
}

export async function removeSequenceStep(
  db: TenantDb,
  params: { tenantId: string; sequenceId: string; stepId: string; actorType: ActorType; actorId: string },
) {
  await db.emailSequence.findFirstOrThrow({ where: { id: params.sequenceId, tenantId: params.tenantId } });
  await db.emailSequenceStep.findFirstOrThrow({ where: { id: params.stepId, sequenceId: params.sequenceId } });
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

function advanceOrComplete(
  enrollment: { sequence: { steps: { delayHours: number }[] }; currentStepIndex: number },
  now: Date,
): { currentStepIndex: number; retryCount: number; nextSendAt?: Date; status?: "COMPLETED" } {
  const nextStep = enrollment.sequence.steps[enrollment.currentStepIndex + 1];
  if (nextStep) {
    return {
      currentStepIndex: enrollment.currentStepIndex + 1,
      retryCount: 0,
      nextSendAt: new Date(now.getTime() + nextStep.delayHours * 3600_000),
    };
  }
  return { currentStepIndex: enrollment.currentStepIndex, retryCount: 0, status: "COMPLETED" };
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
  if (claimed.length === 0) return;

  const due = await db.emailSequenceEnrollment.findMany({
    where: { id: { in: claimed.map((r) => r.id) } },
    include: { sequence: { include: { steps: { orderBy: { order: "asc" } } } } },
  });

  for (const enrollment of due) {
    const record = await db.crmRecord.findUnique({ where: { id: enrollment.recordId } });
    const step = enrollment.sequence.steps[enrollment.currentStepIndex];
    if (!record || !step) continue;

    const properties = record.properties as Record<string, unknown>;
    const toAddress = properties[EMAIL_PROPERTY_NAME];

    try {
      if (typeof toAddress !== "string" || !toAddress) {
        throw new Error(`Record has no "${EMAIL_PROPERTY_NAME}" property to send to`);
      }
      await sendEmail(db, {
        tenantId,
        toAddress,
        subject: renderTemplate(step.subject, properties),
        body: renderTemplate(step.body, properties),
        sequenceId: enrollment.sequenceId,
        recordId: enrollment.recordId,
      });
      await recordAudit(db, {
        tenantId,
        actorType: "SYSTEM",
        actorId: "email-sequence-processor",
        action: "sequence.step.sent",
        recordId: enrollment.recordId,
        after: { sequenceId: enrollment.sequenceId, stepIndex: enrollment.currentStepIndex },
      });

      await db.emailSequenceEnrollment.update({
        where: { id: enrollment.id },
        data: advanceOrComplete(enrollment, now),
      });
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
