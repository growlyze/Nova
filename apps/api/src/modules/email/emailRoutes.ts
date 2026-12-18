import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { requireObjectAction } from "../../lib/roles.js";
import { resolveRecordViewer } from "../../lib/recordViewer.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { getRecord } from "../records/recordsService.js";
import { brand } from "@nova/config";
import { sendEmail } from "./emailSender.js";
import { ensureEmailBounceWebhookToken, listSuppressions, removeSuppression, suppressEmail } from "./suppressionService.js";
import { createSubscriptionType, deleteSubscriptionType, listSubscriptionTypes } from "./subscriptionTypesService.js";
import {
  addSequenceStep,
  createSequence,
  deleteSequence,
  enrollRecord,
  getSequenceAnalytics,
  listSequences,
  removeSequenceStep,
  setSequenceActive,
  setSequenceStepBranch,
  setSequenceStepVariant,
} from "./sequencesService.js";
import { slugify } from "../../lib/slug.js";
import { renderMeetingLinks } from "../meetings/bookingPagesService.js";

const SendEmailBody = z.object({
  toAddress: z.string().email(),
  subject: z.string().min(1),
  body: z.string().min(1),
});

const CreateSequenceBody = z.object({ name: z.string().min(1), objectType: z.string().min(1) });
const StepBranchBody = z.object({
  branch: z.object({ branchAfterHours: z.number().int().min(1), branchIfNotOpenedStepId: z.string() }).nullable(),
});
const StepVariantBody = z.object({
  variantB: z.object({ subject: z.string().min(1), body: z.string().min(1) }).nullable(),
});
const AddStepBody = z.discriminatedUnion("stepType", [
  z.object({
    stepType: z.literal("EMAIL"),
    subject: z.string().min(1),
    body: z.string().min(1),
    delayHours: z.number().int().min(0).optional(),
  }),
  z.object({
    stepType: z.literal("TASK"),
    taskType: z.enum(["call", "email", "todo"]),
    taskSubject: z.string().min(1),
    pauseUntilDone: z.boolean().optional(),
    delayHours: z.number().int().min(0).optional(),
  }),
]);

export async function emailRoutes(app: FastifyInstance) {
  // Standalone use of the mini-app: send one email with no sequence involved.
  app.post("/email/send", async (req, reply) => {
    const session = requireSession(req);
    const body = SendEmailBody.parse(req.body);
    // Catch inside the transaction (same pattern as the sequence processor)
    // so a failed send's EmailSendLog row still commits, instead of being
    // undone by the rollback a rethrown error would otherwise trigger.
    const result = await withTenant(session.tenantId, async (db) => {
      try {
        const senderUserId = session.userId;
        await sendEmail(db, {
          tenantId: session.tenantId,
          appendSignatureForUserId: session.userId,
          ...body,
          subject: await renderMeetingLinks(db, body.subject, { tenantId: session.tenantId, senderUserId }),
          body: await renderMeetingLinks(db, body.body, { tenantId: session.tenantId, senderUserId }),
        });
        return { ok: true as const };
      } catch (err) {
        return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
      }
    });
    if (!result.ok) return reply.code(502).send({ error: result.error });
    return { ok: true };
  });

  // One-off "send email from this record" (added 2026-12-07, see
  // docs/ARCHITECTURE.md -> "One-off email composer") - HubSpot's record
  // pages have this as a first-class action; before this, emailSender.ts
  // was only ever reached through an EmailSequence step. No new send-path
  // code here: this calls the exact same sendEmail() a sequence step
  // calls, just with `recordId` set and no `sequenceId` - sendEmail already
  // supported a record-scoped, sequence-less send, so this route is the
  // only thing that was actually missing. Same nested auth/visibility shape
  // as smsRoutes.ts's record-scoped POST.
  app.post("/records/:objectTypeName/:id/emails", async (req, reply) => {
    const session = requireSession(req);
    const { objectTypeName, id } = req.params as { objectTypeName: string; id: string };
    const input = SendEmailBody.parse(req.body);
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "edit", recordId: id });

    const result = await withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      await getRecord(db, session.tenantId, id, viewer); // visibility-gated, throws 404 if not visible
      try {
        const senderUserId = session.userId;
        await sendEmail(db, {
          tenantId: session.tenantId,
          recordId: id,
          appendSignatureForUserId: session.userId,
          ...input,
          subject: await renderMeetingLinks(db, input.subject, { tenantId: session.tenantId, senderUserId }),
          body: await renderMeetingLinks(db, input.body, { tenantId: session.tenantId, senderUserId }),
        });
        return { ok: true as const };
      } catch (err) {
        return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
      }
    });
    if (!result.ok) return reply.code(502).send({ error: result.error });
    return reply.code(201).send({ ok: true });
  });

  app.get("/email-suppressions", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listSuppressions(db, session.tenantId));
  });

  app.delete("/email-suppressions/:id", async (req, reply) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    await withTenant(session.tenantId, (db) => removeSuppression(db, session.tenantId, id));
    return reply.code(204).send();
  });

  // Manual suppression add (added 2026-12-18, see docs/ARCHITECTURE.md ->
  // "Bounce/complaint suppression") - for an address a tenant knows bounced
  // or complained (e.g. reported by their ESP's dashboard) before any
  // webhook is wired up. Ungated like the GET/DELETE routes above - no
  // capability check exists on this feature today.
  app.post("/email-suppressions", async (req, reply) => {
    const session = requireSession(req);
    const body = z.object({ email: z.string().email(), reason: z.string().min(1).optional() }).parse(req.body);
    const created = await withTenant(session.tenantId, (db) => suppressEmail(db, { tenantId: session.tenantId, ...body }));
    return reply.code(201).send(created);
  });

  // Lazily creates and returns this tenant's bounce/complaint webhook URL -
  // same "ensure on first ask" shape as /conversations/inbound-email-address.
  app.get("/email-bounce-webhook", async (req) => {
    const session = requireSession(req);
    const token = await ensureEmailBounceWebhookToken(session.tenantId);
    return { url: `${brand.url}/api/inbound/email-bounce/${token}` };
  });

  // Granular email subscription types (added 2026-12-12, see
  // docs/ARCHITECTURE.md -> "Granular email subscription types /
  // preference center") - simple tenant-side settings CRUD, same shape as
  // email-suppressions above. `key` is derived from `name` via the same
  // slugify() the tenant-signup flow already uses, not caller-supplied -
  // it's an internal form-field identifier, not something a tenant admin
  // needs to think about.
  app.get("/subscription-types", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listSubscriptionTypes(db, session.tenantId));
  });

  app.post("/subscription-types", async (req, reply) => {
    const session = requireSession(req);
    const { name } = z.object({ name: z.string().min(1) }).parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createSubscriptionType(db, { tenantId: session.tenantId, name, key: slugify(name) }),
    );
    return reply.code(201).send(created);
  });

  app.delete("/subscription-types/:id", async (req, reply) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    await withTenant(session.tenantId, (db) => deleteSubscriptionType(db, session.tenantId, id));
    return reply.code(204).send();
  });

  app.get("/sequences", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listSequences(db, session.tenantId));
  });

  app.post("/sequences", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateSequenceBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createSequence(db, { tenantId: session.tenantId, ...body, actorType: "USER", actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.post("/sequences/:sequenceId/steps", async (req, reply) => {
    const session = requireSession(req);
    const { sequenceId } = req.params as { sequenceId: string };
    const body = AddStepBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      addSequenceStep(db, { tenantId: session.tenantId, sequenceId, ...body }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/sequences/:sequenceId/steps/:stepId/branch", async (req) => {
    const session = requireSession(req);
    const { sequenceId, stepId } = req.params as { sequenceId: string; stepId: string };
    const { branch } = StepBranchBody.parse(req.body);
    return withTenant(session.tenantId, (db) => setSequenceStepBranch(db, { tenantId: session.tenantId, sequenceId, stepId, branch }));
  });

  app.patch("/sequences/:sequenceId/steps/:stepId/variant", async (req) => {
    const session = requireSession(req);
    const { sequenceId, stepId } = req.params as { sequenceId: string; stepId: string };
    const { variantB } = StepVariantBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setSequenceStepVariant(db, { tenantId: session.tenantId, sequenceId, stepId, variantB }),
    );
  });

  app.patch("/sequences/:sequenceId/active", async (req) => {
    const session = requireSession(req);
    const { sequenceId } = req.params as { sequenceId: string };
    const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setSequenceActive(db, { tenantId: session.tenantId, sequenceId, isActive, actorType: "USER", actorId: session.userId }),
    );
  });

  app.delete("/sequences/:sequenceId/steps/:stepId", async (req, reply) => {
    const session = requireSession(req);
    const { sequenceId, stepId } = req.params as { sequenceId: string; stepId: string };
    await withTenant(session.tenantId, (db) =>
      removeSequenceStep(db, { tenantId: session.tenantId, sequenceId, stepId, actorType: "USER", actorId: session.userId }),
    );
    return reply.code(204).send();
  });

  app.delete("/sequences/:sequenceId", async (req, reply) => {
    const session = requireSession(req);
    const { sequenceId } = req.params as { sequenceId: string };
    await withTenant(session.tenantId, (db) =>
      deleteSequence(db, { tenantId: session.tenantId, sequenceId, actorType: "USER", actorId: session.userId }),
    );
    return reply.code(204).send();
  });

  app.post("/sequences/:sequenceId/enroll", async (req, reply) => {
    const session = requireSession(req);
    const { sequenceId } = req.params as { sequenceId: string };
    const { recordId } = z.object({ recordId: z.string().uuid() }).parse(req.body);
    const enrollment = await withTenant(session.tenantId, (db) =>
      enrollRecord(db, { tenantId: session.tenantId, sequenceId, recordId, actorType: "USER", actorId: session.userId }),
    );
    return reply.code(201).send(enrollment);
  });

  app.get("/sequences/:sequenceId/analytics", async (req) => {
    const session = requireSession(req);
    const { sequenceId } = req.params as { sequenceId: string };
    return withTenant(session.tenantId, (db) => getSequenceAnalytics(db, { tenantId: session.tenantId, sequenceId }));
  });
}
