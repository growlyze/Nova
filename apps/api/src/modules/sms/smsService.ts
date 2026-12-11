import type { TenantDb } from "@nova/db";
import type { SmsStatus } from "@prisma/client";
import { brand } from "@nova/config";
import { recordAudit } from "../audit/auditService.js";
import { decryptSecret } from "../../lib/crypto.js";
import { findContactByPhone, normalizePhone, twilioApi, TwilioNotConnectedError } from "../calling/callingService.js";
import { evaluateTriggersForRecord } from "../workflows/workflowEngine.js";

/** A recipient has texted STOP and not since re-opted in - blocks sendSms
 * entirely, before any row is created. This is the real compliance
 * enforcement that makes this SMS mini-app stronger than HubSpot's own:
 * an opt-out blocks sends, not just a UI warning. */
export class SmsOptedOutError extends Error {}

async function isOptedOut(db: TenantDb, tenantId: string, phoneNumber: string): Promise<boolean> {
  const target = normalizePhone(phoneNumber);
  if (!target) return false;
  const row = await db.smsOptOut.findUnique({ where: { tenantId_phoneNumber: { tenantId, phoneNumber: target } } });
  return row !== null && row.optedInAt === null;
}

/**
 * Real outbound SMS, reusing the exact same per-tenant Twilio number
 * TwilioConnection already provisions for calling (added 2026-12-05, see
 * docs/ARCHITECTURE.md -> "Two-way SMS") - zero extra onboarding beyond
 * having calling connected.
 *
 * Mirrors placeCall's contract exactly: TwilioNotConnectedError/
 * SmsOptedOutError are precondition failures that throw BEFORE anything is
 * persisted, but once an SmsMessage row exists, a Twilio-side send failure
 * is caught and recorded as a FAILED row rather than thrown - so the direct
 * UI caller always gets back a real (if failed) message rather than a
 * thrown error. workflowEngine.ts's "send_sms" action explicitly checks the
 * returned status and throws itself when it's FAILED, so a workflow run
 * still reports the step as failed - see that file's doc comment.
 */
export async function sendSms(
  db: TenantDb,
  params: { tenantId: string; recordId?: string; toNumber: string; body: string; actorId: string },
) {
  const connection = await db.twilioConnection.findUnique({ where: { tenantId: params.tenantId } });
  if (!connection) {
    throw new TwilioNotConnectedError("Twilio is not connected for this tenant - connect it from Settings first.");
  }

  if (await isOptedOut(db, params.tenantId, params.toNumber)) {
    throw new SmsOptedOutError("This number has opted out of texts and can't be messaged until they reply START.");
  }

  const message = await db.smsMessage.create({
    data: {
      tenantId: params.tenantId,
      recordId: params.recordId,
      direction: "OUTBOUND",
      fromNumber: connection.fromNumber,
      toNumber: params.toNumber,
      body: params.body,
      status: "QUEUED",
      createdBy: params.actorId,
    },
  });

  try {
    const authToken = decryptSecret(connection.authTokenEnc);
    const json = await twilioApi("POST", `Accounts/${connection.accountSid}/Messages.json`, connection.accountSid, authToken, {
      To: params.toNumber,
      From: connection.fromNumber,
      Body: params.body,
      StatusCallback: `${brand.url}/public/sms/status/${params.tenantId}`,
    });
    return db.smsMessage.update({ where: { id: message.id }, data: { status: "SENT", externalMessageSid: String(json.sid) } });
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const updated = await db.smsMessage.update({ where: { id: message.id }, data: { status: "FAILED", errorCode: errorMessage } });
    await recordAudit(db, {
      tenantId: params.tenantId,
      actorType: "USER",
      actorId: params.actorId,
      action: "sms.failed",
      recordId: message.id,
      after: { error: errorMessage },
    });
    return updated;
  }
}

export async function listSmsMessages(db: TenantDb, tenantId: string, recordId?: string) {
  return db.smsMessage.findMany({
    where: { tenantId, ...(recordId ? { recordId } : {}) },
    orderBy: { createdAt: "desc" },
  });
}

/** XML-escaped for the same reason renderBridgeTwiml/renderInboundTwiml are -
 * untrusted input in principle, even though in practice it's always one of
 * this file's own fixed compliance strings. */
export function renderSmsTwiml(replyBody?: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  if (!replyBody) return `<?xml version="1.0" encoding="UTF-8"?><Response></Response>`;
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${esc(replyBody)}</Message></Response>`;
}

const STOP_KEYWORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"]);
const START_KEYWORDS = new Set(["START", "UNSTOP", "YES"]);
const HELP_KEYWORDS = new Set(["HELP", "INFO"]);

/**
 * Fired by Twilio's SmsUrl webhook the moment anyone texts the tenant's
 * provisioned number (added 2026-12-05, see connectTwilio's SmsUrl wiring
 * and docs/ARCHITECTURE.md -> "Two-way SMS"). Handles the standard
 * STOP/START/HELP carrier-compliance keywords BEFORE falling through to a
 * normal inbound message - the real differentiator vs. HubSpot's own SMS,
 * which doesn't automate this. Always persists the inbound SmsMessage row,
 * even for a keyword message, so the opt-out/opt-in request itself is
 * visible in the record's history.
 */
export async function recordInboundSms(
  db: TenantDb,
  params: { tenantId: string; fromNumber: string; toNumber: string; body: string; messageSid: string },
) {
  const normalizedBody = params.body.trim().toUpperCase();
  const recordId = await findContactByPhone(db, params.tenantId, params.fromNumber).catch(() => null);

  const message = await db.smsMessage.create({
    data: {
      tenantId: params.tenantId,
      recordId: recordId ?? undefined,
      direction: "INBOUND",
      fromNumber: params.fromNumber,
      toNumber: params.toNumber,
      body: params.body,
      status: "RECEIVED",
      externalMessageSid: params.messageSid,
      createdBy: "system:inbound_sms",
    },
  });
  // "sms_received" workflow trigger (added 2026-12-11) - fires for every
  // inbound text, including a STOP/START/HELP compliance keyword (it IS a
  // received message), before the keyword-specific branches below.
  await evaluateTriggersForRecord(db, "sms_received", {
    tenantId: params.tenantId,
    recordId: message.recordId,
    actorType: "SYSTEM",
    actorId: "system:inbound_sms",
  });

  if (STOP_KEYWORDS.has(normalizedBody)) {
    const target = normalizePhone(params.fromNumber);
    if (target) {
      await db.smsOptOut.upsert({
        where: { tenantId_phoneNumber: { tenantId: params.tenantId, phoneNumber: target } },
        create: { tenantId: params.tenantId, phoneNumber: target, optedOutAt: new Date(), optedInAt: null },
        update: { optedOutAt: new Date(), optedInAt: null },
      });
    }
    await recordAudit(db, {
      tenantId: params.tenantId,
      actorType: "SYSTEM",
      actorId: "system:inbound_sms",
      action: "sms.opted_out",
      recordId: recordId ?? undefined,
      after: { fromNumber: params.fromNumber },
    });
    return {
      message,
      autoReplyBody: "You have been unsubscribed and will not receive further messages. Reply START to resubscribe.",
    };
  }

  if (START_KEYWORDS.has(normalizedBody)) {
    const target = normalizePhone(params.fromNumber);
    if (target) {
      const existing = await db.smsOptOut.findUnique({ where: { tenantId_phoneNumber: { tenantId: params.tenantId, phoneNumber: target } } });
      if (existing) {
        await db.smsOptOut.update({ where: { id: existing.id }, data: { optedInAt: new Date() } });
      }
    }
    await recordAudit(db, {
      tenantId: params.tenantId,
      actorType: "SYSTEM",
      actorId: "system:inbound_sms",
      action: "sms.opted_in",
      recordId: recordId ?? undefined,
      after: { fromNumber: params.fromNumber },
    });
    return { message, autoReplyBody: "You're resubscribed and will receive messages again." };
  }

  if (HELP_KEYWORDS.has(normalizedBody)) {
    return { message, autoReplyBody: `Need help? Contact ${brand.name} support. Reply STOP to unsubscribe.` };
  }

  return { message, autoReplyBody: undefined as string | undefined };
}

/** Mirrors recordCallStatusWebhook's shape and no-op-if-not-found behavior
 * exactly - Twilio's MessageStatus values mapped to SmsStatus. */
export async function recordSmsStatusWebhook(
  db: TenantDb,
  params: { tenantId: string; messageSid: string; status: string; errorCode?: string },
) {
  const message = await db.smsMessage.findFirst({ where: { tenantId: params.tenantId, externalMessageSid: params.messageSid } });
  if (!message) return;

  const statusMap: Record<string, SmsStatus> = {
    queued: "QUEUED",
    accepted: "QUEUED",
    sending: "QUEUED",
    sent: "SENT",
    delivered: "DELIVERED",
    undelivered: "UNDELIVERED",
    failed: "FAILED",
  };

  await db.smsMessage.update({
    where: { id: message.id },
    data: {
      status: statusMap[params.status] ?? message.status,
      errorCode: params.errorCode,
    },
  });
}
