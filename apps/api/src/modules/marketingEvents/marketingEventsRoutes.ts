import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { getEventWithRegistrations, registerContact, setRegistrationStatus } from "./marketingEventsService.js";

const RegisterContactBody = z.object({
  contactId: z.string().uuid(),
});

const SetStatusBody = z.object({
  status: z.enum(["registered", "attended", "no_show", "cancelled"]),
});

export async function marketingEventsRoutes(app: FastifyInstance) {
  app.get("/marketing-events/:eventId", async (req) => {
    const session = requireSession(req);
    const { eventId } = req.params as { eventId: string };
    return withTenant(session.tenantId, (db) => getEventWithRegistrations(db, session.tenantId, eventId));
  });

  app.post("/marketing-events/:eventId/registrations", async (req, reply) => {
    const session = requireSession(req);
    const { eventId } = req.params as { eventId: string };
    const { contactId } = RegisterContactBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      registerContact(db, { tenantId: session.tenantId, eventId, contactId, actorType: "USER", actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/marketing-events/registrations/:registrationId", async (req) => {
    const session = requireSession(req);
    const { registrationId } = req.params as { registrationId: string };
    const { status } = SetStatusBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setRegistrationStatus(db, { tenantId: session.tenantId, registrationId, status, actorId: session.userId }),
    );
  });
}
