import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { getPublicVideo, getPublicVideoShare, recordVideoView } from "./videosService.js";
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

  /** Per-recipient counterpart - see videosService.ts's createVideoShare
   * and publicSalesDocumentRoutes.ts's identical share route for the
   * "three segments never collides with two segments" routing note. */
  app.get("/public/videos/:tenantSlug/share/:token", async (req, reply) => {
    const { tenantSlug, token } = req.params as { tenantSlug: string; token: string };
    const result = await getPublicVideoShare(tenantSlug, token);
    if (!result) return reply.code(404).send("Not found");

    withTenant(result.tenantId, (db) =>
      recordVideoView(db, {
        tenantId: result.tenantId,
        videoId: result.video.id,
        shareId: result.share.id,
        referrer: req.headers.referer ?? null,
      }),
    ).catch((err) => app.log.error({ err }, "video share view recording failed"));

    reply.type("text/html");
    return renderVideoHtml({ title: result.video.title, description: result.video.description, embedUrl: result.video.embedUrl });
  });
}
