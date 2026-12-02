import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { createVideo, createVideoShare, deleteVideo, getVideoAnalytics, listVideoShares, listVideos } from "./videosService.js";

export async function videosRoutes(app: FastifyInstance) {
  app.get("/videos", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listVideos(db, session.tenantId));
  });

  app.post("/videos", async (req, reply) => {
    const session = requireSession(req);
    const body = z.object({ title: z.string().min(1), description: z.string().optional(), embedUrl: z.string().min(1) }).parse(req.body);
    const created = await withTenant(session.tenantId, (db) => createVideo(db, { tenantId: session.tenantId, ...body, actorId: session.userId }));
    return reply.code(201).send(created);
  });

  app.get("/videos/:videoId/analytics", async (req) => {
    const session = requireSession(req);
    const { videoId } = req.params as { videoId: string };
    return withTenant(session.tenantId, (db) => getVideoAnalytics(db, session.tenantId, videoId));
  });

  app.delete("/videos/:videoId", async (req, reply) => {
    const session = requireSession(req);
    const { videoId } = req.params as { videoId: string };
    await withTenant(session.tenantId, (db) => deleteVideo(db, session.tenantId, videoId));
    return reply.code(204).send();
  });

  app.get("/videos/:videoId/shares", async (req) => {
    const session = requireSession(req);
    const { videoId } = req.params as { videoId: string };
    return withTenant(session.tenantId, (db) => listVideoShares(db, session.tenantId, videoId));
  });

  app.post("/videos/:videoId/shares", async (req, reply) => {
    const session = requireSession(req);
    const { videoId } = req.params as { videoId: string };
    const body = z.object({ recordId: z.string().uuid() }).parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createVideoShare(db, { tenantId: session.tenantId, videoId, recordId: body.recordId, createdBy: session.userId }),
    );
    return reply.code(201).send(created);
  });
}
