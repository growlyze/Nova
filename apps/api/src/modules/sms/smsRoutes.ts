import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant, prisma } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { requireObjectAction } from "../../lib/roles.js";
import { resolveRecordViewer } from "../../lib/recordViewer.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { getRecord } from "../records/recordsService.js";
import { decryptSecret } from "../../lib/crypto.js";
import { verifyTwilioSignature } from "../calling/callingService.js";
import { listSmsMessages, recordInboundSms, recordSmsStatusWebhook, renderSmsTwiml, sendSms } from "./smsService.js";

const SendSmsBody = z.object({ toNumber: z.string().min(1), body: z.string().min(1).max(1600) });

export async function smsRoutes(app: FastifyInstance) {
  // Same nesting/auth shape as engagementsRoutes.ts's one route - gated by
  // both object-level "edit" permission and the record's own visibility
  // rules (team-restricted records), not just tenant membership.
  app.post("/records/:objectTypeName/:id/sms", async (req, reply) => {
    const session = requireSession(req);
    const { objectTypeName, id } = req.params as { objectTypeName: string; id: string };
    const input = SendSmsBody.parse(req.body);
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "edit", recordId: id });

    const created = await withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      await getRecord(db, session.tenantId, id, viewer); // visibility-gated, throws 404 if not visible
      return sendSms(db, { tenantId: session.tenantId, recordId: id, toNumber: input.toNumber, body: input.body, actorId: session.userId });
    });
    return reply.code(201).send(created);
  });

  app.get("/records/:objectTypeName/:id/sms", async (req) => {
    const session = requireSession(req);
    const { objectTypeName, id } = req.params as { objectTypeName: string; id: string };
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "view" });

    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      await getRecord(db, session.tenantId, id, viewer); // visibility-gated, throws 404 if not visible
      return listSmsMessages(db, session.tenantId, id);
    });
  });
}

/**
 * Twilio has no bearer token to send, so the tenant is resolved from the
 * path itself and every request is then verified against THAT tenant's own
 * stored authToken via Twilio's documented X-Twilio-Signature scheme - same
 * posture as publicCallingWebhookRoutes.ts, which this mirrors exactly.
 * Registered as its own separate plugin (not folded into
 * publicCallingWebhookRoutes) so its own `addContentTypeParser` call lives
 * in its own encapsulated Fastify context - each `app.register(...)` call
 * gets its own child context unless wrapped with fastify-plugin, so two
 * sibling plugins each adding a parser for the same content-type does not
 * collide; verified by this file's own integration test actually hitting
 * both webhook route groups in the same test run without Fastify throwing.
 */
export async function publicSmsWebhookRoutes(app: FastifyInstance) {
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => {
    try {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  app.post("/public/sms/inbound/:tenantId", async (req, reply) => {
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

      const result = await recordInboundSms(db, {
        tenantId,
        fromNumber: body.From,
        toNumber: body.To,
        body: body.Body ?? "",
        messageSid: body.MessageSid,
      });

      reply.type("text/xml");
      return renderSmsTwiml(result.autoReplyBody);
    });
  });

  app.post("/public/sms/status/:tenantId", async (req, reply) => {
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

      await recordSmsStatusWebhook(db, {
        tenantId,
        messageSid: body.MessageSid,
        status: body.MessageStatus,
        errorCode: body.ErrorCode,
      });
      return reply.code(204).send();
    });
  });
}
