import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant, prisma } from "@nova/db";
import { brand } from "@nova/config";
import { requireSession } from "../../plugins/auth.js";
import { decryptSecret } from "../../lib/crypto.js";
import {
  CALL_OUTCOMES,
  connectTwilio,
  disconnectTwilio,
  fetchRecordingAudio,
  findDefaultForwardingNumber,
  getCallOutcomeAnalytics,
  getCallRecordingTarget,
  getMyCallingNumber,
  getTwilioConnection,
  listCallActivities,
  placeCall,
  RecordingNotAvailableError,
  recordCallStatusWebhook,
  recordInboundCall,
  renderBridgeTwiml,
  renderInboundTwiml,
  setCallOutcome,
  setMyCallingNumber,
  verifyTwilioSignature,
} from "./callingService.js";

export async function callingRoutes(app: FastifyInstance) {
  app.get("/calling/connection", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => getTwilioConnection(db, session.tenantId));
  });

  app.post("/calling/connect", async (req, reply) => {
    const session = requireSession(req);
    const connection = await withTenant(session.tenantId, (db) =>
      connectTwilio(db, { tenantId: session.tenantId, actorId: session.userId }),
    );
    return reply.code(201).send(connection);
  });

  app.delete("/calling/connect", async (req, reply) => {
    const session = requireSession(req);
    await withTenant(session.tenantId, (db) => disconnectTwilio(db, { tenantId: session.tenantId, actorId: session.userId }));
    return reply.code(204).send();
  });

  app.post("/calling/calls", async (req, reply) => {
    const session = requireSession(req);
    const body = z.object({ toNumber: z.string().min(1), recordId: z.string().uuid().optional() }).parse(req.body);
    try {
      const call = await withTenant(session.tenantId, (db) =>
        placeCall(db, { tenantId: session.tenantId, ...body, actorId: session.userId }),
      );
      return reply.code(201).send(call);
    } catch (err) {
      return reply.code(412).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get("/calling/calls", async (req) => {
    const session = requireSession(req);
    const { recordId } = req.query as { recordId?: string };
    return withTenant(session.tenantId, (db) => listCallActivities(db, session.tenantId, recordId));
  });

  // Call recording playback (added 2026-12-18) - the DB lookup (tenant-
  // scoped call + decrypted Twilio credentials) runs inside withTenant;
  // the actual download from Twilio deliberately runs OUTSIDE it - see
  // fetchWithTimeout.ts's doc comment on why an external fetch must never
  // run inside a withTenant transaction.
  app.get("/calling/calls/:callId/recording", async (req, reply) => {
    const session = requireSession(req);
    const { callId } = req.params as { callId: string };
    try {
      const target = await withTenant(session.tenantId, (db) => getCallRecordingTarget(db, { tenantId: session.tenantId, callId }));
      const audio = await fetchRecordingAudio(target);
      reply.type("audio/mpeg");
      return reply.send(audio);
    } catch (err) {
      if (err instanceof RecordingNotAvailableError) {
        return reply.code(404).send({ error: err.message });
      }
      throw err;
    }
  });

  app.get("/calling/analytics", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => getCallOutcomeAnalytics(db, session.tenantId));
  });

  // Settable on any call - real (Twilio) or manually logged - since a real
  // call's outcome usually isn't known until after it ends. See
  // docs/ARCHITECTURE.md -> "Call-outcome picklist".
  app.patch("/calling/calls/:callId/outcome", async (req) => {
    const session = requireSession(req);
    const { callId } = req.params as { callId: string };
    const { outcome } = z.object({ outcome: z.enum(CALL_OUTCOMES).nullable() }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setCallOutcome(db, { tenantId: session.tenantId, callId, outcome, actorType: "USER", actorId: session.userId }),
    );
  });

  // Self-service, not admin-gated like /users/:userId - every rep sets
  // their own number, the one real click-to-call rings before bridging.
  app.get("/calling/my-number", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => getMyCallingNumber(db, { tenantId: session.tenantId, userId: session.userId }));
  });

  app.patch("/calling/my-number", async (req) => {
    const session = requireSession(req);
    const body = z.object({ callForwardingNumber: z.string().min(1).nullable() }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setMyCallingNumber(db, { tenantId: session.tenantId, userId: session.userId, callForwardingNumber: body.callForwardingNumber }),
    );
  });
}

/**
 * Twilio has no bearer token to send, so the tenant is resolved from the
 * path itself and every request is then verified against THAT tenant's
 * own stored authToken via Twilio's documented X-Twilio-Signature scheme
 * (see callingService.ts's verifyTwilioSignature) - never trusted on the
 * path alone. Untestable live without a real Twilio account to send a
 * real signed callback, but the verification is Twilio's real published
 * algorithm, not a stub.
 */
export async function publicCallingWebhookRoutes(app: FastifyInstance) {
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => {
    try {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  /**
   * Fetched by Twilio once the REP's own phone (the first leg placeCall
   * dials) answers - returns the TwiML that bridges to the record's own
   * number, baked into the CallActivity row `callId` names. Same
   * signature-verification pattern as the status webhook below (never
   * trust the path alone) - Twilio signs a TwiML-fetch request exactly
   * the same documented way it signs a status-callback request.
   */
  app.post("/public/calling/voice/:tenantId/:callId", async (req, reply) => {
    const { tenantId, callId } = req.params as { tenantId: string; callId: string };
    const body = (req.body ?? {}) as Record<string, string>;
    const signature = req.headers["x-twilio-signature"];

    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) return reply.code(404).send();

    return withTenant(tenantId, async (db) => {
      const connection = await db.twilioConnection.findUnique({ where: { tenantId } });
      if (!connection || typeof signature !== "string") return reply.code(403).send();

      const url = `${req.protocol}://${req.hostname}${req.url}`;
      const authToken = decryptSecret(connection.authTokenEnc);
      if (!verifyTwilioSignature(authToken, url, body, signature)) {
        return reply.code(403).send();
      }

      const call = await db.callActivity.findFirst({ where: { id: callId, tenantId } });
      if (!call) return reply.code(404).send();

      reply.type("text/xml");
      return renderBridgeTwiml(call.toNumber, call.fromNumber);
    });
  });

  /**
   * Fetched by Twilio the moment anyone dials the tenant's provisioned
   * number directly - the inbound counterpart to the click-to-call bridge
   * above (added 2026-12-02; this number's VoiceUrl used to point at
   * Twilio's own demo page, so nothing here ever existed before - see
   * callingService.ts's connectTwilio and docs/ARCHITECTURE.md -> "Inbound
   * call tracking"). Same signature-verification posture as every other
   * webhook in this file.
   */
  app.post("/public/calling/inbound/:tenantId", async (req, reply) => {
    const { tenantId } = req.params as { tenantId: string };
    const body = (req.body ?? {}) as Record<string, string>;
    const signature = req.headers["x-twilio-signature"];

    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) return reply.code(404).send();

    return withTenant(tenantId, async (db) => {
      const connection = await db.twilioConnection.findUnique({ where: { tenantId } });
      if (!connection || typeof signature !== "string") return reply.code(403).send();

      const url = `${req.protocol}://${req.hostname}${req.url}`;
      const authToken = decryptSecret(connection.authTokenEnc);
      if (!verifyTwilioSignature(authToken, url, body, signature)) {
        return reply.code(403).send();
      }

      await recordInboundCall(db, { tenantId, fromNumber: body.From, toNumber: body.To, callSid: body.CallSid });
      const forwardToNumber = await findDefaultForwardingNumber(db, tenantId);

      reply.type("text/xml");
      return renderInboundTwiml({ brandName: brand.name, forwardToNumber, fromNumber: connection.fromNumber });
    });
  });

  app.post("/public/calling/status/:tenantId", async (req, reply) => {
    const { tenantId } = req.params as { tenantId: string };
    const body = (req.body ?? {}) as Record<string, string>;
    const signature = req.headers["x-twilio-signature"];

    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) return reply.code(404).send();

    return withTenant(tenantId, async (db) => {
      const connection = await db.twilioConnection.findUnique({ where: { tenantId } });
      if (!connection || typeof signature !== "string") return reply.code(403).send();

      const url = `${req.protocol}://${req.hostname}${req.url}`;
      const authToken = decryptSecret(connection.authTokenEnc);
      if (!verifyTwilioSignature(authToken, url, body, signature)) {
        return reply.code(403).send();
      }

      await recordCallStatusWebhook(db, {
        tenantId,
        callSid: body.CallSid,
        status: body.CallStatus,
        durationSeconds: body.CallDuration ? Number(body.CallDuration) : undefined,
        recordingUrl: body.RecordingUrl,
      });
      return reply.code(204).send();
    });
  });
}
