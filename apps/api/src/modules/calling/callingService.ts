import { createHmac } from "node:crypto";
import type { TenantDb } from "@nova/db";
import type { ActorType, CallStatus } from "@prisma/client";
import { env, brand } from "@nova/config";
import { recordAudit } from "../audit/auditService.js";
import { decryptSecret, encryptSecret } from "../../lib/crypto.js";
import { fetchWithTimeout } from "../../lib/fetchWithTimeout.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { evaluateTriggersForRecord } from "../workflows/workflowEngine.js";
import { createNotification } from "../notifications/notificationsService.js";

export class TwilioNotConnectedError extends Error {}
/** The calling rep hasn't set their own phone number yet - real
 * click-to-call has to ring somewhere before it can bridge to the
 * record's number, and there's no sane default to fall back to. */
export class AgentPhoneNotSetError extends Error {}
/** The platform's own master Twilio account isn't configured - distinct
 * from TwilioNotConnectedError ("this tenant hasn't enabled calling yet"):
 * this one means calling isn't available on this deployment AT ALL yet,
 * for any tenant, until the operator supplies TWILIO_MASTER_ACCOUNT_SID/
 * TWILIO_MASTER_AUTH_TOKEN. */
export class TwilioNotConfiguredError extends Error {}

function assertMasterConfigured(): void {
  if (!env.twilio.masterAccountSid || !env.twilio.masterAuthToken) {
    throw new TwilioNotConfiguredError(
      "Calling isn't set up on this deployment yet - the operator needs to add TWILIO_MASTER_ACCOUNT_SID/TWILIO_MASTER_AUTH_TOKEN.",
    );
  }
}

function twilioBasicAuth(sid: string, token: string): string {
  return `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`;
}

/** `path` is everything after `/2010-04-01/`, spelled out in full by each
 * caller (e.g. `"Accounts.json"` for the collection itself, or
 * `` `Accounts/${subSid}/Calls.json` `` for a subaccount's own resource) -
 * deliberately not auto-prefixed with "Accounts/", since the one
 * collection-level call (creating a subaccount) has no account-id segment
 * before ".json" and a template that always inserted a slash there
 * produced the wrong URL (`Accounts/.json` instead of `Accounts.json`).
 * Exported for smsService.ts to reuse - the SMS mini-app sends through the
 * same Twilio REST surface, under the same tenant subaccount, and shouldn't
 * duplicate this. */
export async function twilioApi(
  method: "GET" | "POST" | "DELETE",
  path: string,
  authSid: string,
  authToken: string,
  body?: Record<string, string>,
): Promise<Record<string, unknown>> {
  const res = await fetchWithTimeout(`https://api.twilio.com/2010-04-01/${path}`, {
    method,
    headers: {
      Authorization: twilioBasicAuth(authSid, authToken),
      ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: body ? new URLSearchParams(body).toString() : undefined,
  });
  // A successful DELETE returns 204 with no body - .json() on an empty
  // body would throw, so this is tolerated the same way a non-JSON error
  // body already is below, rather than treated as a parse failure.
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(typeof json.message === "string" ? json.message : `Twilio API request failed (${res.status})`);
  }
  return json;
}

/**
 * "Enable calling" - a single click, no form. The tenant never sees or
 * provides a Twilio credential at all; this is what makes it match
 * HubSpot's own "just click Connect" experience instead of the original
 * "go find your Account SID/Auth Token and paste them in" design (see
 * docs/CHANGELOG.md 2026-12-01 for why that changed). Under the hood:
 *
 * 1. Create a Twilio Subaccount for this tenant under the platform's own
 *    master account - real tenant isolation and per-tenant Twilio billing
 *    visibility, without the tenant ever touching Twilio directly.
 * 2. Using THAT subaccount's own (freshly minted) credentials, find and
 *    purchase an available phone number, wiring its status callback at
 *    the real webhook this app already verifies signatures against
 *    (publicCallingWebhookRoutes) - a step the original design left for
 *    the tenant to configure manually and never actually told them to.
 * 3. Store the subaccount's own sid/token/number - `placeCall` below is
 *    unchanged, since from its perspective this still just reads a
 *    TwilioConnection row.
 */
export async function connectTwilio(db: TenantDb, params: { tenantId: string; actorId: string }) {
  assertMasterConfigured();
  const master = { sid: env.twilio.masterAccountSid, token: env.twilio.masterAuthToken };

  const subaccount = await twilioApi("POST", "Accounts.json", master.sid, master.token, { FriendlyName: `tenant:${params.tenantId}` });
  const subSid = String(subaccount.sid);
  const subToken = String(subaccount.auth_token);

  const available = (await twilioApi(
    "GET",
    `Accounts/${subSid}/AvailablePhoneNumbers/US/Local.json?VoiceEnabled=true&Limit=1`,
    subSid,
    subToken,
  )) as { available_phone_numbers?: { phone_number: string }[] };
  const candidate = available.available_phone_numbers?.[0];
  if (!candidate) {
    throw new Error("No phone numbers are currently available to provision - try again shortly.");
  }

  const purchased = await twilioApi("POST", `Accounts/${subSid}/IncomingPhoneNumbers.json`, subSid, subToken, {
    PhoneNumber: candidate.phone_number,
    StatusCallback: `${brand.url}/public/calling/status/${params.tenantId}`,
    // Inbound calls - someone dialing this number directly, not the
    // click-to-call bridge above - land here (added 2026-12-02; this used
    // to point at Twilio's own demo page, meaning a real inbound call was
    // never logged anywhere at all. Caught live-checking calling tracking,
    // not during the original build - see docs/ARCHITECTURE.md -> "Inbound
    // call tracking").
    VoiceUrl: `${brand.url}/public/calling/inbound/${params.tenantId}`,
    // Inbound texts to this same number - added 2026-12-05 alongside the
    // SMS mini-app (see smsService.ts). A tenant that connected calling
    // BEFORE this existed won't have this set on their already-provisioned
    // number; they'd need to disconnect/reconnect to pick it up - see
    // docs/ARCHITECTURE.md -> "Two-way SMS" for this documented limitation.
    SmsUrl: `${brand.url}/public/sms/inbound/${params.tenantId}`,
  });

  const connection = await db.twilioConnection.upsert({
    where: { tenantId: params.tenantId },
    create: {
      tenantId: params.tenantId,
      accountSid: subSid,
      authTokenEnc: encryptSecret(subToken),
      fromNumber: candidate.phone_number,
      phoneNumberSid: String(purchased.sid),
    },
    update: {
      accountSid: subSid,
      authTokenEnc: encryptSecret(subToken),
      fromNumber: candidate.phone_number,
      phoneNumberSid: String(purchased.sid),
    },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "twilio.connect",
    after: { fromNumber: connection.fromNumber },
  });

  return { fromNumber: connection.fromNumber, createdAt: connection.createdAt };
}

export async function getTwilioConnection(db: TenantDb, tenantId: string) {
  const connection = await db.twilioConnection.findUnique({ where: { tenantId } });
  if (!connection) return { connected: false as const };
  // No accountSid in the response either, now that it's an
  // auto-provisioned subaccount the tenant never set up - the phone
  // number is the only thing meaningful to show them.
  return { connected: true as const, fromNumber: connection.fromNumber };
}

/** Best-effort releases the provisioned number and closes the Twilio
 * subaccount (so the operator isn't billed for an orphaned number) before
 * removing the local row - but removes the local row regardless of
 * whether the Twilio-side cleanup succeeds, so a tenant disconnecting
 * calling is never blocked by a flaky Twilio API call. */
export async function disconnectTwilio(db: TenantDb, params: { tenantId: string; actorId: string }) {
  const connection = await db.twilioConnection.findUnique({ where: { tenantId: params.tenantId } });
  if (!connection) return { ok: true as const };

  try {
    const authToken = decryptSecret(connection.authTokenEnc);
    await twilioApi(
      "DELETE",
      `Accounts/${connection.accountSid}/IncomingPhoneNumbers/${connection.phoneNumberSid}.json`,
      connection.accountSid,
      authToken,
    );
    // Closing a subaccount is done AS the parent (master) account, not the
    // subaccount itself - Twilio doesn't let a subaccount close itself.
    if (env.twilio.masterAccountSid && env.twilio.masterAuthToken) {
      await twilioApi("POST", `Accounts/${connection.accountSid}.json`, env.twilio.masterAccountSid, env.twilio.masterAuthToken, {
        Status: "closed",
      });
    }
  } catch {
    // Swallow - cleanup is best-effort, see doc comment above.
  }

  await db.twilioConnection.delete({ where: { id: connection.id } });
  await recordAudit(db, { tenantId: params.tenantId, actorType: "USER", actorId: params.actorId, action: "twilio.disconnect" });
  return { ok: true as const };
}

export async function getMyCallingNumber(db: TenantDb, params: { tenantId: string; userId: string }) {
  const user = await db.user.findFirstOrThrow({ where: { id: params.userId, tenantId: params.tenantId } });
  return { callForwardingNumber: user.callForwardingNumber };
}

export async function setMyCallingNumber(
  db: TenantDb,
  params: { tenantId: string; userId: string; callForwardingNumber: string | null },
) {
  const user = await db.user.update({
    where: { id: params.userId },
    data: { callForwardingNumber: params.callForwardingNumber },
  });
  return { callForwardingNumber: user.callForwardingNumber };
}

/** The TwiML Twilio fetches once the REP's leg (see placeCall) answers -
 * bridges to the record's own number, with the tenant's Twilio number as
 * caller ID so the person being called sees the business's number, not
 * the rep's personal one. XML-escaped since a phone number is untrusted
 * input by the time it reaches here in principle, even though in
 * practice it's always digits/+ from this app's own stored CallActivity. */
export function renderBridgeTwiml(toNumber: string, callerId: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  // record="record-from-answer-dual" (added 2026-12-18, see
  // docs/ARCHITECTURE.md -> "Call recording playback & analytics") -
  // without this, recordCallStatusWebhook's `recordingUrl` param (which
  // the status-callback plumbing was already built to accept) could never
  // actually have a value: Twilio only adds RecordingUrl/RecordingSid/
  // RecordingDuration to a call's status callback when recording was
  // actually turned on for that call. Dual-channel (not mono) so each
  // leg's audio stays on its own channel.
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Dial callerId="${esc(callerId)}" record="record-from-answer-dual">${esc(toNumber)}</Dial></Response>`;
}

/**
 * Real click-to-call: dials the REP's own phone first (`callForwardingNumber`),
 * and only once they pick up does Twilio fetch `Url` below to learn what
 * to do next - which bridges to the record's number via `renderBridgeTwiml`,
 * served by `publicCallingWebhookRoutes`'s `/public/calling/voice/...`.
 * This is the same two-leg "ring the agent, then connect" pattern every
 * real calling product (HubSpot included) uses for click-to-call that
 * doesn't require a browser-based softphone SDK. Needs a real, funded
 * Twilio (sub)account + a Twilio-verified `fromNumber` to exercise fully
 * end to end; cleanly rejects with TwilioNotConnectedError/
 * AgentPhoneNotSetError when either half of what it needs is missing
 * (the boundary that IS fully testable without real credentials), and
 * logs a CallActivity row regardless of outcome - never a silent no-op.
 */
export async function placeCall(
  db: TenantDb,
  params: { tenantId: string; toNumber: string; recordId?: string; actorId: string },
) {
  const connection = await db.twilioConnection.findUnique({ where: { tenantId: params.tenantId } });
  if (!connection) {
    throw new TwilioNotConnectedError("Twilio is not connected for this tenant - connect it from Settings first.");
  }

  const agent = await db.user.findFirstOrThrow({ where: { id: params.actorId, tenantId: params.tenantId } });
  if (!agent.callForwardingNumber) {
    throw new AgentPhoneNotSetError("Set your own phone number under Calling first - that's what rings before connecting you.");
  }

  const call = await db.callActivity.create({
    data: {
      tenantId: params.tenantId,
      recordId: params.recordId,
      direction: "OUTBOUND",
      fromNumber: connection.fromNumber,
      toNumber: params.toNumber,
      status: "QUEUED",
      createdBy: params.actorId,
    },
  });
  // "call_logged" workflow trigger (added 2026-12-11) - fires the moment
  // the call is logged, same as HubSpot's own "Call" event, not on a later
  // status transition (completed/failed) - see workflowEngine.ts's
  // evaluateTriggersForRecord doc comment.
  await evaluateTriggersForRecord(db, "call_logged", {
    tenantId: params.tenantId,
    recordId: call.recordId,
    actorType: "USER",
    actorId: params.actorId,
  });

  try {
    const authToken = decryptSecret(connection.authTokenEnc);
    const json = await twilioApi("POST", `Accounts/${connection.accountSid}/Calls.json`, connection.accountSid, authToken, {
      // Rings the rep's own phone first - the customer's number is never
      // dialed directly by this request at all; it only gets dialed once
      // the rep answers and Twilio fetches `Url` below.
      To: agent.callForwardingNumber,
      From: connection.fromNumber,
      Url: `${brand.url}/public/calling/voice/${params.tenantId}/${call.id}`,
    });

    return db.callActivity.update({ where: { id: call.id }, data: { status: "RINGING", externalCallSid: String(json.sid) } });
  } catch (err) {
    const updated = await db.callActivity.update({ where: { id: call.id }, data: { status: "FAILED" } });
    await recordAudit(db, {
      tenantId: params.tenantId,
      actorType: "USER",
      actorId: params.actorId,
      action: "call.failed",
      recordId: call.id,
      after: { error: err instanceof Error ? err.message : String(err) },
    });
    return updated;
  }
}

export async function listCallActivities(db: TenantDb, tenantId: string, recordId?: string) {
  return db.callActivity.findMany({
    where: { tenantId, ...(recordId ? { recordId } : {}) },
    orderBy: { createdAt: "desc" },
  });
}

export class RecordingNotAvailableError extends Error {}

interface RecordingFetchTarget {
  recordingUrl: string;
  accountSid: string;
  authToken: string;
}

/**
 * Call recording playback (added 2026-12-18, see docs/ARCHITECTURE.md ->
 * "Call recording playback & analytics"). Split into two steps - same
 * "DB read inside the transaction, external fetch outside it" shape
 * fetchWithTimeout.ts's doc comment prescribes - so the Twilio download
 * below never runs inside a `withTenant` transaction. This one (the DB
 * half) resolves what fetchRecordingAudio needs: the stored recording URL
 * (a bare, unauthenticated Twilio Recording resource URL - fetching the
 * actual audio needs Basic auth with the tenant's OWN subaccount
 * credentials, same as every other Twilio REST call in this file) plus
 * that same tenant's decrypted Twilio credentials.
 */
export async function getCallRecordingTarget(
  db: TenantDb,
  params: { tenantId: string; callId: string },
): Promise<RecordingFetchTarget> {
  const call = await db.callActivity.findFirst({ where: { id: params.callId, tenantId: params.tenantId } });
  if (!call?.recordingUrl) {
    throw new RecordingNotAvailableError("No recording is available for this call.");
  }
  const connection = await db.twilioConnection.findUnique({ where: { tenantId: params.tenantId } });
  if (!connection) {
    throw new RecordingNotAvailableError("No recording is available for this call.");
  }
  return { recordingUrl: call.recordingUrl, accountSid: connection.accountSid, authToken: decryptSecret(connection.authTokenEnc) };
}

/** The external half of recording playback - see getCallRecordingTarget's
 * doc comment for why these are two separate functions. Twilio's stored
 * `recordingUrl` is the bare Recording resource URL (no extension); a
 * `.mp3` suffix is what actually returns playable audio bytes, same
 * Basic-auth scheme as twilioApi's own `twilioBasicAuth` helper. */
export async function fetchRecordingAudio(target: RecordingFetchTarget): Promise<Buffer> {
  const res = await fetchWithTimeout(`${target.recordingUrl}.mp3`, {
    headers: { Authorization: twilioBasicAuth(target.accountSid, target.authToken) },
    timeoutMs: 15_000,
  });
  if (!res.ok) {
    throw new RecordingNotAvailableError(`Could not fetch the call recording (${res.status}).`);
  }
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Call outcome analytics (added 2026-12-18, see docs/ARCHITECTURE.md ->
 * "Call recording playback & analytics") - the one call-level breakdown
 * `getCommunicationsAnalytics` (reportsService.ts) doesn't already cover:
 * that report aggregates connect/no-answer RATE off CallActivity.status
 * (a technical delivery status), never the business-level `outcome`
 * picklist a rep sets by hand. Surfaced on the Calling page itself, not
 * folded into the cross-channel report, since G2 reviews of HubSpot's own
 * calling tool specifically flag that call analytics tends to live
 * outside the CRM in a third-party tool - the point here is keeping it a
 * click away from where calls are actually made and logged, not another
 * cross-channel rollup.
 */
export async function getCallOutcomeAnalytics(db: TenantDb, tenantId: string) {
  const calls = await db.callActivity.findMany({
    where: { tenantId },
    select: { outcome: true, durationSeconds: true, recordingUrl: true },
  });

  const outcomeCounts: Record<CallOutcome | "not_set", number> = {
    connected: 0,
    left_voicemail: 0,
    left_live_message: 0,
    no_answer: 0,
    busy: 0,
    wrong_number: 0,
    not_set: 0,
  };
  for (const call of calls) {
    const key = (call.outcome as CallOutcome | null) ?? "not_set";
    outcomeCounts[key in outcomeCounts ? key : "not_set"]++;
  }

  const totalTalkTimeSeconds = calls.reduce((sum, c) => sum + (c.durationSeconds ?? 0), 0);
  const recordedCallCount = calls.filter((c) => c.recordingUrl !== null).length;

  return { totalCalls: calls.length, outcomeCounts, totalTalkTimeSeconds, recordedCallCount };
}

/** Call-outcome picklist (added 2026-12-09, see docs/ARCHITECTURE.md ->
 * "Call-outcome picklist") - HubSpot's own fixed set of business-level
 * call results, distinct from CallActivity.status (a technical delivery
 * status). Shared by both logEngagement's "call" input (set at
 * manual-log time) and setCallOutcome below (set/changed afterward, on
 * any call - real or logged). */
export const CALL_OUTCOMES = ["connected", "left_voicemail", "left_live_message", "no_answer", "busy", "wrong_number"] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

export class InvalidCallOutcomeError extends Error {}

export async function setCallOutcome(
  db: TenantDb,
  params: { tenantId: string; callId: string; outcome: CallOutcome | null; actorType: ActorType; actorId: string },
) {
  if (params.outcome && !CALL_OUTCOMES.includes(params.outcome)) {
    throw new InvalidCallOutcomeError(`outcome must be one of: ${CALL_OUTCOMES.join(", ")}`);
  }
  await db.callActivity.findFirstOrThrow({ where: { id: params.callId, tenantId: params.tenantId } });
  const call = await db.callActivity.update({
    where: { id: params.callId },
    data: { outcome: params.outcome },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "call.set_outcome",
    recordId: call.recordId ?? undefined,
    after: { callId: call.id, outcome: params.outcome },
  });

  return call;
}

/** Twilio signs every status-callback request with X-Twilio-Signature:
 * base64(HMAC-SHA1(authToken, url + sorted-concatenated-params)) - the
 * real, documented algorithm, verified here with the tenant's own stored
 * authToken rather than trusting the callback's own claimed tenant.
 * Untestable live without a real Twilio account to receive a callback
 * from, but correct per Twilio's own published spec. */
export function verifyTwilioSignature(authToken: string, url: string, params: Record<string, string>, signature: string): boolean {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + params[key], url);
  const expected = createHmac("sha1", authToken).update(data, "utf8").digest("base64");
  return expected === signature;
}

export async function recordCallStatusWebhook(
  db: TenantDb,
  params: { tenantId: string; callSid: string; status: string; durationSeconds?: number; recordingUrl?: string },
) {
  const call = await db.callActivity.findFirst({ where: { tenantId: params.tenantId, externalCallSid: params.callSid } });
  if (!call) return;

  const statusMap: Record<string, CallStatus> = {
    completed: "COMPLETED",
    failed: "FAILED",
    busy: "FAILED",
    "no-answer": "NO_ANSWER",
    ringing: "RINGING",
    "in-progress": "IN_PROGRESS",
  };

  await db.callActivity.update({
    where: { id: call.id },
    data: {
      status: statusMap[params.status] ?? "COMPLETED",
      durationSeconds: params.durationSeconds,
      recordingUrl: params.recordingUrl,
    },
  });
}

/** Exported for smsService.ts's opt-out lookup - same digits-only
 * normalization, same reasoning (see findContactByPhone's doc comment just
 * below), shared rather than duplicated. */
export function normalizePhone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const digits = value.replace(/\D/g, "");
  return digits.length > 0 ? digits : null;
}

/**
 * "phone" is NOT a unique PropertyDefinition (seedDefaults.ts) - unlike
 * email, there's no PropertyUniqueValue index to look it up by, and
 * forcing uniqueness on it automatically here would risk throwing
 * PropertyConflictError for any tenant with existing null/duplicate phone
 * values (see PropertyDefinition.isUnique's "retrofittable uniqueness"
 * doc comment - that's an explicit, tenant-initiated action, never
 * something this code should silently do). Falls back to an in-application
 * scan instead, normalizing both sides to digits-only before comparing
 * (so "+1 (555) 123-4567" and "5551234567" match) - fine at this app's
 * current contact-list scale, same "fetch and filter in code" tradeoff
 * dynamic Lists already make (listsService.ts).
 */
/** Exported for smsService.ts's recordInboundSms - the same "attribute an
 * inbound contact by phone" need recordInboundCall already has. */
export async function findContactByPhone(db: TenantDb, tenantId: string, phoneNumber: string): Promise<string | null> {
  const target = normalizePhone(phoneNumber);
  if (!target) return null;

  const contactType = await getObjectTypeByName(db, tenantId, "contact");
  const contacts = await db.crmRecord.findMany({
    where: { tenantId, objectTypeId: contactType.id },
    select: { id: true, properties: true },
  });
  const match = contacts.find((c) => normalizePhone((c.properties as Record<string, unknown>).phone) === target);
  return match?.id ?? null;
}

/** The first user with their own forwarding number set (owner, then admin,
 * then anyone) - a reasonable default "ring someone" target for an inbound
 * call with no per-tenant "team phone tree" concept to pick from instead.
 * Null means nobody has set one yet. Exported (rather than folded into
 * findDefaultForwardingNumber below) so recordInboundCall's record-pop
 * notification (added 2026-12-18) can target the actual user id, not just
 * their phone number. */
export async function findDefaultForwardingUser(
  db: TenantDb,
  tenantId: string,
): Promise<{ id: string; callForwardingNumber: string } | null> {
  for (const role of ["owner", "admin"]) {
    const user = await db.user.findFirst({ where: { tenantId, role, callForwardingNumber: { not: null } } });
    if (user?.callForwardingNumber) return { id: user.id, callForwardingNumber: user.callForwardingNumber };
  }
  const anyUser = await db.user.findFirst({ where: { tenantId, callForwardingNumber: { not: null } } });
  return anyUser?.callForwardingNumber ? { id: anyUser.id, callForwardingNumber: anyUser.callForwardingNumber } : null;
}

/** The inbound call still gets logged even when this returns null - it
 * just can't ring anyone (see renderInboundTwiml). */
export async function findDefaultForwardingNumber(db: TenantDb, tenantId: string): Promise<string | null> {
  const user = await findDefaultForwardingUser(db, tenantId);
  return user?.callForwardingNumber ?? null;
}

/** The TwiML Twilio fetches for an inbound call to the tenant's own
 * number - greets the caller with the tenant's brand name, then either
 * bridges to whoever's set up to receive calls (findDefaultForwardingNumber)
 * or, if nobody has, says so and ends the call cleanly rather than ringing
 * into nothing. XML-escaped for the same reason renderBridgeTwiml is -
 * untrusted input (the tenant's own brand name) in principle. */
export function renderInboundTwiml(params: { brandName: string; forwardToNumber: string | null; fromNumber: string }): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const greeting = `Thanks for calling ${esc(params.brandName)}.`;
  if (!params.forwardToNumber) {
    return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${greeting} No one is available to take your call right now. Please try again later.</Say></Response>`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${greeting} Please hold while we connect you.</Say><Dial callerId="${esc(params.fromNumber)}">${esc(params.forwardToNumber)}</Dial></Response>`;
}

/**
 * Logs an inbound call the moment Twilio's VoiceUrl webhook fires (added
 * 2026-12-02 - there was no inbound call tracking of any kind before this;
 * see docs/ARCHITECTURE.md -> "Inbound call tracking"). Tries to attribute
 * it to a Contact by phone number (best-effort, see findContactByPhone's
 * known limitations); `recordId` stays null for an unrecognized caller,
 * same as a CallActivity row from placeCall's optional param.
 */
export async function recordInboundCall(
  db: TenantDb,
  params: { tenantId: string; fromNumber: string; toNumber: string; callSid: string },
) {
  const recordId = await findContactByPhone(db, params.tenantId, params.fromNumber).catch(() => null);
  const call = await db.callActivity.create({
    data: {
      tenantId: params.tenantId,
      recordId: recordId ?? undefined,
      direction: "INBOUND",
      fromNumber: params.fromNumber,
      toNumber: params.toNumber,
      status: "IN_PROGRESS",
      externalCallSid: params.callSid,
      createdBy: "system:inbound_call",
    },
  });
  await evaluateTriggersForRecord(db, "call_logged", {
    tenantId: params.tenantId,
    recordId: call.recordId,
    actorType: "SYSTEM",
    actorId: "system:inbound_call",
  });
  await notifyIncomingCall(db, { tenantId: params.tenantId, fromNumber: params.fromNumber, recordId }).catch(() => {});
  return call;
}

/**
 * Inbound call record-pop (added 2026-12-18, see docs/ARCHITECTURE.md ->
 * "Inbound call record-pop notification") - a real, open request on
 * HubSpot's own Ideas Forum: automatically surface the matched contact
 * record the moment an inbound call comes in, rather than making the rep
 * go find it themselves. Deliberately reuses the existing Notification
 * center (notificationsService.ts) rather than inventing a parallel
 * delivery mechanism - IncomingCallBanner.tsx (the web side) polls
 * notifications at the same 5s cadence Conversations.tsx already uses
 * (the fastest existing poll interval in this app - see
 * docs/ARCHITECTURE.md -> "Notification center" for why there's no
 * websocket/SSE layer to push this instead), filtering to this
 * notification's own `type` and a short recency window so a stale one
 * from an hour ago never "pops" after the fact.
 *
 * Targets whoever `findDefaultForwardingUser` would actually ring (same
 * owner -> admin -> anyone priority renderInboundTwiml's forwarding
 * number already uses) - there's no per-tenant "team phone tree" to pick
 * a more specific recipient from. Best-effort, same posture as every
 * other notification trigger in this app (wrapped in `.catch(() => {})`
 * by the caller) - a notification must never be able to fail the call
 * that's actually being logged.
 */
async function notifyIncomingCall(
  db: TenantDb,
  params: { tenantId: string; fromNumber: string; recordId: string | null },
): Promise<void> {
  const forwardingUser = await findDefaultForwardingUser(db, params.tenantId);
  if (!forwardingUser) return;

  let message = `Incoming call from ${params.fromNumber}`;
  let linkUrl: string | undefined;
  if (params.recordId) {
    const record = await db.crmRecord.findUnique({ where: { id: params.recordId }, select: { primaryLabel: true } });
    if (record?.primaryLabel) message = `Incoming call from ${record.primaryLabel}`;
    linkUrl = `/objects/contact/${params.recordId}`;
  }

  await createNotification(db, { tenantId: params.tenantId, userId: forwardingUser.id, type: "inbound_call", message, linkUrl });
}
