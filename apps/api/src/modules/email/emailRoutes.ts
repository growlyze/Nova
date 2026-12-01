import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { sendEmail } from "./emailSender.js";
import { listSuppressions, removeSuppression } from "./suppressionService.js";
import {
  addSequenceStep,
  createSequence,
  deleteSequence,
  enrollRecord,
  listSequences,
  removeSequenceStep,
  setSequenceActive,
} from "./sequencesService.js";

const SendEmailBody = z.object({
  toAddress: z.string().email(),
  subject: z.string().min(1),
  body: z.string().min(1),
});

const CreateSequenceBody = z.object({ name: z.string().min(1), objectType: z.string().min(1) });
const AddStepBody = z.object({ subject: z.string().min(1), body: z.string().min(1), delayHours: z.number().int().min(0).optional() });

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
        await sendEmail(db, { tenantId: session.tenantId, ...body });
        return { ok: true as const };
      } catch (err) {
        return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
      }
    });
    if (!result.ok) return reply.code(502).send({ error: result.error });
    return { ok: true };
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
}
