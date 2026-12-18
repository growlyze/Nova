import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { brand } from "@nova/config";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import {
  createBookingPage,
  deleteBookingPage,
  listBookingPages,
  updateBookingPageScheduling,
  updateBookingPageTimezone,
} from "./bookingPagesService.js";

const CreateBody = z.object({
  name: z.string().min(1),
  durationMinutes: z.number().int().min(5).max(480).optional(),
  hostTimezone: z.string().min(1).optional(),
  rotationUserIds: z.array(z.string()).max(20).optional(),
  bufferBeforeMinutes: z.number().int().min(0).max(1440).optional(),
  bufferAfterMinutes: z.number().int().min(0).max(1440).optional(),
  minimumNoticeHours: z.number().int().min(0).max(720).optional(),
  isGroupMeeting: z.boolean().optional(),
});

const UpdateTimezoneBody = z.object({
  hostTimezone: z.string().min(1),
});

const UpdateSchedulingBody = z.object({
  bufferBeforeMinutes: z.number().int().min(0).max(1440).optional(),
  bufferAfterMinutes: z.number().int().min(0).max(1440).optional(),
  minimumNoticeHours: z.number().int().min(0).max(720).optional(),
});

export async function bookingPagesRoutes(app: FastifyInstance) {
  app.get("/booking-pages", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, async (db) => {
      const [pages, tenant] = await Promise.all([
        listBookingPages(db, session.tenantId),
        db.tenant.findUniqueOrThrow({ where: { id: session.tenantId } }),
      ]);
      return pages.map((p) => ({ ...p, bookingUrl: `${brand.url}/public/book/${tenant.slug}/${p.id}` }));
    });
  });

  app.post("/booking-pages", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateBody.parse(req.body);
    const { created, tenant } = await withTenant(session.tenantId, async (db) => {
      const created = await createBookingPage(db, {
        tenantId: session.tenantId,
        userId: session.userId,
        name: body.name,
        durationMinutes: body.durationMinutes,
        hostTimezone: body.hostTimezone,
        rotationUserIds: body.rotationUserIds,
        bufferBeforeMinutes: body.bufferBeforeMinutes,
        bufferAfterMinutes: body.bufferAfterMinutes,
        minimumNoticeHours: body.minimumNoticeHours,
        isGroupMeeting: body.isGroupMeeting,
      });
      const tenant = await db.tenant.findUniqueOrThrow({ where: { id: session.tenantId } });
      return { created, tenant };
    });
    return reply.code(201).send({ ...created, bookingUrl: `${brand.url}/public/book/${tenant.slug}/${created.id}` });
  });

  app.patch("/booking-pages/:id/timezone", async (req, reply) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    const body = UpdateTimezoneBody.parse(req.body);
    await withTenant(session.tenantId, (db) => updateBookingPageTimezone(db, session.tenantId, id, body.hostTimezone));
    return reply.code(204).send();
  });

  app.patch("/booking-pages/:id/scheduling", async (req, reply) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    const body = UpdateSchedulingBody.parse(req.body);
    await withTenant(session.tenantId, (db) => updateBookingPageScheduling(db, session.tenantId, id, body));
    return reply.code(204).send();
  });

  app.delete("/booking-pages/:id", async (req, reply) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    await withTenant(session.tenantId, (db) => deleteBookingPage(db, session.tenantId, id));
    return reply.code(204).send();
  });
}
