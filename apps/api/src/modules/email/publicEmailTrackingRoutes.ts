import type { FastifyInstance } from "fastify";
import { prisma } from "@nova/db";

// A single transparent 1x1 GIF, reused for every open - this is the actual
// payload of the tracking pixel emailSender.ts embeds in every HTML email.
const TRANSPARENT_PIXEL = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBTAA7",
  "base64",
);

/**
 * Public, unauthenticated email engagement tracking - registered under
 * /public/, the prefix the auth hook deliberately skips (see
 * plugins/auth.ts). Not scoped under /public/tracking/ (publicTrackingRoutes.ts)
 * deliberately: these are plain `<img>`/`<a>` loads from an email client,
 * never a cross-origin fetch() call from a browser page, so none of that
 * module's wide-open CORS registration applies or is needed here.
 *
 * No tenant-slug scoping like every other public* route - the EmailSendLog
 * row's own id is the only input, and it's a high-entropy uuid that already
 * uniquely identifies both the tenant and the send, same trust model as
 * every other unguessable-token public endpoint in this app (e.g.
 * /inbound/:token).
 */
export async function publicEmailTrackingRoutes(app: FastifyInstance) {
  app.get(
    "/public/email/open/:logId",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { logId } = req.params as { logId: string };
      // updateMany + openedAt: null guard, not update() - keeps this "time
      // of FIRST open" (see schema.prisma's EmailSendLog comment) without a
      // read-then-write race, and never throws if logId doesn't exist (an
      // email client prefetching/caching the pixel after the row somehow
      // isn't there yet must never surface an error image).
      await prisma.emailSendLog
        .updateMany({ where: { id: logId, openedAt: null }, data: { openedAt: new Date() } })
        .catch((err) => app.log.error({ err }, "email open recording failed"));

      reply.type("image/gif");
      reply.header("Cache-Control", "no-store");
      return TRANSPARENT_PIXEL;
    },
  );

  app.get(
    "/public/email/click/:logId",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { logId } = req.params as { logId: string };
      const { url } = req.query as { url?: string };

      // http(s)-only, same baseline every commercial ESP's click-tracking
      // redirect applies - this is a client-side redirect (not a
      // server-side fetch), so SSRF's private-IP concerns (lib/urlSafety.ts)
      // don't apply here; an unsafe *scheme* (javascript:, data:) is the
      // actual risk for a redirect endpoint like this one.
      let target: URL;
      try {
        target = new URL(url ?? "");
        if (target.protocol !== "http:" && target.protocol !== "https:") throw new Error("bad scheme");
      } catch {
        return reply.code(400).send("Invalid redirect URL");
      }

      await prisma.emailSendLog
        .update({ where: { id: logId }, data: { clickCount: { increment: 1 } } })
        .catch((err) => app.log.error({ err }, "email click recording failed"));
      // Separate best-effort call for the "first click only" timestamp -
      // same updateMany-with-null-guard shape as the open handler above,
      // kept apart from the unconditional clickCount increment so one
      // update's failure (e.g. a stale logId) doesn't lose the other.
      await prisma.emailSendLog
        .updateMany({ where: { id: logId, firstClickedAt: null }, data: { firstClickedAt: new Date() } })
        .catch(() => {});

      return reply.redirect(target.toString());
    },
  );
}
