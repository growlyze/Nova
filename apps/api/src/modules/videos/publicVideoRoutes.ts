import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { getPublicVideo, recordVideoView } from "./videosService.js";
import { renderVideoHtml } from "./videoRenderer.js";

export async function publicVideoRoutes(app: FastifyInstance) {
  app.get("/public/videos/:tenantSlug/:videoId", async (req, reply) => {
    const { tenantSlug, videoId } = req.params as { tenantSlug: string; videoId: string };
    const result = await getPublicVideo(tenantSlug, videoId);
    if (!result) return reply.code(404).send("Not found");

    withTenant(result.tenantId, (db) =>
      recordVideoView(db, { tenantId: result.tenantId, videoId, referrer: req.headers.referer ?? null }),
    ).catch((err) => app.log.error({ err }, "video view recording failed"));

    reply.type("text/html");
    return renderVideoHtml({ title: result.video.title, description: result.video.description, embedUrl: result.video.embedUrl });
  });
}
