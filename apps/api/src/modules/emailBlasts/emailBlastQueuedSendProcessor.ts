import { prisma, withTenant, type TenantDb } from "@nova/db";
import { sendEmail } from "../email/emailSender.js";

/**
 * Background sender for per-contact send-time-optimized email blasts
 * (added 2026-12-18, see docs/ARCHITECTURE.md -> "Per-contact send-time
 * personalization"). Same `FOR UPDATE SKIP LOCKED` claim-then-process
 * shape as blogScheduleProcessor.ts/socialPostsService.ts (see
 * "Background processor concurrency safety") - a second concurrent poller
 * tick claiming the same row would otherwise double-send it. Each queued
 * row still goes through the exact same sendEmail()/EmailSendLog as every
 * other email path in this app, so suppression/opt-out is checked at
 * actual send time, not back when the row was queued.
 */
async function processDueEmailBlastQueuedSendsForTenant(db: TenantDb, tenantId: string, now: Date) {
  const claimed = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "EmailBlastQueuedSend"
    WHERE "tenantId" = ${tenantId} AND status = 'pending' AND "scheduledFor" <= ${now}
    FOR UPDATE SKIP LOCKED
  `;
  if (claimed.length === 0) return;

  const due = await db.emailBlastQueuedSend.findMany({ where: { id: { in: claimed.map((r) => r.id) } } });
  const touchedBlastIds = new Set<string>();

  for (const queued of due) {
    try {
      await sendEmail(db, {
        tenantId,
        toAddress: queued.toAddress,
        subject: queued.subject,
        body: queued.body,
        recordId: queued.recordId ?? undefined,
        subscriptionTypeId: queued.subscriptionTypeId ?? undefined,
        blastId: queued.blastId,
      });
      await db.emailBlastQueuedSend.update({ where: { id: queued.id }, data: { status: "sent" } });
    } catch {
      // Already logged to EmailSendLog with status "failed" by sendEmail
      // itself - same per-item-failure-isolation as sendEmailBlast's own
      // immediate-send loop, so one bad address doesn't block the rest of
      // this tick or leave the blast stuck in "sending" forever.
      await db.emailBlastQueuedSend.update({ where: { id: queued.id }, data: { status: "failed" } });
    }
    touchedBlastIds.add(queued.blastId);
  }

  // Flip each touched blast to "sent" once its queue has fully drained
  // (no "pending" rows left) - mirrors sendEmailBlast's own immediate-send
  // completion, just spread out over however long the queue takes instead
  // of happening in one request.
  for (const blastId of touchedBlastIds) {
    const stillPending = await db.emailBlastQueuedSend.count({ where: { tenantId, blastId, status: "pending" } });
    if (stillPending === 0) {
      await db.emailBlast.updateMany({ where: { id: blastId, tenantId, status: "sending" }, data: { status: "sent", sentAt: now } });
    }
  }
}

/**
 * Entry point for the background processor (see apps/api/src/index.ts) -
 * same per-tenant iteration shape as processAllDueScheduledBlogPosts/
 * processAllDueSocialPosts (no job queue yet, see docs/ROADMAP.md).
 */
export async function processAllDueEmailBlastQueuedSends(now: Date = new Date()): Promise<void> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  for (const tenant of tenants) {
    await withTenant(tenant.id, (db) => processDueEmailBlastQueuedSendsForTenant(db, tenant.id, now));
  }
}
