import type { TenantDb } from "@nova/db";
import { getListRecords } from "../lists/listsService.js";
import { renderTemplate, sendEmail } from "../email/emailSender.js";

export class EmailBlastAlreadySentError extends Error {}
/** Thrown by createEmailBlast when subjectB is set but the required A/B test
 * fields (testPercent/winnerMetric/testDurationHours) are missing or out of
 * range - see createEmailBlast's doc comment below. */
export class EmailBlastTestConfigError extends Error {}
/** Thrown by finalizeEmailBlastTest when the blast isn't currently in
 * "testing" status - idempotency guard so an already-finalized (or never
 * tested) blast can't be finalized a second time. */
export class EmailBlastNotTestingError extends Error {}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Same open/click rate definition as reportsService.ts's
 * getCommunicationsAnalytics - only among rows with status "sent", never the
 * failed/suppressed ones. */
function pct(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : round1((numerator / denominator) * 100);
}

export interface EmailBlastVariantStats {
  variant: "A" | "B";
  sent: number;
  opened: number;
  openRatePct: number;
  clicked: number;
  clickRatePct: number;
}

function statsForVariant(
  logs: { variant: string | null; status: string; openedAt: Date | null; clickCount: number }[],
  variant: "A" | "B",
): EmailBlastVariantStats {
  const rows = logs.filter((l) => l.variant === variant);
  const sentRows = rows.filter((r) => r.status === "sent");
  const opened = sentRows.filter((r) => r.openedAt !== null).length;
  const clicked = sentRows.filter((r) => r.clickCount > 0).length;
  return {
    variant,
    sent: sentRows.length,
    opened,
    openRatePct: pct(opened, sentRows.length),
    clicked,
    clickRatePct: pct(clicked, sentRows.length),
  };
}

export async function createEmailBlast(
  db: TenantDb,
  params: {
    tenantId: string;
    listId: string;
    name: string;
    subject: string;
    body: string;
    /** A/B subject-line testing (added 2026-12-07, see
     * docs/ARCHITECTURE.md -> "A/B subject-line testing for Email Blasts").
     * `subjectB`'s presence is what marks this blast as a test - leave it
     * undefined/null for an ordinary single-subject blast, exactly like
     * `LandingPage.customThemeId`'s existing "optional plain field, no
     * separate boolean" convention elsewhere in this schema. When it IS
     * set, testPercent/winnerMetric/testDurationHours are all required too
     * - there's no sane partial-test configuration. */
    subjectB?: string;
    testPercent?: number;
    winnerMetric?: "open_rate" | "click_rate";
    testDurationHours?: number;
    /** Granular subscription type (added 2026-12-12, see
     * docs/ARCHITECTURE.md -> "Granular email subscription types /
     * preference center") - optional, tags this blast as belonging to one
     * of the tenant's SubscriptionTypes so sendEmailBlast's sends are also
     * checked against that type's opt-outs. */
    subscriptionTypeId?: string;
    /** Exclude list (added 2026-12-12, see docs/ARCHITECTURE.md ->
     * "Exclude list support for email blasts") - optional, a second List
     * whose members are skipped from this blast's send even though
     * they're on the audience list (e.g. send to "Newsletter" but
     * exclude "Already converted"). */
    excludeListId?: string;
    /** Per-contact send-time personalization (added 2026-12-18, see
     * docs/ARCHITECTURE.md -> "Per-contact send-time personalization") -
     * when true, sendEmailBlast queues each recipient's send for their
     * own historical best-open-hour instead of sending immediately.
     * Ignored (never applies) for an A/B test blast - see sendEmailBlast. */
    sendTimeOptimized?: boolean;
  },
) {
  await db.list.findFirstOrThrow({ where: { id: params.listId, tenantId: params.tenantId } });
  if (params.subscriptionTypeId) {
    await db.subscriptionType.findFirstOrThrow({ where: { id: params.subscriptionTypeId, tenantId: params.tenantId } });
  }
  if (params.excludeListId) {
    await db.list.findFirstOrThrow({ where: { id: params.excludeListId, tenantId: params.tenantId } });
  }

  if (params.subjectB) {
    if (params.testPercent === undefined || !Number.isInteger(params.testPercent) || params.testPercent < 1 || params.testPercent > 100) {
      throw new EmailBlastTestConfigError("testPercent must be an integer between 1 and 100 when subjectB is set");
    }
    if (params.winnerMetric !== "open_rate" && params.winnerMetric !== "click_rate") {
      throw new EmailBlastTestConfigError('winnerMetric must be "open_rate" or "click_rate" when subjectB is set');
    }
    if (params.testDurationHours === undefined || !Number.isFinite(params.testDurationHours) || params.testDurationHours <= 0) {
      throw new EmailBlastTestConfigError("testDurationHours must be a positive number when subjectB is set");
    }
  }

  return db.emailBlast.create({
    data: {
      tenantId: params.tenantId,
      listId: params.listId,
      name: params.name,
      subject: params.subject,
      body: params.body,
      subjectB: params.subjectB ?? null,
      testPercent: params.subjectB ? params.testPercent : null,
      winnerMetric: params.subjectB ? params.winnerMetric : null,
      testDurationHours: params.subjectB ? params.testDurationHours : null,
      subscriptionTypeId: params.subscriptionTypeId ?? null,
      excludeListId: params.excludeListId ?? null,
      sendTimeOptimized: params.subjectB ? false : (params.sendTimeOptimized ?? false),
    },
  });
}

/** Shared by sendEmailBlast/sendEmailBlastTest/finalizeEmailBlastTest -
 * resolves the audience list's current membership, then drops any record
 * that's ALSO a member of the exclude list (if one is set). A record is
 * matched by id, not by email - two different CrmRecord rows that happen
 * to share an email address are NOT treated as the same recipient here
 * (same "match by id" posture as finalizeEmailBlastTest's own
 * already-contacted tracking does for recordId). */
async function resolveBlastRecipients(db: TenantDb, params: { tenantId: string; listId: string; excludeListId: string | null }) {
  const recipients = await getListRecords(db, {
    tenantId: params.tenantId,
    listId: params.listId,
    viewer: { isAdminOrOwner: true, teamIds: [] },
  });
  if (!params.excludeListId) return recipients;

  const excluded = await getListRecords(db, {
    tenantId: params.tenantId,
    listId: params.excludeListId,
    viewer: { isAdminOrOwner: true, teamIds: [] },
  });
  const excludedIds = new Set(excluded.map((r) => r.id));
  return recipients.filter((r) => !excludedIds.has(r.id));
}

export async function listEmailBlasts(db: TenantDb, tenantId: string) {
  return db.emailBlast.findMany({ where: { tenantId }, include: { list: true, excludeList: true }, orderBy: { createdAt: "desc" } });
}

export async function getEmailBlast(db: TenantDb, tenantId: string, blastId: string) {
  return db.emailBlast.findFirstOrThrow({ where: { id: blastId, tenantId }, include: { list: true, excludeList: true } });
}

export async function deleteEmailBlast(db: TenantDb, tenantId: string, blastId: string) {
  await db.emailBlast.deleteMany({ where: { id: blastId, tenantId } });
}

/**
 * Per-contact send-time personalization (added 2026-12-18, see
 * docs/ARCHITECTURE.md -> "Per-contact send-time personalization") - looks
 * at every past open this address has ever recorded (across sequences,
 * other blasts, the one-off composer - any EmailSendLog row, not just this
 * blast's own history) and returns the UTC hour-of-day that shows up most
 * often, or null if this address has never opened anything yet (no history
 * to personalize from). This is "the hour they usually open mail", not
 * literal local time - Nova doesn't collect a contact's timezone, so UTC
 * hour-of-day is the honest granularity available without guessing one.
 */
async function computeBestSendHourUTC(db: TenantDb, tenantId: string, email: string): Promise<number | null> {
  const opens = await db.emailSendLog.findMany({
    where: { tenantId, toAddress: email.trim().toLowerCase(), openedAt: { not: null } },
    select: { openedAt: true },
  });
  if (opens.length === 0) return null;

  const countsByHour = new Array(24).fill(0);
  for (const { openedAt } of opens) {
    if (openedAt) countsByHour[openedAt.getUTCHours()] += 1;
  }
  let bestHour = 0;
  for (let hour = 1; hour < 24; hour++) {
    if (countsByHour[hour] > countsByHour[bestHour]) bestHour = hour;
  }
  return bestHour;
}

/** The next UTC instant that hits `hour`, strictly after `from` - today if
 * that hour hasn't happened yet today, otherwise tomorrow. Exported for
 * direct unit testing (pure function, no DB). */
export function nextOccurrenceOfHourUTC(hour: number, from: Date): Date {
  const next = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), hour, 0, 0, 0));
  if (next <= from) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}

/** Queues one EmailBlastQueuedSend per recipient instead of sending
 * immediately - emailBlastQueuedSendProcessor.ts's poller does the actual
 * sendEmail() call once each row's `scheduledFor` is due. A recipient with
 * no open history (computeBestSendHourUTC returns null) is scheduled for
 * right now, same as an ordinary immediate send, rather than being
 * skipped - "personalize when there's data, don't block on it otherwise". */
async function queueSendTimeOptimizedBlast(
  db: TenantDb,
  tenantId: string,
  blast: { id: string; subject: string; body: string; subscriptionTypeId: string | null },
  recipients: { id: string; properties: unknown }[],
) {
  const now = new Date();
  let queued = 0;
  for (const record of recipients) {
    const props = record.properties as Record<string, unknown>;
    const toAddress = props.email;
    if (typeof toAddress !== "string" || !toAddress) continue;

    const bestHour = await computeBestSendHourUTC(db, tenantId, toAddress);
    const scheduledFor = bestHour === null ? now : nextOccurrenceOfHourUTC(bestHour, now);
    await db.emailBlastQueuedSend.create({
      data: {
        tenantId,
        blastId: blast.id,
        recordId: record.id,
        toAddress,
        subject: renderTemplate(blast.subject, props),
        body: renderTemplate(blast.body, props),
        scheduledFor,
        subscriptionTypeId: blast.subscriptionTypeId,
      },
    });
    queued += 1;
  }

  return db.emailBlast.update({ where: { id: blast.id }, data: { status: "sending", recipientCount: queued } });
}

/**
 * Sends to the list's CURRENT membership at send time (a dynamic list is
 * resolved live via getListRecords - same "never cached" philosophy as
 * every other list read), one blast only ever sends once (status flips to
 * "sent" and a second attempt is rejected, not silently re-sent to
 * everyone again). Each recipient's send is isolated in its own
 * try/catch - same per-item-failure-isolation pattern as the CSV
 * importer - so one bad address or transient SMTP error doesn't abort the
 * rest of the blast. Every individual send still goes through the exact
 * same sendEmail()/EmailSendLog as every other email path in this app.
 *
 * A/B test blasts (subjectB set, added 2026-12-07) are dispatched to
 * sendEmailBlastTest instead - see its own doc comment. This function's own
 * behavior for a non-test blast (subjectB null) is unchanged from before
 * that feature existed.
 */
export async function sendEmailBlast(db: TenantDb, params: { tenantId: string; blastId: string }) {
  const blast = await db.emailBlast.findFirstOrThrow({ where: { id: params.blastId, tenantId: params.tenantId } });
  if (blast.status === "sent" || blast.status === "sending") {
    throw new EmailBlastAlreadySentError("This blast has already been sent");
  }

  if (blast.subjectB) {
    return sendEmailBlastTest(db, params);
  }

  // Admin-equivalent viewer deliberately, not a per-sender restriction -
  // "send to everyone on this list" was never in scope for the team
  // visibility rule (see getListRecords's doc comment).
  const recipients = await resolveBlastRecipients(db, { tenantId: params.tenantId, listId: blast.listId, excludeListId: blast.excludeListId });

  if (blast.sendTimeOptimized) {
    return queueSendTimeOptimizedBlast(db, params.tenantId, blast, recipients);
  }

  let sent = 0;
  for (const record of recipients) {
    const props = record.properties as Record<string, unknown>;
    const toAddress = props.email;
    if (typeof toAddress !== "string" || !toAddress) continue;

    try {
      await sendEmail(db, {
        tenantId: params.tenantId,
        toAddress,
        subject: renderTemplate(blast.subject, props),
        body: renderTemplate(blast.body, props),
        recordId: record.id,
        subscriptionTypeId: blast.subscriptionTypeId ?? undefined,
        // Added 2026-12-18 alongside the bounce/complaint health dashboard
        // (see docs/ARCHITECTURE.md) - this was the one sendEmail() call
        // site in this file that never attributed its EmailSendLog rows to
        // the blast they came from (sendEmailBlastTest/
        // finalizeEmailBlastTest both already did). Without it, a
        // per-blast report has nothing to join on for the common
        // (non-A/B) case.
        blastId: blast.id,
      });
      sent += 1;
    } catch {
      // Already logged to EmailSendLog with status "failed" by sendEmail
      // itself - the blast as a whole keeps going.
    }
  }

  return db.emailBlast.update({
    where: { id: blast.id },
    data: { status: "sent", sentAt: new Date(), recipientCount: sent },
  });
}

/**
 * The A/B path (added 2026-12-07, see docs/ARCHITECTURE.md -> "A/B
 * subject-line testing for Email Blasts"): subject-line-only testing, same
 * body for both variants. Resolves the list's CURRENT membership (same
 * live, never-cached read as the non-test path above), deterministically
 * takes the first `testPercent`% of that list as the test sample (no
 * shuffle - recipients are the dynamic/current list membership at send
 * time, so there's no "sample must match on resend" requirement to worry
 * about), and splits that sample ~50/50 by alternating index parity into
 * variant A (blast.subject) / variant B (blast.subjectB). Only the test
 * sample is sent to here - the remainder of the list is left untouched
 * until finalizeEmailBlastTest sends them the winning variant.
 */
export async function sendEmailBlastTest(db: TenantDb, params: { tenantId: string; blastId: string }) {
  const blast = await db.emailBlast.findFirstOrThrow({ where: { id: params.blastId, tenantId: params.tenantId } });
  if (blast.status !== "draft") {
    throw new EmailBlastAlreadySentError("This blast has already been sent");
  }
  if (!blast.subjectB || !blast.testPercent || !blast.winnerMetric || !blast.testDurationHours) {
    throw new EmailBlastTestConfigError("This blast is not configured as an A/B test");
  }

  const recipients = await resolveBlastRecipients(db, { tenantId: params.tenantId, listId: blast.listId, excludeListId: blast.excludeListId });

  const sampleSize = Math.min(recipients.length, Math.round((recipients.length * blast.testPercent) / 100));
  const testSample = recipients.slice(0, sampleSize);

  let sampleIndex = 0;
  let sent = 0;
  for (const record of testSample) {
    const props = record.properties as Record<string, unknown>;
    const toAddress = props.email;
    if (typeof toAddress !== "string" || !toAddress) continue;

    const variant: "A" | "B" = sampleIndex % 2 === 0 ? "A" : "B";
    sampleIndex += 1;
    const subject = variant === "A" ? blast.subject : blast.subjectB;

    try {
      await sendEmail(db, {
        tenantId: params.tenantId,
        toAddress,
        subject: renderTemplate(subject, props),
        body: renderTemplate(blast.body, props),
        recordId: record.id,
        blastId: blast.id,
        variant,
        subscriptionTypeId: blast.subscriptionTypeId ?? undefined,
      });
      sent += 1;
    } catch {
      // Already logged to EmailSendLog with status "failed" by sendEmail
      // itself - the test sample send keeps going.
    }
  }

  const now = new Date();
  const finalizeAt = new Date(now.getTime() + blast.testDurationHours * 60 * 60 * 1000);

  return db.emailBlast.update({
    where: { id: blast.id },
    data: { status: "testing", testSentAt: now, finalizeAt, recipientCount: sent },
  });
}

/**
 * Picks the winning variant (by blast.winnerMetric's open/click rate, ties
 * go to A) and sends that variant's subject to everyone on the list's
 * CURRENT membership (re-resolved live here, same "always live, never
 * cached" philosophy as every other read in this service) who wasn't
 * already part of the test sample - looked up by EmailSendLog rows that
 * already carry this blastId, matched by recordId OR toAddress so a
 * recipient who left and rejoined the list (same email, different record)
 * still isn't double-sent to. Called either by the poller
 * (emailBlastTestProcessor.ts) once `finalizeAt` has passed, or directly by
 * a manual "pick winner now" request (POST
 * /email-blasts/:blastId/finalize-test).
 */
export async function finalizeEmailBlastTest(db: TenantDb, params: { tenantId: string; blastId: string }) {
  // A manual "pick winner now" call and the poller can race each other for
  // this same blast - without a lock, both could read status "testing"
  // before either writes "sent", double-sending the whole remainder of the
  // list. Same `FOR UPDATE` guard as workflowDelayProcessor.ts's claim
  // query: when the poller calls in here it already holds this row's lock
  // (same transaction/connection - re-acquiring it is a no-op), so a
  // concurrent manual call blocks until that transaction commits, then
  // re-reads status as "sent" below and raises EmailBlastNotTestingError
  // instead of double-sending.
  await db.$queryRaw`SELECT id FROM "EmailBlast" WHERE id = ${params.blastId} AND "tenantId" = ${params.tenantId} FOR UPDATE`;
  const blast = await db.emailBlast.findFirstOrThrow({ where: { id: params.blastId, tenantId: params.tenantId } });
  if (blast.status !== "testing") {
    throw new EmailBlastNotTestingError("This blast is not currently running an A/B test");
  }

  const logs = await db.emailSendLog.findMany({ where: { tenantId: params.tenantId, blastId: blast.id } });

  const statsA = statsForVariant(logs, "A");
  const statsB = statsForVariant(logs, "B");
  const metricA = blast.winnerMetric === "click_rate" ? statsA.clickRatePct : statsA.openRatePct;
  const metricB = blast.winnerMetric === "click_rate" ? statsB.clickRatePct : statsB.openRatePct;
  const winningVariant: "A" | "B" = metricB > metricA ? "B" : "A"; // ties go to A
  const winningSubject = winningVariant === "A" ? blast.subject : blast.subjectB!;

  const alreadyContactedRecordIds = new Set(logs.map((l) => l.recordId).filter((id): id is string => !!id));
  const alreadyContactedEmails = new Set(logs.map((l) => l.toAddress));

  const recipients = await resolveBlastRecipients(db, { tenantId: params.tenantId, listId: blast.listId, excludeListId: blast.excludeListId });

  let remainderSent = 0;
  for (const record of recipients) {
    if (alreadyContactedRecordIds.has(record.id)) continue;
    const props = record.properties as Record<string, unknown>;
    const toAddress = props.email;
    if (typeof toAddress !== "string" || !toAddress) continue;
    if (alreadyContactedEmails.has(toAddress)) continue;

    try {
      await sendEmail(db, {
        tenantId: params.tenantId,
        toAddress,
        subject: renderTemplate(winningSubject, props),
        body: renderTemplate(blast.body, props),
        recordId: record.id,
        blastId: blast.id,
        variant: winningVariant,
        subscriptionTypeId: blast.subscriptionTypeId ?? undefined,
      });
      remainderSent += 1;
    } catch {
      // Already logged to EmailSendLog with status "failed" by sendEmail
      // itself - finalizing keeps going.
    }
  }

  return db.emailBlast.update({
    where: { id: blast.id },
    data: {
      status: "sent",
      sentAt: new Date(),
      winningVariant,
      recipientCount: (blast.recipientCount ?? 0) + remainderSent,
    },
  });
}

/** Per-variant {variant, sent, opened, openRatePct, clicked, clickRatePct}
 * for a test blast's EmailSendLog rows - live standings while a test is
 * still running, and the final result once finalized. Both variants are
 * always returned (zeroed out) even before any send has happened, so the
 * UI doesn't need to special-case "no data yet". */
export async function listEmailBlastVariantStats(db: TenantDb, tenantId: string, blastId: string): Promise<EmailBlastVariantStats[]> {
  await db.emailBlast.findFirstOrThrow({ where: { id: blastId, tenantId } });
  const logs = await db.emailSendLog.findMany({ where: { tenantId, blastId } });
  return [statsForVariant(logs, "A"), statsForVariant(logs, "B")];
}
