import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import {
  checkAvailability,
  createEvent,
  disconnect,
  getAuthUrl,
  getConnectionStatus,
  listUpcomingEvents,
} from "./calendarService.js";

const CreateEventBody = z.object({
  summary: z.string().min(1),
  description: z.string().optional(),
  startISO: z.string().datetime(),
  endISO: z.string().datetime(),
  attendeeEmails: z.array(z.string().email()).optional(),
});

export async function calendarRoutes(app: FastifyInstance) {
  app.get("/integrations/google-calendar/connect", async (req) => {
    const session = requireSession(req);
    return { url: getAuthUrl({ tenantId: session.tenantId, userId: session.userId }) };
  });

  app.get("/integrations/google-calendar/status", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => getConnectionStatus(db, session.tenantId, session.userId));
  });

  app.delete("/integrations/google-calendar", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) =>
      disconnect(db, { tenantId: session.tenantId, userId: session.userId, actorType: "USER", actorId: session.userId }),
    );
  });

  app.get("/integrations/google-calendar/availability", async (req) => {
    const session = requireSession(req);
    const { start, end } = z.object({ start: z.string().datetime(), end: z.string().datetime() }).parse(req.query);
    return withTenant(session.tenantId, (db) =>
      checkAvailability(db, { tenantId: session.tenantId, userId: session.userId, startISO: start, endISO: end }),
    );
  });

  app.get("/integrations/google-calendar/events", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) =>
      listUpcomingEvents(db, { tenantId: session.tenantId, userId: session.userId }),
    );
  });

  app.post("/integrations/google-calendar/events", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateEventBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createEvent(db, {
        tenantId: session.tenantId,
        userId: session.userId,
        ...body,
        actorType: "USER",
        actorId: session.userId,
      }),
    );
    return reply.code(201).send(created);
  });
}
