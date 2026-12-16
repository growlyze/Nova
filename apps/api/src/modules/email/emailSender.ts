import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import type { TenantDb } from "@nova/db";
import { prisma } from "@nova/db";
import { env, brand } from "@nova/config";
import { isSuppressed } from "./suppressionService.js";
import { isOptedOutOfSubscriptionType } from "./subscriptionTypesService.js";
import { createUnsubscribeToken } from "../../lib/unsubscribeToken.js";

/**
 * Resolves which tenant an EmailSendLog row belongs to, BEFORE a tenant
 * context exists - same chicken-and-egg problem as
 * apiTokensService.ts's findActiveTokenByPlaintext, same fix: the
 * SECURITY DEFINER `lookup_email_send_log` Postgres function
 * (packages/db/sql/bearer-lookup-functions.sql), which executes with its
 * owner's privileges internally but is only ever invoked here with an
 * exact id the caller already possesses. Used by
 * publicEmailTrackingRoutes.ts - the open/click tracking endpoints only
 * ever have this id in the URL, never a tenant slug. Found live-testing
 * (not during planning): an earlier version of those routes queried
 * EmailSendLog through the plain `prisma` client directly, with no tenant
 * context set - RLS silently matched zero rows on every update, so the
 * pixel/redirect both still appeared to work while openedAt/
 * firstClickedAt/clickCount were quietly never actually written.
 */
export async function resolveEmailSendLogTenant(logId: string): Promise<string | null> {
  const rows = await prisma.$queryRaw<{ id: string; tenant_id: string }[]>`SELECT * FROM lookup_email_send_log(${logId})`;
  return rows[0]?.tenant_id ?? null;
}

/**
 * Was a plain `Error` until this was caught live-testing Conversations'
 * email channel (2026-12-10): every other "external provider isn't set up"
 * case in this app (Calendar, Twilio, Slack, billing) throws a typed class
 * server.ts maps to a clean 412, but this one fell through to a bare 500
 * "internal_server_error" - invisible in every prior caller (sequences, the
 * one-off composer, blasts) because none of them had been exercised
 * end-to-end against an unconfigured SMTP host until now.
 */
export class SmtpNotConfiguredError extends Error {}

let transporter: ReturnType<typeof nodemailer.createTransport> | null = null;

function getTransporter() {
  if (!env.smtp.host) {
    throw new SmtpNotConfiguredError("Email is not configured - set SMTP_HOST/SMTP_USER/SMTP_PASS/SMTP_FROM (see .env.example)");
  }
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.port === 465,
      auth: env.smtp.user ? { user: env.smtp.user, pass: env.smtp.pass } : undefined,
      // sendEmail() always runs inside the same db transaction as whatever
      // triggered it (withTenant wraps every call - see
      // packages/db/src/client.ts), which has its own ~5s timeout. Same
      // latent risk discovered live in workflowEngine.ts's call_webhook
      // action, closed the same way here: a timeout well under Prisma's
      // default turns "SMTP server is slow/unresponsive" into an ordinary
      // caught send failure instead of taking the whole transaction (and
      // whatever record write triggered it) down with it.
      connectionTimeout: 3000,
      socketTimeout: 3000,
    });
  }
  return transporter;
}

/** Fills `{{property_name}}` placeholders from a record's properties. Unknown
 * placeholders are left as-is rather than silently blanked, so a typo'd
 * property name is visible in the sent email instead of hidden. */
export function renderTemplate(template: string, properties: Record<string, unknown>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key: string) => {
    const value = properties[key];
    return value === undefined || value === null ? match : String(value);
  });
}

/**
 * Per-user email signature (added 2026-12-15, see docs/ARCHITECTURE.md ->
 * "Per-user email signature") - a pure function so it's unit-testable
 * without a DB/SMTP, same posture as renderTemplate above. Appended right
 * after the message body, before the unsubscribe footer (if any) that
 * sendEmail adds afterward - the signature is part of the message, the
 * footer is boilerplate. A null/empty signature is a no-op.
 */
export function appendSignature(body: string, signature: string | null | undefined): string {
  if (!signature || !signature.trim()) return body;
  return `${body}\n\n${signature}`;
}

const URL_PATTERN = /https?:\/\/[^\s<>"]+/g;

/**
 * Builds the HTML part of a send: plain-text body with newlines turned into
 * `<br>` (this app has never had a rich-text email editor - see
 * EmailSequenceStep.body/EmailBlast - so there's no markup to preserve
 * beyond that), every bare URL rewritten through the click-tracking
 * redirect (publicEmailTrackingRoutes.ts), and a 1x1 tracking pixel
 * appended last. `logId` is generated BEFORE the send (sendEmail below) so
 * both tracking endpoints can be embedded in the very email whose
 * EmailSendLog row they'll later update - this is why that row's `id` is
 * passed in explicitly on create instead of left to its own default.
 */
function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function buildTrackedHtml(body: string, logId: string): string {
  // Pull raw URLs out to placeholder tokens BEFORE escaping the surrounding
  // text, so a URL containing "&" in its own query string (e.g.
  // "?a=1&b=2") doesn't get mangled by the escaping pass below, and so each
  // one can be wrapped in a real, clickable <a href> rather than left as
  // inert escaped text (most email clients do auto-linkify bare URLs, but
  // relying on that is fragile - this works everywhere).
  const links: string[] = [];
  const withPlaceholders = body.replace(URL_PATTERN, (url) => {
    links.push(url);
    return `\u0000LINK${links.length - 1}\u0000`;
  });

  const escaped = escapeHtml(withPlaceholders).replace(/\u0000LINK(\d+)\u0000/g, (_match, idx: string) => {
    const original = links[Number(idx)];
    const tracked = `${brand.url}/public/email/click/${logId}?url=${encodeURIComponent(original)}`;
    return `<a href="${tracked.replace(/"/g, "&quot;")}">${escapeHtml(original)}</a>`;
  });

  const htmlBody = escaped.split("\n").join("<br>\n");
  return `${htmlBody}\n<img src="${brand.url}/public/email/open/${logId}" width="1" height="1" alt="" style="display:none" />`;
}

/**
 * The mini-app's single entry point - callable standalone (a direct "send
 * this email" request) or from the workflow engine's `send_email` action.
 * Every send is logged (sent/failed/suppressed) to EmailSendLog,
 * independent of the general AuditLog, so delivery history survives even
 * if the audit log is pruned later.
 *
 * `category` (added 2026-12-01, default "marketing") is the deliverability/
 * compliance gate: a "marketing" send checks EmailSuppression first (an
 * address that clicked the unsubscribe footer this same function appends)
 * and, if suppressed, logs `status: "suppressed"` and returns WITHOUT
 * sending or throwing - same "log clearly, never silently vanish" posture
 * as every other skip in this app (e.g. a workflow action's if/then
 * condition). "transactional" sends (team invites, portal magic links)
 * skip the suppression check entirely and get no footer - an account
 * holder can't "unsubscribe" from their own sign-in link.
 */
export async function sendEmail(
  db: TenantDb,
  params: {
    tenantId: string;
    toAddress: string;
    subject: string;
    body: string;
    sequenceId?: string;
    /** Which EmailSequenceStep this send came from (added 2026-12-16, see
     * docs/ARCHITECTURE.md -> "Sequence performance dashboard") - lets
     * open/click rate be rolled up per step, not just per sequence. Only
     * the sequence processor passes this (sequenceTaskSteps never call
     * sendEmail; every other caller has no step to attribute to). */
    sequenceStepId?: string;
    recordId?: string;
    category?: "transactional" | "marketing";
    /** A/B subject-line testing attribution (added 2026-12-07) - which
     * EmailBlast/variant this send belongs to, so open/click rate can later
     * be computed per variant. Both optional and unrelated to every other
     * caller of this function (sequences, the one-off composer, the
     * workflow send_email action never pass these). */
    blastId?: string;
    variant?: "A" | "B";
    /** Conversations' email channel (added 2026-12-10): a pre-generated
     * Message-ID to send with (rather than leaving it to nodemailer's own
     * default), and the Message-ID this send is in reply to, so the
     * recipient's mail client threads it correctly and a later reply's own
     * In-Reply-To can be matched back to a specific prior message. Unused
     * by every other caller (sequences, the one-off composer, blasts, the
     * workflow send_email action). */
    messageId?: string;
    inReplyTo?: string;
    /** Granular subscription type attribution (added 2026-12-12, see
     * docs/ARCHITECTURE.md -> "Granular email subscription types /
     * preference center") - when set, a "marketing" send ALSO checks
     * SubscriptionTypeOptOut for this specific category, on top of (not
     * instead of) the global EmailSuppression check above. Unset means
     * "no category tag" - only the global check applies, same as before
     * this feature existed. */
    subscriptionTypeId?: string;
    /** Per-user email signature (added 2026-12-15) - when set, that user's
     * User.emailSignature (if any) is appended to the body. Only the
     * one-off composer routes (emailRoutes.ts) pass this - sequences,
     * blasts, and the workflow send_email action aren't sent "as" a
     * specific logged-in actor the way a 1:1 compose action is. */
    appendSignatureForUserId?: string;
  },
): Promise<void> {
  const category = params.category ?? "marketing";

  if (category === "marketing" && (await isSuppressed(db, params.tenantId, params.toAddress))) {
    await db.emailSendLog.create({
      data: {
        tenantId: params.tenantId,
        toAddress: params.toAddress,
        subject: params.subject,
        status: "suppressed",
        sequenceId: params.sequenceId,
        sequenceStepId: params.sequenceStepId,
        recordId: params.recordId,
        blastId: params.blastId,
        variant: params.variant,
      },
    });
    return;
  }

  if (
    category === "marketing" &&
    params.subscriptionTypeId &&
    (await isOptedOutOfSubscriptionType(db, { tenantId: params.tenantId, subscriptionTypeId: params.subscriptionTypeId, email: params.toAddress }))
  ) {
    await db.emailSendLog.create({
      data: {
        tenantId: params.tenantId,
        toAddress: params.toAddress,
        subject: params.subject,
        status: "suppressed",
        sequenceId: params.sequenceId,
        sequenceStepId: params.sequenceStepId,
        recordId: params.recordId,
        blastId: params.blastId,
        variant: params.variant,
      },
    });
    return;
  }

  // Signature goes on first (it's part of the message), THEN the
  // unsubscribe/preferences footer (boilerplate) below.
  const signature = params.appendSignatureForUserId
    ? (await db.user.findUnique({ where: { id: params.appendSignatureForUserId } }))?.emailSignature
    : undefined;
  const bodyWithSignature = appendSignature(params.body, signature);

  // "Manage preferences" links to the SAME preference-center page
  // regardless of whether this particular send is tagged with a
  // subscriptionTypeId - the page lists every subscription type the
  // tenant has, not just the one (if any) this blast belongs to.
  const body =
    category === "marketing"
      ? `${bodyWithSignature}\n\n---\nUnsubscribe: ${brand.url}/public/unsubscribe?token=${encodeURIComponent(createUnsubscribeToken({ tenantId: params.tenantId, email: params.toAddress }))}\nManage preferences: ${brand.url}/public/preferences?token=${encodeURIComponent(createUnsubscribeToken({ tenantId: params.tenantId, email: params.toAddress }))}`
      : bodyWithSignature;

  // Generated before sending (not left to EmailSendLog's own @default) so
  // the pixel/click-redirect URLs embedded in the email body itself can
  // name the exact row they'll later update - see buildTrackedHtml above.
  // Open/click tracking is marketing-only, same scoping as the suppression
  // check and unsubscribe footer above: a transactional send (an invite, a
  // portal magic link) gets no pixel and no rewritten links, since tracking
  // a security-sensitive auth link adds a wrinkle for zero benefit there.
  const logId = randomUUID();
  const html = category === "marketing" ? buildTrackedHtml(body, logId) : undefined;

  try {
    await getTransporter().sendMail({
      from: env.smtp.fromAddress || env.smtp.user,
      to: params.toAddress,
      subject: params.subject,
      text: body,
      html,
      ...(params.messageId ? { messageId: params.messageId } : {}),
      ...(params.inReplyTo ? { inReplyTo: params.inReplyTo, references: params.inReplyTo } : {}),
    });
    await db.emailSendLog.create({
      data: {
        id: logId,
        tenantId: params.tenantId,
        toAddress: params.toAddress,
        subject: params.subject,
        status: "sent",
        sequenceId: params.sequenceId,
        sequenceStepId: params.sequenceStepId,
        recordId: params.recordId,
        blastId: params.blastId,
        variant: params.variant,
      },
    });
  } catch (err) {
    await db.emailSendLog.create({
      data: {
        id: logId,
        tenantId: params.tenantId,
        toAddress: params.toAddress,
        subject: params.subject,
        status: "failed",
        error: err instanceof Error ? err.message : String(err),
        sequenceId: params.sequenceId,
        sequenceStepId: params.sequenceStepId,
        recordId: params.recordId,
        blastId: params.blastId,
        variant: params.variant,
      },
    });
    throw err;
  }
}
