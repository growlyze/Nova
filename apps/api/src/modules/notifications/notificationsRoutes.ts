import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import {
  getUnreadNotificationCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "./notificationsService.js";

export async function notificationsRoutes(app: FastifyInstance) {
  app.get("/notifications", async (req) => {
    const session = requireSession(req);
    const { unreadOnly, limit } = z
      .object({ unreadOnly: z.coerce.boolean().optional(), limit: z.coerce.number().int().positive().optional() })
      .parse(req.query);
    return withTenant(session.tenantId, (db) =>
      listNotifications(db, { tenantId: session.tenantId, userId: session.userId, unreadOnly, limit }),
    );
  });

  app.get("/notifications/unread-count", async (req) => {
    const session = requireSession(req);
    const count = await withTenant(session.tenantId, (db) =>
      getUnreadNotificationCount(db, { tenantId: session.tenantId, userId: session.userId }),
    );
    return { count };
  });

  app.patch("/notifications/:notificationId/read", async (req, reply) => {
    const session = requireSession(req);
    const { notificationId } = req.params as { notificationId: string };
    await withTenant(session.tenantId, (db) =>
      markNotificationRead(db, { tenantId: session.tenantId, userId: session.userId, notificationId }),
    );
    return reply.code(204).send();
  });

  app.patch("/notifications/read-all", async (req, reply) => {
    const session = requireSession(req);
    await withTenant(session.tenantId, (db) => markAllNotificationsRead(db, { tenantId: session.tenantId, userId: session.userId }));
    return reply.code(204).send();
  });
}
